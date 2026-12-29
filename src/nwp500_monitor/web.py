"""The web service: serves the page and reads the database, never writes it."""

import asyncio
import gzip
import hashlib
import ipaddress
import json
import logging
import re
import socket
import sqlite3
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from datetime import date, datetime
from email.utils import formatdate
from pathlib import Path
from typing import NamedTuple

from aiohttp import web

from . import db
from .config import Config

log = logging.getLogger(__name__)

PAGE = Path(__file__).with_name("page")
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
}
# No CORS headers on purpose: no other site has any business reading this.
SECURITY = {
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; object-src 'none'; "
                               "base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}
DAY_PATH = re.compile(r"days/([0-9]{4}-[0-9]{2}-[0-9]{2})\.csv")
STEPS = {"0": 0, "300": 300}
HOST = re.compile(r"(?:\[(?P<v6>[^\[\]]+)\]|(?P<name>[A-Za-z0-9._-]+))(?::[0-9]{1,5})?")
WRONG_HOST = "Open this page by localhost, this computer’s name or its IP address."
BUSY_TIMEOUT = 5  # seconds
# NWP500 model type codes and tank sizes in gallons by volume code, as nwp500-python documents them.
NWP500_TYPES = {513, 514}
TANK_GALLONS = {1: 50, 2: 65, 3: 80}
CACHE_BYTES = 32 * 1024 * 1024  # compressed; a year of days, full and averaged, is well under this
UNAVAILABLE = "The readings database is not ready. Run “nwp500 status” on the computer that logs."


class Found(NamedTuple):
    """What a URL stands for. make() is only called when the body has to be sent."""

    content_type: str
    etag: str
    make: Callable[[], bytes]
    modified: float | None = None  # seconds since 1970
    keep: tuple | None = None  # cache key, for a day that is over
    private: bool = False  # no shared cache may keep it


class Cache:
    """Compressed bodies of finished days, least recently used dropped first. Shared by the worker threads."""

    def __init__(self) -> None:
        self.items: OrderedDict[tuple, bytes] = OrderedDict()
        self.size = 0
        self.lock = threading.Lock()

    def get(self, key: tuple) -> bytes | None:
        with self.lock:
            body = self.items.get(key)
            if body is not None:
                self.items.move_to_end(key)
            return body

    def put(self, key: tuple, body: bytes) -> None:
        with self.lock:
            if key in self.items or len(body) > CACHE_BYTES:
                return
            self.items[key] = body
            self.size += len(body)
            while self.size > CACHE_BYTES:
                self.size -= len(self.items.popitem(last=False)[1])


def _digest(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()[:24]


def _fixed(content_type: str, body: bytes) -> Found:
    return Found(content_type, _digest(body), lambda: body)


def _page_files() -> dict[str, Found]:
    """The page, read once. Only these exact names can be asked for."""
    files = {
        path.relative_to(PAGE).as_posix(): _fixed(TYPES[path.suffix], path.read_bytes())
        for path in sorted(PAGE.rglob("*"))
        if path.is_file() and path.suffix in TYPES
    }
    files[""] = files["index.html"]
    return files


def _heater(stored: str) -> dict:
    """What heater.json says, leaving out whatever is not known."""
    data, out = json.loads(stored), {}
    kind, gallons = data.get("model_type_code"), TANK_GALLONS.get(data.get("volume_code"))
    if kind in NWP500_TYPES and gallons:
        out = {"model": "NWP500", "tank_gallons": gallons}
    elif kind:
        out = {"model": f"Navien model type {kind}"}
    if data.get("controller_serial_number"):
        out["serial"] = data["controller_serial_number"]
    return out


def _data(conn: db.Connection, config: Config, name: str, step: int) -> Found | None:
    """The data behind a URL, or None if there is none."""
    device = config.device or None
    if name == "days/index.json":
        body = json.dumps({"days": db.days(conn, config.timezone, device=device)}).encode()
        return _fixed("application/json", body)
    if name == "schedule.json":
        row = db.get_schedule(conn, device)
        if row is None:
            return None
        return _fixed("application/json", row[1].encode())._replace(modified=row[0] / 1000)
    if name == "heater.json":
        row = db.get_device_info(conn, device)
        body = _heater(row[1]) if row else None
        if not body:
            return None
        # The serial number is in it, so a proxy must not keep a copy for others.
        return _fixed("application/json", json.dumps(body).encode())._replace(
            modified=row[0] / 1000, private=True)
    if name == "healthz":
        conn.execute("SELECT 1 FROM readings LIMIT 1").fetchall()
        return _fixed("text/plain; charset=utf-8", b"ok\n")
    day = DAY_PATH.fullmatch(name)[1]
    change = db.latest_change(conn, day, config.timezone, device=device)
    if change is None:
        return None
    last_ms, token = change

    def rows() -> bytes:
        # No value can hold a comma or a line break: they are numbers, flags, names and times.
        lines = db.day_rows(conn, day, config.timezone, step, device=device)
        return "".join(",".join(row) + "\n" for row in lines).encode()

    # The key has the token, so a late import into a past day is never served from the old copy.
    finished = day < datetime.now(config.tz).date().isoformat()
    keep = (day, step, token) if finished else None
    return Found("text/csv; charset=utf-8", f"{token}-{step}", rows, last_ms / 1000, keep)


def _matches(header: str, etag: str) -> bool:
    tags = [t.strip().removeprefix("W/") for t in header.split(",")]
    return "*" in tags or f'"{etag}"' in tags


def _answer(found: Found, if_none_match: str, gzip_ok: bool, cache: Cache) -> web.Response:
    headers = {
        "Content-Type": found.content_type,
        "ETag": f'W/"{found.etag}"',
        # may be kept, but must be checked each time
        "Cache-Control": "private, no-cache" if found.private else "no-cache",
        "Vary": "Accept-Encoding",
    }
    if found.modified is not None:
        # The page takes Date minus this to be the age of the newest reading.
        headers["Last-Modified"] = formatdate(min(found.modified, time.time()), usegmt=True)
    if _matches(if_none_match, found.etag):
        del headers["Content-Type"]
        return web.Response(status=304, headers=headers)
    gzip_ok = gzip_ok and found.content_type != "font/woff2"
    packed = cache.get(found.keep) if found.keep else None
    if packed is None:
        body = found.make()
        if found.keep or (gzip_ok and len(body) > 1000):
            packed = gzip.compress(body, compresslevel=5, mtime=0)
            if found.keep:
                cache.put(found.keep, packed)
    elif not gzip_ok:
        body = gzip.decompress(packed)
    if gzip_ok and packed is not None:
        body = packed
        headers["Content-Encoding"] = "gzip"
    return web.Response(body=body, headers=headers)


def _plain(status: int, text: str, **headers: str) -> web.Response:
    return web.Response(status=status, text=text + "\n", headers={"Cache-Control": "no-store", **headers})


def _own_names(listen: str) -> frozenset[str]:
    hostname = socket.gethostname().lower().rstrip(".")
    short = hostname.partition(".")[0]
    names = {"localhost", listen.lower().strip("[]"), hostname, short, f"{short}.local" if short else ""}
    return frozenset(names - {""})


def _host_allowed(header: str, names: frozenset[str]) -> bool:
    """Guards against DNS rebinding: a website that points its own name at this computer
    sends that name here, so only names that are ours, and plain addresses, are answered."""
    match = HOST.fullmatch(header)
    if not match:
        return False
    try:
        if match["v6"]:
            return ipaddress.ip_address(match["v6"]).version == 6
        name = match["name"].lower().removesuffix(".")
        if name in names or name.endswith(".localhost"):
            return True
        ipaddress.ip_address(name)
    except ValueError:
        return False
    return True


def make_app(config: Config) -> web.Application:
    files = _page_files()
    cache = Cache()
    names = _own_names(config.listen)  # looked up once, at start

    def serve(name: str, step: int, if_none_match: str, gzip_ok: bool) -> web.Response:
        # Runs on a worker thread. Each request has its own connection, so none is shared between threads.
        if name in files:
            return _answer(files[name], if_none_match, gzip_ok, cache)
        conn = db.connect(config.db_path, readonly=True, timeout=BUSY_TIMEOUT)
        try:
            found = _data(conn, config, name, step)
            if found is None:
                return _plain(404, "There is nothing here.")
            return _answer(found, if_none_match, gzip_ok, cache)
        finally:
            conn.close()

    async def handle(request: web.Request) -> web.Response:
        hosts = request.headers.getall("Host", [])
        if len(hosts) != 1 or not _host_allowed(hosts[0], names):
            return _plain(421, WRONG_HOST)
        if request.method not in ("GET", "HEAD"):
            return _plain(405, "Only GET and HEAD are allowed.", Allow="GET, HEAD")
        name = request.path.removeprefix("/")
        step = 0
        day = DAY_PATH.fullmatch(name)
        if day:
            try:
                date.fromisoformat(day[1])
            except ValueError:
                return _plain(404, "That is not a date.")
            step = STEPS.get(request.query.get("step", "0"))
            if step is None:
                return _plain(400, "step must be 0 or 300.")
        elif name not in files and name not in ("days/index.json", "schedule.json", "heater.json", "healthz"):
            return _plain(404, "There is nothing here.")
        gzip_ok = "gzip" in request.headers.get("Accept-Encoding", "")
        try:
            return await asyncio.to_thread(serve, name, step, request.headers.get("If-None-Match", ""), gzip_ok)
        except (sqlite3.Error, OSError) as e:
            log.warning("Could not read the database: %s", e)
            return _plain(503, UNAVAILABLE, **{"Retry-After": "10"})
        except OverflowError:  # a date at the very end of the calendar
            return _plain(404, "There is nothing here.")

    async def secure(request: web.Request, response: web.StreamResponse) -> None:
        response.headers.update(SECURITY)

    app = web.Application()
    app.router.add_route("*", "/{tail:.*}", handle)
    app.on_response_prepare.append(secure)
    return app


def run(config: Config) -> None:
    """Serve until stopped. No access log, so visitors' addresses are not recorded."""
    web.run_app(make_app(config), host=config.listen, port=config.port, access_log=None,
                print=lambda _: log.info("Listening on %s port %s", config.listen, config.port))
