"""The web service, against a small database made for each test."""

import asyncio
import gzip
import json
from datetime import UTC, datetime, timedelta
from email.utils import formatdate, parsedate_to_datetime

import pytest
from aiohttp.test_utils import TestClient, TestServer

from nwp500_monitor import db, web
from nwp500_monitor.config import Config

ZONE = "America/Chicago"
# 12:00 local on two days, one of them 23:59:30 to check the day boundary.
EARLIER = datetime(2025, 3, 8, 18, 0, 0, tzinfo=UTC)
LAST = datetime(2025, 3, 10, 4, 59, 30, tzinfo=UTC)  # 2025-03-09 23:59:30 Chicago, after the clocks moved


def reading(top=118.0):
    return {"tank_upper_temperature": top, "tank_lower_temperature": 110.0, "comp_use": 1,
            "heat_upper_use": 0, "heat_lower_use": 0, "current_inst_power": 400.0,
            "temperature_type": "FAHRENHEIT", "dhw_operation_setting": "ENERGY_SAVER",
            "dhw_charge_per": 90.0, "dhw_use": 0, "ambient_temperature": 60.0,
            "dhw_temperature_setting": 120.0, "tou_status": 2, "error_code": 0}


def make_config(tmp_path, **changes):
    values = dict(retention_days=365, poll_seconds=30, timezone=ZONE, device="", listen="127.0.0.1",
                  port=8009, config_path=tmp_path / "config.toml", state_dir=tmp_path,
                  db_path=tmp_path / "nwp500.db", credentials_path=tmp_path / "credentials.toml")
    return Config(**(values | changes))


@pytest.fixture
def config(tmp_path):
    config = make_config(tmp_path)
    conn = db.connect(config.db_path)
    db.migrate(conn)
    for moment in (EARLIER, EARLIER + timedelta(seconds=30), EARLIER + timedelta(minutes=10), LAST):
        db.insert_reading(conn, "heater", db.to_ms(moment), reading())
    conn.close()
    return config


def call(config, *requests):
    """Make the requests against one server; each is (method, path, headers). Bodies arrive as sent."""
    async def go():
        async with TestClient(TestServer(web.make_app(config)), auto_decompress=False) as client:
            out = []
            for method, path, headers in requests:
                r = await client.request(method, path, headers={"Accept-Encoding": "identity", **headers})
                out.append((r.status, r.headers, await r.read()))
            return out

    return asyncio.run(go())


def get(config, path, **headers):
    return call(config, ("GET", path, headers))[0]


def test_page_and_its_files(config):
    for path, kind in [("/", "text/html"), ("/index.html", "text/html"), ("/app.js", "text/javascript"),
                       ("/calc.js", "text/javascript"), ("/long.js", "text/javascript"), ("/advice.js", "text/javascript"), ("/style.css", "text/css"),
                       ("/fonts/archivo-latin-wdth-normal.woff2", "font/woff2"), ("/fonts/OFL.txt", "text/plain")]:
        status, headers, body = get(config, path)
        assert (status, headers["Content-Type"].split(";")[0]) == (200, kind), path
        assert body


def test_page_uses_only_relative_urls_and_no_other_site():
    for path in web.PAGE.glob("*"):
        if path.suffix not in (".html", ".js", ".css"):
            continue
        text = path.read_text()
        for bad in ('href="/', 'src="/', "url(/", "fetch('/", "fetch(`/", "https://"):
            assert bad not in text, f"{bad} in {path.name}"
        assert "http://" not in text.replace("http://www.w3.org/2000/svg", ""), path.name


def test_no_inline_script_or_style():
    html = (web.PAGE / "index.html").read_text()
    assert " style=" not in html and "<style" not in html
    assert "<script>" not in html and " onclick=" not in html


def test_security_headers_everywhere(config):
    for path in ("/", "/days/index.json", "/nothing", "/schedule.json"):
        headers = get(config, path)[1]
        assert "default-src 'self'" in headers["Content-Security-Policy"]
        assert "frame-ancestors 'self'" in headers["Content-Security-Policy"]
        assert "unsafe" not in headers["Content-Security-Policy"]
        assert headers["X-Content-Type-Options"] == "nosniff"
        assert headers["Referrer-Policy"] == "no-referrer"
        assert not any(k.lower().startswith("access-control-") for k in headers)


