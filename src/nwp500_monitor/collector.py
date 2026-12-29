"""The collector service: sign in, ask the heater for its status, store it.

It only ever sends status, reservation and device information read requests.
Log messages name error types and never include library text, which can hold
the email address, tokens, or the heater's MAC address or serial number.
"""

import asyncio
import contextlib
import hashlib
import json
import logging
import os
import signal
import sqlite3
import tempfile
import time
from collections import deque

from nwp500 import (
    APIError,
    AuthenticationError,
    AuthTokens,
    DeviceStatus,
    InvalidCredentialsError,
    MqttConnectionConfig,
    NavienAPIClient,
    NavienAuthClient,
    NavienMqttClient,
    TokenRefreshError,
    set_unit_system,
)
from nwp500.mqtt.utils import get_response_data

from . import config, db

log = logging.getLogger(__name__)

EXIT_CONFIG = 78  # EX_CONFIG: the service manager must not restart us
SCHEDULE_EVERY = 3600
INFO_EVERY = 86400
INFO_TIMEOUT = 10
OPEN_TIMEOUT = 120
REJECTED_FOR = 6 * 3600
UNITS = "us_customary"


class DeviceNotFound(Exception):
    pass


class Stale(Exception):
    pass


def _plain(mac: str) -> str:
    return "".join(c for c in mac.lower() if c.isalnum())


class NavienLink:
    """One signed-in session with one heater."""

    def __init__(self, email: str, password: str, device: str, tokens: dict | None):
        self._login, self._wanted, self._tokens = (email, password), device, tokens
        self._auth = self._mqtt = self._device = None
        self.device_id = ""

    async def open(self, on_message, on_schedule) -> None:
        set_unit_system(UNITS)  # temperatures in °F whatever the heater displays
        stored = None
        if self._tokens:
            with contextlib.suppress(Exception):
                stored = AuthTokens.model_validate(self._tokens)
        auth = NavienAuthClient(*self._login, stored_tokens=stored, unit_system=UNITS)
        await auth.__aenter__()  # signs in, or renews the stored tokens
        self._auth = auth
        found = await NavienAPIClient(auth_client=auth, unit_system=UNITS).list_devices()
        self._device = self._choose(found)
        self.device_id = self._device.device_info.mac_address
        # Reconnecting is left to the collector, so that sign-ins stay rate limited.
        self._mqtt = NavienMqttClient(auth, unit_system=UNITS, config=MqttConnectionConfig(
            auto_reconnect=False, enable_command_queue=False, send_session_end_on_disconnect=False))
        await self._mqtt.connect()
        loop = asyncio.get_running_loop()
        await self._mqtt.subscribe_device(
            self._device, lambda topic, message: loop.call_soon_threadsafe(on_message, message))
        await self._mqtt.subscribe_reservation_response(
            self._device, lambda schedule: loop.call_soon_threadsafe(on_schedule, schedule))

    def _choose(self, found):
        if not found:
            raise ConnectionError("no heater on the account")
        if not self._wanted:
            return found[0]
        for device in found:
            info = device.device_info
            if _plain(self._wanted) == _plain(info.mac_address) or self._wanted == info.device_name:
                return device
        raise DeviceNotFound

    def tokens(self) -> dict | None:
        current = self._auth and self._auth.current_tokens
        return current.to_dict() if current else None

    async def request_status(self) -> None:
        await self._mqtt.request_device_status(self._device)

    async def request_reservations(self) -> None:
        await self._mqtt.request_reservations(self._device)

    async def request_device_info(self) -> None:
        await self._mqtt.request_device_info(self._device)

    async def close(self) -> None:
        for step in ((self._mqtt and self._mqtt.disconnect),
                     (self._auth and (lambda: self._auth.__aexit__(None, None, None)))):
            if step:
                try:
                    await asyncio.wait_for(step(), 10)
                except Exception as e:
                    log.debug("Closing the session: %s", type(e).__name__)


def reading_from(message: dict) -> dict | None:
    """Column values from a raw MQTT message, or None if it carries no status."""
    data = get_response_data(message, "status")
    if not isinstance(data, dict) or "tankUpperTemperature" not in data:
        return None
    set_unit_system(UNITS)
    status = DeviceStatus.model_validate(data)
    values = {k: v for k, v in status.model_dump().items()
              if k != "mac_address" and not k.endswith("_raw") and isinstance(v, (int, float, str, type(None)))}
    values = {k: int(v) if isinstance(v, bool) else v for k, v in values.items()}
    # The library turns 1 (off-peak) and 2 (peak) into True, so keep the raw number.
    raw = data.get("touStatus")
    values["tou_status"] = raw if isinstance(raw, int) else None
    values["error_code"] = int(status.error_code)
    values["temperature_type"] = "FAHRENHEIT"  # the unit stored, not the heater's display
    return values


