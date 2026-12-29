import asyncio
import json
import logging
import os
import signal
import sqlite3
import subprocess
import sys
import textwrap
import threading
from concurrent.futures import Future
from pathlib import Path
from types import SimpleNamespace

import pytest
from nwp500 import AuthenticationError, InvalidCredentialsError, TokenRefreshError
from nwp500.models import DeviceFeature, ReservationSchedule
from nwp500.mqtt.subscriptions import MqttSubscriptionManager
from nwp500.topic_builder import MqttTopicBuilder

from conftest import EMAIL, MAC, PASSWORD, raw_message
from nwp500_monitor import cli, collector, config, db

SECRET_TOKEN = "tok-SECRET-123"
ENTRY = {"enable": 2, "week": 124, "hour": 6, "min": 30, "mode": 3, "param": 120}


class Fake:
    """Stands in for Navien. Each session follows the next step of the script."""

    info = None  # the reply to a device information request, or what it raises

    def __init__(self, stop, *script):
        self.stop, self.script, self.sessions = stop, list(script), []

    def __call__(self, email, password, device, tokens):
        session = FakeLink(self, self.script.pop(0) if self.script else "stop", tokens)
        self.sessions.append(session)
        return session


class FakeLink:
    device_id = MAC

    def __init__(self, fake, step, tokens):
        self.fake, self.step, self.given_tokens = fake, step, tokens
        self.requests, self.closed = [], False

    async def open(self, on_message, on_schedule):
        self.on_message, self.on_schedule = on_message, on_schedule
        if isinstance(self.step, BaseException):
            raise self.step
        if self.step == "stop":
            self.fake.stop.set()

    async def request_status(self):
        self.requests.append("status")
        if isinstance(self.step, list) and self.step:
            self.on_message(self.step.pop(0))

    async def request_reservations(self):
        self.requests.append("reservations")
        self.on_schedule(ReservationSchedule.model_validate({"reservationUse": 2, "reservation": [ENTRY]}))

    async def request_device_info(self):
        self.requests.append("info")
        if isinstance(self.fake.info, BaseException):
            raise self.fake.info
        if self.fake.info:
            self.on_message(self.fake.info)

    def tokens(self):
        return {"access_token": SECRET_TOKEN}

    async def close(self):
        self.closed = True


def run(cfg, *script, **settings):
    async def main():
        stop = asyncio.Event()
        fake = Fake(stop, *script)
        service = collector.Collector(cfg, fake)
        service.poll, service.stale, service.db_timeout = 0.005, 0.05, 0.05
        service.first_delay, service.auth_delay, service.max_delay = 0.005, 0.01, 0.02
        vars(service).update(settings)
        return await asyncio.wait_for(service.run(stop), 20), fake

    return asyncio.run(main())


@pytest.fixture
def login(cfg):
    config.write_credentials(EMAIL, PASSWORD)
    return cfg


def rows(cfg, sql="SELECT tou_status FROM readings ORDER BY ts"):
    conn = sqlite3.connect(cfg.db_path)
    try:
        return conn.execute(sql).fetchall()
    finally:
        conn.close()


def test_status_values(cfg):
    values = collector.reading_from(raw_message(touStatus=2))
    assert values["tou_status"] == 2 and collector.reading_from(raw_message(touStatus=1))["tou_status"] == 1
    assert values["tank_upper_temperature"] == 122.0  # 50 °C, although the heater displays Celsius
    assert values["temperature_type"] == "FAHRENHEIT"
    assert (values["comp_use"], values["heat_upper_use"], values["error_code"]) == (1, None, 0)
    assert values["dhw_operation_setting"] == "ENERGY_SAVER"
    assert not any(k.endswith("_raw") or k == "mac_address" for k in values)
    assert collector.reading_from({"response": {"feature": {}}}) is None


def test_stores_readings_and_schedule(login):
    code, fake = run(login, [raw_message(), raw_message(touStatus=1)])  # two copies close together
    assert code == 0
    assert rows(login) == [(2,)]
    assert json.loads(rows(login, "SELECT data FROM schedule")[0][0]) == {
        "enabled": True, "reservationUse": 2, "reservation": [ENTRY]}
    assert set(fake.sessions[0].requests) == {"status", "reservations", "info"}
    assert (login.state_dir / "tokens.json").stat().st_mode & 0o777 == 0o600


SERIAL = "TEST-SERIAL-0001"


def feature_message(key="feature", **data):
    """A device information reply as it arrives over MQTT."""
    fields = {"modelTypeCode": 513, "volumeCode": 2, "controllerSerialNumber": SERIAL, "macAddress": MAC}
    fields.update(data)
    return {"response": {key: {k: v for k, v in fields.items() if v is not None}}}