def test_index_lists_local_days(config):
    status, headers, body = get(config, "/days/index.json")
    assert status == 200 and json.loads(body) == {"days": ["2025-03-08", "2025-03-09"]}
    assert headers["ETag"].startswith('W/"')


def test_day_csv(config):
    status, headers, body = get(config, "/days/2025-03-08.csv")
    lines = body.decode().splitlines()
    assert status == 200 and len(lines) == 3
    cells = lines[0].split(",")
    assert len(cells) == 15  # no heading row
    assert cells[:4] == ["2025-03-08T12:00:00.000", "118.0", "110.0", "True"]
    assert cells[13] == "2"  # the peak window survives


def test_five_minute_averages(config):
    full = get(config, "/days/2025-03-08.csv")[2].decode().splitlines()
    coarse = get(config, "/days/2025-03-08.csv?step=300")[2].decode().splitlines()
    assert len(full) == 3 and len(coarse) == 2
    assert get(config, "/days/2025-03-08.csv?step=0")[0] == 200


def test_last_modified_is_the_last_reading(config):
    headers = get(config, "/days/2025-03-09.csv")[1]
    assert headers["Last-Modified"] == formatdate(LAST.timestamp(), usegmt=True)
    age = parsedate_to_datetime(headers["Date"]) - parsedate_to_datetime(headers["Last-Modified"])
    assert age > timedelta(days=1)


def test_etag_gives_304_until_a_reading_arrives(config):
    first = get(config, "/days/2025-03-09.csv")[1]
    tag = first["ETag"]
    status, headers, body = get(config, "/days/2025-03-09.csv", **{"If-None-Match": tag})
    assert (status, body) == (304, b"")
    assert headers["ETag"] == tag and headers["Last-Modified"] == first["Last-Modified"] and "Date" in headers
    assert get(config, "/days/2025-03-09.csv?step=300", **{"If-None-Match": tag})[0] == 200
    conn = db.connect(config.db_path)
    db.insert_reading(conn, "heater", db.to_ms(LAST - timedelta(hours=1)), reading(99))
    conn.close()
    assert get(config, "/days/2025-03-09.csv", **{"If-None-Match": tag})[0] == 200


def test_static_and_index_304(config):
    for path in ("/", "/app.js", "/days/index.json"):
        tag = get(config, path)[1]["ETag"]
        assert get(config, path, **{"If-None-Match": tag})[0] == 304, path


def test_gzip(config):
    plain = get(config, "/app.js")[2]
    status, headers, body = get(config, "/app.js", **{"Accept-Encoding": "gzip"})
    assert headers["Content-Encoding"] == "gzip" and gzip.decompress(body) == plain
    assert "Content-Encoding" not in get(config, "/app.js")[1]


@pytest.mark.parametrize("path, status", [
    ("/days/2025-02-30.csv", 404), ("/days/2025-3-8.csv", 404), ("/days/2025-03-08.csv.bak", 404),
    ("/days/2025-03-07.csv", 404), ("/days/9999-12-31.csv", 404), ("/days/%D9%A2%D9%A025-03-08.csv", 404),
    ("/days/2025-03-08.csv?step=60", 400), ("/days/2025-03-08.csv?step=-1", 400),
    ("/..%2Fweb.py", 404), ("/%2e%2e/web.py", 404), ("/fonts/../../config.py", 404), ("/web.py", 404),
    ("/schedule.json", 404),
])
def test_refused(config, path, status):
    assert get(config, path)[0] == status


def test_only_get_and_head(config):
    answers = call(config, *[(m, p, {}) for m in ("POST", "PUT", "DELETE", "OPTIONS", "PATCH")
                             for p in ("/", "/days/index.json")])
    assert {a[0] for a in answers} == {405}
    status, headers, body = call(config, ("HEAD", "/days/2025-03-08.csv", {}))[0]
    assert status == 200 and body == b"" and "Last-Modified" in headers