def device_info_from(message: dict) -> dict | None:
    """Model, tank size and serial number from a raw device information reply, or None.

    Read field by field rather than through the library's model, which rejects the
    whole reply over any one field. Nothing else, such as the MAC address, is taken.
    """
    data = get_response_data(message, "feature")
    if not isinstance(data, dict):
        return None
    info = {}
    for name, key in (("model_type_code", "modelTypeCode"), ("volume_code", "volumeCode")):
        value = data.get(key)
        if type(value) is int and 0 < value < 100_000:
            info[name] = value
    serial = data.get("controllerSerialNumber")
    if isinstance(serial, str) and 0 < len(serial.strip()) <= 64 and serial.strip().isprintable():
        info["controller_serial_number"] = serial.strip()
    return info or None


def schedule_from(schedule) -> dict:
    """The raw reservation entries, in the shape the page reads."""
    fields = ("enable", "week", "hour", "min", "mode", "param")
    return {"enabled": schedule.reservation_use != 1, "reservationUse": schedule.reservation_use,
            "reservation": [{f: getattr(e, f) for f in fields} for e in schedule.reservation]}


def _describe(e: BaseException) -> str:
    status = getattr(e, "status_code", None) or getattr(e, "error_code", None)
    return type(e).__name__ + (f" ({status})" if isinstance(status, int) else "")