def test_device_information_is_read_field_by_field():
    read = collector.device_info_from
    wanted = {"model_type_code": 513, "volume_code": 2, "controller_serial_number": SERIAL}
    assert read(feature_message()) == wanted and read(feature_message("did")) == wanted
    for name in ("model_type_code", "volume_code", "controller_serial_number"):  # the keys are the library's
        assert DeviceFeature.model_fields[name].alias in feature_message()["response"]["feature"]
    assert read(feature_message(modelTypeCode=None, volumeCode="large")) == {"controller_serial_number": SERIAL}
    assert read(feature_message(modelTypeCode=999, volumeCode=9)) == {**wanted, "model_type_code": 999,
                                                                      "volume_code": 9}
    assert read(feature_message(controllerSerialNumber="  ")) == {"model_type_code": 513, "volume_code": 2}
    for garbage in ({}, {"response": {}}, {"response": None}, {"response": {"feature": "x"}},
                    {"response": {"feature": []}}, raw_message(), {"request": {"command": 1}},
                    feature_message(modelTypeCode=True, volumeCode=-1, controllerSerialNumber="a\nb")):
        if garbage.get("response", {}) is not None:
            assert read(garbage) is None, garbage


def test_device_information_is_asked_for_on_connect_and_then_daily(login, monkeypatch):
    _, fake = run(login, [raw_message()] * 4)
    assert fake.sessions[0].requests.count("info") == 1 < fake.sessions[0].requests.count("status")
    assert all(s.requests.count("info") == 1 for s in fake.sessions[:-1])  # once more after each reconnect
    assert collector.INFO_EVERY == 86400
    monkeypatch.setattr(collector, "INFO_EVERY", 0)
    _, fake = run(login, [raw_message()] * 4)
    assert fake.sessions[0].requests.count("info") > 1


def test_device_information_is_stored_and_never_logged(login, monkeypatch, caplog):
    monkeypatch.setattr(Fake, "info", feature_message())
    run(login, [raw_message()])
    ((device, data),) = rows(login, "SELECT device, data FROM device_info")
    assert device == MAC and MAC not in data
    assert json.loads(data) == {"model_type_code": 513, "volume_code": 2, "controller_serial_number": SERIAL}
    assert len(rows(login)) == 1
    monkeypatch.setattr(db, "save_device_info", lambda *a: (_ for _ in ()).throw(sqlite3.OperationalError(SERIAL)))
    run(login, [raw_message()])
    assert "model information could not be saved: OperationalError" in caplog.text
    assert SERIAL not in caplog.text


def test_a_failed_information_request_leaves_readings_alone(login, monkeypatch, caplog):
    monkeypatch.setattr(Fake, "info", ConnectionError("lost " + SERIAL))
    _, fake = run(login, [raw_message(), raw_message()])
    assert len(rows(login)) == 1 and fake.sessions[0].requests[:4] == ["reservations", "status", "info", "status"]
    assert "Model information not requested: ConnectionError" in caplog.text and SERIAL not in caplog.text


def test_reconnects_after_errors_and_silence(login):
    code, fake = run(login, ConnectionError("down"), TimeoutError(), [raw_message()], [])
    assert code == 0
    assert len(fake.sessions) == 5 and all(s.closed for s in fake.sessions)
    assert len(rows(login)) == 1
    assert fake.sessions[3].given_tokens == {"access_token": SECRET_TOKEN}  # reused, no new sign-in


def test_rejected_login_stops_at_once_and_stays_stopped(login):
    code, fake = run(login, InvalidCredentialsError(f"bad {EMAIL}", status_code=401))
    assert code == 78 and len(fake.sessions) == 1
    code, fake = run(login, [])
    assert code == 78 and fake.sessions == []
    config.write_credentials(EMAIL, "new")
    assert run(login)[0] == 0


def test_repeated_refusals_stop_but_network_errors_do_not(login):
    refused = [AuthenticationError("no", status_code=403) for _ in range(5)]
    code, fake = run(login, *refused)
    assert code == 78 and len(fake.sessions) == 3
    (login.state_dir / config.REJECTED_MARKER).unlink()
    offline = [AuthenticationError("Network error", retriable=True) for _ in range(5)]
    offline += [TokenRefreshError("x", status_code=401) for _ in range(5)]
    code, fake = run(login, *offline)
    assert code == 0 and len(fake.sessions) == 11


def test_busy_database_loses_nothing(login):
    conn = db.connect(login.db_path)
    db.migrate(conn)

    class Locked(FakeLink):
        async def request_status(self):
            if "status" not in self.requests:
                conn.execute("BEGIN IMMEDIATE")
                self.on_message(raw_message())
                assert conn.execute("SELECT count(*) FROM readings").fetchone() == (0,)
            self.requests.append("status")
            if self.requests.count("status") == 4:
                conn.execute("COMMIT")
                self.fake.stop.set()

    async def main():
        stop = asyncio.Event()
        fake = SimpleNamespace(stop=stop)
        service = collector.Collector(login, lambda *a: Locked(fake, [], None))
        service.poll, service.db_timeout = 0.02, 0.02
        service.stale = 10
        return await service.run(stop)

    assert asyncio.run(main()) == 0
    conn.close()
    assert len(rows(login)) == 1