def test_schedule(config):
    reply = {"reservationUse": 2, "reservation": [{"enable": 2, "week": 254, "hour": 5, "min": 0,
                                                    "mode": 3, "param": 120}]}
    conn = db.connect(config.db_path)
    db.save_schedule(conn, "heater", reply, db.to_ms(LAST))
    conn.close()
    status, headers, body = get(config, "/schedule.json")
    assert status == 200 and json.loads(body) == reply


def save_info(config, device="heater", fetched=LAST, **data):
    conn = db.connect(config.db_path)
    db.save_device_info(conn, device, data, db.to_ms(fetched))
    conn.close()


def test_heater(config):
    assert get(config, "/heater.json")[0] == 404
    save_info(config, model_type_code=513, volume_code=2, controller_serial_number="TEST-SERIAL-0001")
    save_info(config, "another", LAST + timedelta(days=1), controller_serial_number="OTHER")
    status, headers, body = get(config, "/heater.json")  # the heater whose readings are shown
    assert status == 200 and headers["Cache-Control"] == "private, no-cache"
    assert json.loads(body) == {"model": "NWP500", "tank_gallons": 65, "serial": "TEST-SERIAL-0001"}
    again = get(config, "/heater.json", **{"If-None-Match": headers["ETag"]})
    assert again[0] == 304 and again[1]["Cache-Control"] == "private, no-cache"
    assert get(config, "/heater.json", Host="attacker.example")[0] == 421
    assert get(config, "/schedule.json")[0] == 404 and get(config, "/days/index.json")[1]["Cache-Control"] == "no-cache"


@pytest.mark.parametrize("data, expected", [
    ({"model_type_code": 514, "volume_code": 1}, {"model": "NWP500", "tank_gallons": 50}),
    ({"model_type_code": 513, "volume_code": 3}, {"model": "NWP500", "tank_gallons": 80}),
    ({"model_type_code": 513, "volume_code": 9}, {"model": "Navien model type 513"}),
    ({"model_type_code": 2, "volume_code": 2}, {"model": "Navien model type 2"}),
    ({"controller_serial_number": "S1"}, {"serial": "S1"}),
    ({"volume_code": 2}, None),
])
def test_heater_names_only_what_is_known(config, data, expected):
    save_info(config, **data)
    status, _, body = get(config, "/heater.json")
    assert (json.loads(body) if status == 200 else None) == expected


def test_heater_with_a_database_from_before_the_table(config):
    conn = db.connect(config.db_path)
    conn.execute("DROP TABLE device_info")
    conn.close()
    assert get(config, "/heater.json")[0] == 404
    assert get(config, "/days/index.json")[0] == 200


def test_healthz(config):
    assert get(config, "/healthz")[::2] == (200, b"ok\n")


def test_missing_database_is_503_and_the_page_still_loads(tmp_path):
    config = make_config(tmp_path)
    for path in ("/days/index.json", "/days/2025-03-08.csv", "/schedule.json", "/heater.json", "/healthz"):
        status, headers, body = get(config, path)
        assert status == 503 and "nwp500 status" in body.decode() and headers["Retry-After"]
        assert str(tmp_path) not in body.decode()
    assert get(config, "/")[0] == 200
    assert not config.db_path.exists()


def test_busy_database_is_503(config, monkeypatch):
    monkeypatch.setattr(web, "BUSY_TIMEOUT", 0.05)
    conn = db.connect(config.db_path)
    conn.execute("PRAGMA locking_mode=EXCLUSIVE")
    conn.execute("BEGIN EXCLUSIVE")
    try:
        assert get(config, "/days/index.json")[0] == 503
    finally:
        conn.rollback()
        conn.close()
    assert get(config, "/days/index.json")[0] == 200


def test_many_requests_at_once(config):
    async def go():
        async with TestClient(TestServer(web.make_app(config))) as client:
            async def one(i):
                async with client.get(["/days/index.json", "/days/2025-03-08.csv", "/healthz"][i % 3]) as r:
                    await r.read()
                    return r.status

            return await asyncio.gather(*map(one, range(150)))

    assert set(asyncio.run(go())) == {200}