class Collector:
    def __init__(self, cfg: config.Config, link_factory=NavienLink):
        self.cfg, self.link_factory = cfg, link_factory
        self.poll = cfg.poll_seconds
        self.stale = max(3 * cfg.poll_seconds, 90)
        self.first_delay, self.auth_delay, self.max_delay = 5.0, 60.0, 300.0
        self.db_timeout = 5.0
        self.pending: deque = deque(maxlen=5000)  # readings waiting for a busy database
        self.db = self.link = None
        self.heard = 0.0
        self.delay = 0.0
        self.relabelled = False
        self.token_path = cfg.state_dir / "tokens.json"
        self.marker = cfg.state_dir / config.REJECTED_MARKER

    # --- storage ---

    def _on_message(self, message: dict) -> None:
        try:
            info = device_info_from(message)
            if info is not None:
                db.save_device_info(self.db, self.link.device_id, info, time.time_ns() // 1_000_000)
                return
        except Exception as e:  # the type only: the message holds the serial number
            log.warning("The heater's model information could not be saved: %s", type(e).__name__)
            return
        try:
            values = reading_from(message)
            if values is None:
                return
            self.pending.append((self.link.device_id, time.time_ns() // 1_000_000, values))
            self.heard = asyncio.get_running_loop().time()
            self.delay = 0.0
            self.flush()
        except Exception as e:
            log.warning("A status message could not be used: %s", type(e).__name__)

    def _on_schedule(self, schedule) -> None:
        try:
            db.save_schedule(self.db, self.link.device_id, schedule_from(schedule), time.time_ns() // 1_000_000)
        except Exception as e:
            log.warning("The heater's schedule could not be saved: %s", type(e).__name__)

    def flush(self) -> None:
        while self.pending:
            device, ts, values = self.pending[0]
            try:
                if not self.relabelled:
                    db.relabel_imported(self.db, device)
                    self.relabelled = True
                db.insert_reading(self.db, device, ts, values)
            except sqlite3.OperationalError as e:
                log.warning("Database not writable, %d readings waiting: %s", len(self.pending), e)
                return
            except sqlite3.Error as e:
                log.error("A reading was dropped: %s", type(e).__name__)
            self.pending.popleft()

    # --- token cache ---

    def _load_tokens(self, email: str) -> dict | None:
        try:
            saved = json.loads(self.token_path.read_text())
            if saved["account"] == hashlib.sha256(email.encode()).hexdigest():
                return saved["tokens"]
        except (OSError, ValueError, KeyError, TypeError):
            pass
        return None

    def _save_tokens(self, email: str, tokens: dict | None) -> None:
        if not tokens:
            return
        text = json.dumps({"account": hashlib.sha256(email.encode()).hexdigest(), "tokens": tokens})
        try:
            if self.token_path.exists() and self.token_path.read_text() == text:
                return
            fd, tmp = tempfile.mkstemp(dir=self.cfg.state_dir, prefix=".tokens-")  # 0600
            with os.fdopen(fd, "w") as f:
                f.write(text)
            os.replace(tmp, self.token_path)
        except OSError as e:
            log.warning("Could not save the session tokens: %s", type(e).__name__)

    # --- the service loop ---

    async def _session(self, login: config.Credentials, stop: asyncio.Event) -> None:
        loop = asyncio.get_running_loop()
        self.link = self.link_factory(login.email, login.password, self.cfg.device,
                                      self._load_tokens(login.email))
        opening = asyncio.ensure_future(
            asyncio.wait_for(self.link.open(self._on_message, self._on_schedule), OPEN_TIMEOUT))
        stopping = asyncio.ensure_future(stop.wait())
        await asyncio.wait({opening, stopping}, return_when=asyncio.FIRST_COMPLETED)
        stopping.cancel()
        if not opening.done():
            opening.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await opening
            return
        opening.result()
        log.info("Connected")
        self.heard = loop.time()
        next_schedule = next_info = 0.0
        while not stop.is_set():
            if loop.time() - self.heard > self.stale:
                raise Stale
            try:
                if loop.time() >= next_schedule:
                    await self.link.request_reservations()
                    next_schedule = loop.time() + SCHEDULE_EVERY
                await self.link.request_status()
            except Exception as e:  # the watchdog rebuilds the session if this persists
                log.warning("Request not sent: %s", _describe(e))
            if loop.time() >= next_info:  # on its own, so a failure never holds back readings
                next_info = loop.time() + INFO_EVERY
                try:
                    await asyncio.wait_for(self.link.request_device_info(), INFO_TIMEOUT)
                except Exception as e:
                    log.warning("Model information not requested: %s", _describe(e))
            self.flush()
            self._save_tokens(login.email, self.link.tokens())
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), self.poll)

    async def run(self, stop: asyncio.Event) -> int:
        try:
            if time.time() - self.marker.stat().st_mtime < REJECTED_FOR:
                log.error("Navien rejected this login earlier, so it is not being tried again. "
                          "Run 'nwp500 login' (or delete %s).", self.marker)
                return EXIT_CONFIG
        except FileNotFoundError:
            pass
        self.db = db.connect(self.cfg.db_path, timeout=self.db_timeout)
        try:
            db.migrate(self.db)
            return await self._run(stop)
        finally:
            self.flush()
            self.db.close()

    async def _run(self, stop: asyncio.Event) -> int:
        failures, refused = 0, 0
        self.delay = 0.0
        while not stop.is_set():
            login = config.load_credentials()
            auth_failed = False
            try:
                await self._session(login, stop)
            except InvalidCredentialsError:
                return self._rejected()
            except DeviceNotFound:
                log.error("No heater on this account matches the 'device' setting in %s.", self.cfg.config_path)
                return EXIT_CONFIG
            except Stale:
                log.warning("No reading for %.0f seconds; reconnecting", self.stale)
            except Exception as e:
                log.warning("Connection failed: %s", _describe(e))
                status = getattr(e, "status_code", None)
                auth_failed = isinstance(e, AuthenticationError) and not getattr(e, "retriable", False)
                if auth_failed or (isinstance(e, APIError) and status in (401, 403)):
                    self.token_path.unlink(missing_ok=True)
                # Some refusals are not reported as InvalidCredentialsError.
                refused = refused + 1 if (auth_failed and not isinstance(e, TokenRefreshError)
                                          and status in (400, 401, 403)) else 0
                if refused >= 3:
                    return self._rejected()
            finally:
                if self.link:
                    await self.link.close()
            if stop.is_set():
                break
            failures = failures + 1 if self.delay else 1  # a reading resets delay to 0
            self.delay = min(self.max_delay, self.first_delay * 2 ** min(failures - 1, 20))
            if auth_failed:
                self.delay = min(self.max_delay, max(self.delay, self.auth_delay))
            log.info("Trying again in %.0f seconds", self.delay)
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), self.delay)
        return 0

    def _rejected(self) -> int:
        log.error("Navien rejected the email or password. Not retrying, so the account is not locked. "
                  "Run 'nwp500 login'.")
        self.token_path.unlink(missing_ok=True)
        try:
            self.marker.touch(mode=0o600)
        except OSError:
            pass
        return EXIT_CONFIG


async def _main(cfg: config.Config) -> int:
    loop = asyncio.get_running_loop()
    stop = asyncio.Event()
    for number in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(number, stop.set)
    loop.set_exception_handler(
        lambda _, context: log.warning("Background error: %s", type(context.get("exception")).__name__))
    return await Collector(cfg).run(stop)


def run(cfg: config.Config) -> int:
    return asyncio.run(_main(cfg))