def test_no_secrets_in_logs(login, capfd):
    cli.setup_logging()
    logging.getLogger("nwp500.auth").error("Attempting sign-in for user: %s", EMAIL)
    logging.getLogger("aiohttp.client").error(SECRET_TOKEN)
    logging.getLogger("asyncio").error(PASSWORD)
    leak = f"{EMAIL} {PASSWORD} {SECRET_TOKEN} cmd/52/navilink-{MAC}/st"
    run(login, ConnectionError(leak), AuthenticationError(leak, status_code=500), [raw_message(errorCode="x" + leak)],
        InvalidCredentialsError(leak))
    out = "".join(capfd.readouterr())
    logging.getLogger().handlers.clear()
    assert "Connection failed: ConnectionError" in out and "rejected" in out
    for secret in (EMAIL, PASSWORD, SECRET_TOKEN, MAC):
        assert secret not in out


def test_sigterm_stops_cleanly(login):
    script = textwrap.dedent(f"""
        import asyncio, sys
        sys.path[:0] = [{str(Path(cli.__file__).parents[1])!r}, {str(Path(__file__).parent)!r}]
        from nwp500_monitor import collector, config
        from test_collector import Fake

        class Waiting(Fake):
            def __call__(self, *a):
                print("open", flush=True)
                return super().__call__(*a)

        real = collector.Collector
        collector.Collector = lambda cfg: real(cfg, Waiting(None, []))
        sys.exit(collector.run(config.load()))
    """)
    process = subprocess.Popen([sys.executable, "-c", script], stdout=subprocess.PIPE, text=True, env=os.environ)
    assert process.stdout.readline() == "open\n"
    process.send_signal(signal.SIGTERM)
    assert process.wait(timeout=20) == 0


def test_link_against_the_library(monkeypatch):
    """The real subscription code, with messages arriving on another thread."""
    sent, made = [], {}
    device = SimpleNamespace(device_info=SimpleNamespace(
        mac_address=MAC, device_type=52, device_name="Garage", additional_value="1", home_seq=1))

    class Auth:
        def __init__(self, *a, **k):
            made["auth"] = k
            self.current_tokens = SimpleNamespace(to_dict=lambda: {"a": 1})

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            sent.append("closed")

    class Api:
        def __init__(self, **k):
            pass

        async def list_devices(self):
            return [device]

    class Connection:
        def subscribe(self, topic, qos, callback):
            made["receive"] = callback
            future = Future()
            future.set_result({"qos": qos})
            return future, 1

    class Mqtt:
        def __init__(self, auth, config, unit_system):
            made["config"] = config

        async def connect(self):
            loop = asyncio.get_running_loop()
            self.manager = MqttSubscriptionManager(
                connection=Connection(), client_id="client-1", event_emitter=None,
                schedule_coroutine=lambda c: asyncio.run_coroutine_threadsafe(c, loop))

        async def subscribe_device(self, d, callback):
            return await self.manager.subscribe_device(d, callback)

        async def subscribe_reservation_response(self, d, callback):
            return await self.manager.subscribe_reservation_response(d, callback)

        async def request_device_status(self, d):
            sent.append("status")

        async def request_reservations(self, d):
            sent.append("reservations")

        async def request_device_info(self, d):
            sent.append("info")

        async def disconnect(self):
            sent.append("disconnected")

    for name, fake in (("NavienAuthClient", Auth), ("NavienAPIClient", Api), ("NavienMqttClient", Mqtt)):
        monkeypatch.setattr(collector, name, fake)

    async def main():
        messages, schedules = [], []
        link = collector.NavienLink(EMAIL, PASSWORD, "Garage", None)
        await link.open(lambda m: messages.append((m, threading.current_thread())), schedules.append)
        reply = MqttTopicBuilder.query_response_topic(device, "client-1", "rsv/rd", "client")
        for topic, message in (
                (f"cmd/52/navilink-{MAC}/client-1/res", raw_message()),
                (f"cmd/52/navilink-{MAC}/client-1/res/did", feature_message()),
                (reply, {"response": {"reservationUse": 2, "reservation": [ENTRY]}})):
            thread = threading.Thread(target=made["receive"], args=(topic, json.dumps(message).encode()))
            thread.start()
            thread.join()
        await asyncio.sleep(0.05)
        await link.request_status()
        await link.request_reservations()
        await link.request_device_info()
        await link.close()
        return link, messages, schedules

    link, messages, schedules = asyncio.run(main())
    assert link.device_id == MAC
    assert collector.reading_from(messages[0][0])["tou_status"] == 2
    assert messages[0][1] is threading.main_thread()
    assert collector.schedule_from(schedules[0])["reservation"] == [ENTRY]
    assert sent == ["status", "reservations", "info", "disconnected", "closed"]
    assert collector.device_info_from(messages[1][0])["controller_serial_number"] == SERIAL
    assert made["auth"]["unit_system"] == "us_customary"
    assert not made["config"].auto_reconnect and not made["config"].enable_command_queue
    with pytest.raises(collector.DeviceNotFound):
        collector.NavienLink(EMAIL, PASSWORD, "Attic", None)._choose([device])