def test_finished_days_are_kept_in_memory(config, monkeypatch):
    reads = []
    real = db.day_rows
    monkeypatch.setattr(db, "day_rows", lambda *a, **kw: reads.append(a[1]) or real(*a, **kw))

    async def go():
        async with TestClient(TestServer(web.make_app(config)), auto_decompress=False) as client:
            async def fetch(encoding):
                async with client.get("/days/2025-03-08.csv", headers={"Accept-Encoding": encoding}) as r:
                    return await r.read()

            first, again, packed = await fetch("identity"), await fetch("identity"), await fetch("gzip")
            assert first == again == gzip.decompress(packed) and len(reads) == 1
            conn = db.connect(config.db_path)
            db.insert_reading(conn, "heater", db.to_ms(EARLIER + timedelta(hours=1)), reading(90))
            conn.close()
            assert len((await fetch("identity")).splitlines()) == 4 and len(reads) == 2  # not the old copy

    asyncio.run(go())


def test_today_is_not_kept(tmp_path, monkeypatch):
    config = make_config(tmp_path)
    conn = db.connect(config.db_path)
    db.migrate(conn)
    now = datetime.now(UTC)
    db.insert_reading(conn, "heater", db.to_ms(now), reading())
    conn.close()
    puts = []
    monkeypatch.setattr(web.Cache, "put", lambda self, key, body: puts.append(key))
    today = now.astimezone(config.tz).date().isoformat()
    assert get(config, f"/days/{today}.csv")[0] == 200 and puts == []


def test_the_cache_stays_within_its_limit(monkeypatch):
    monkeypatch.setattr(web, "CACHE_BYTES", 100)
    cache = web.Cache()
    for i in range(10):
        cache.put((i,), bytes(30))
    cache.get((7,))
    cache.put((10,), bytes(30))
    assert cache.size <= 100 and cache.get((7,)) is not None and cache.get((8,)) is None
    cache.put((11,), bytes(101))
    assert cache.get((11,)) is None


@pytest.mark.parametrize("host", [
    "localhost", "LocalHost:8009", "water.localhost:80", "127.0.0.1:8009", "192.168.1.20", "[::1]:8009", "[fe80::1]",
    "tank-pi", "TANK-PI:8009", "tank-pi.home.example", "tank-pi.local:8009", "heater.lan",
])
def test_our_own_names_and_addresses_are_answered(config, monkeypatch, host):
    monkeypatch.setattr(web.socket, "gethostname", lambda: "Tank-Pi.home.example")
    config.listen = "heater.lan"
    assert get(config, "/days/index.json", Host=host)[0] == 200


@pytest.mark.parametrize("host", [
    "attacker.example", "attacker.example:8009", "localhost.attacker.example", "127.0.0.1.attacker.example",
    "tank-pi.attacker.example", "tank-pi.local.attacker.example", "notlocalhost", "127.1", "::1", "[127.0.0.1]",
    "[attacker.example]", "localhost:port", "localhost@attacker.example", "localhost, attacker.example", "",
])
def test_other_hosts_are_refused(config, monkeypatch, host):
    monkeypatch.setattr(web.socket, "gethostname", lambda: "Tank-Pi.home.example")
    for path in ("/", "/days/index.json", "/days/2025-03-08.csv", "/schedule.json", "/heater.json", "/healthz"):
        status, headers, body = get(config, path, Host=host)
        assert status == 421 and "localhost" in body.decode(), path
        assert "Content-Security-Policy" in headers


def test_a_request_without_a_host_is_refused(config):
    async def go():
        async with TestServer(web.make_app(config)) as server:
            reader, writer = await asyncio.open_connection("127.0.0.1", server.port)
            writer.write(b"GET /days/index.json HTTP/1.0\r\n\r\n")
            answer = await reader.read()
            writer.close()
            return answer

    assert asyncio.run(go()).split()[1] == b"421"


def test_run_binds_as_configured_without_an_access_log(config, monkeypatch):
    seen = {}
    monkeypatch.setattr(web.web, "run_app", lambda app, **kw: seen.update(kw))
    web.run(config)
    assert (seen["host"], seen["port"], seen["access_log"]) == ("127.0.0.1", 8009, None)
