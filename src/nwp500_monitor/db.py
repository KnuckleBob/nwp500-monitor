"""The SQLite database. Times are UTC milliseconds; days are local days."""

import json
import os
import sqlite3
from collections.abc import Iterator, Mapping
from datetime import UTC, date, datetime, time, timedelta
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

SCHEMA_VERSION = 1
LIVE, IMPORTED = 0, 1
UNKNOWN_DEVICE = "imported"
DUPLICATE_MS = 2000
GAP_MS = 300_000  # the page counts no time across a silence this long

# The column order of the daily CSV. The page relies on it.
NEEDED = ["timestamp", "tank_upper_temperature", "tank_lower_temperature", "comp_use",
          "heat_upper_use", "heat_lower_use", "current_inst_power"]
OPTIONAL = ["temperature_type", "dhw_operation_setting", "dhw_charge_per", "dhw_use",
            "ambient_temperature", "dhw_temperature_setting", "tou_status", "error_code"]
PAGE_COLUMNS = NEEDED[1:] + OPTIONAL

# The 102 columns of the old logger's CSV, in its order.
OLD_LOG_COLUMNS = """command outside_temperature special_function_status error_code sub_error_code
smart_diagnostic fault_status1 fault_status2 wifi_rssi dhw_charge_per dr_event_status vacation_day_setting
vacation_day_elapsed anti_legionella_period program_reservation_type temp_formula_type current_statenum
target_fan_rpm current_fan_rpm fan_pwm mixing_rate eev_step air_filter_alarm_period air_filter_alarm_elapsed
cumulated_op_time_eva_fan cumulated_dhw_flow_rate tou_status dr_override_status tou_override_status
total_energy_capacity available_energy_capacity recirc_operation_mode recirc_pump_operation_status
recirc_hot_btn_ready recirc_operation_reason recirc_error_status current_inst_power did_reload operation_busy
freeze_protection_use dhw_use dhw_use_sustained program_reservation_use eco_use comp_use eev_use eva_fan_use
shut_off_valve_use con_ovr_sensor_use wtr_ovr_sensor_use anti_legionella_use anti_legionella_operation_busy
error_buzzer_use current_heat_use heat_upper_use heat_lower_use scald_use air_filter_alarm_use
recirc_operation_busy recirc_reservation_use dhw_temperature dhw_temperature_setting
dhw_target_temperature_setting freeze_protection_temperature dhw_temperature2 hp_upper_on_temp_setting
hp_upper_off_temp_setting hp_lower_on_temp_setting hp_lower_off_temp_setting he_upper_on_temp_setting
he_upper_off_temp_setting he_lower_on_temp_setting he_lower_off_temp_setting heat_min_op_temperature
recirc_temp_setting recirc_temperature recirc_faucet_temperature current_inlet_temperature current_dhw_flow_rate
hp_upper_on_diff_temp_setting hp_upper_off_diff_temp_setting hp_lower_on_diff_temp_setting
hp_lower_off_diff_temp_setting he_upper_on_diff_temp_setting he_upper_off_diff_temp_setting
he_lower_on_diff_temp_setting he_lower_off_diff_temp_setting recirc_dhw_flow_rate tank_upper_temperature
tank_lower_temperature discharge_temperature suction_temperature evaporator_temperature ambient_temperature
target_super_heat current_super_heat operation_mode dhw_operation_setting temperature_type
freeze_protection_temp_min freeze_protection_temp_max timestamp""".split()

BOOL_COLUMNS = frozenset("""tou_override_status did_reload operation_busy freeze_protection_use dhw_use
dhw_use_sustained dhw_operation_busy program_reservation_use eco_use comp_use eev_use eva_fan_use
shut_off_valve_use con_ovr_sensor_use wtr_ovr_sensor_use anti_legionella_use anti_legionella_operation_busy
error_buzzer_use heat_upper_use heat_lower_use scald_use air_filter_alarm_use recirc_operation_busy
recirc_reservation_use dr_override_active""".split())

# In 5-minute averages these take the slot's last value; other numbers are averaged.
_LAST_VALUE = {"temperature_type", "dhw_operation_setting", "dhw_temperature_setting", "tou_status"}
_FLOAT_COLUMNS = {"tank_upper_temperature", "tank_lower_temperature", "current_inst_power",
                  "dhw_charge_per", "ambient_temperature", "dhw_temperature_setting"}
_RESERVED = {"device", "ts", "source", "timestamp"}
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


class Connection(sqlite3.Connection):
    columns: set[str] | None = None  # cache of the readings table's columns


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def connect(path: Path | str, readonly: bool = False, timeout: float = 30) -> Connection:
    path = Path(path).absolute()
    if readonly:
        # mode=rw, not ro: a WAL database may need its -shm file made. query_only stops writes.
        conn = sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=timeout,
                               isolation_level=None, factory=Connection)
        conn.execute("PRAGMA query_only=ON")
        conn.execute("PRAGMA mmap_size=268435456")  # faster reading of long ranges
        return conn
    path.parent.mkdir(mode=0o750, parents=True, exist_ok=True)
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o640)
    except FileExistsError:
        pass
    else:
        os.fchmod(fd, 0o640)
        if os.geteuid() == 0:  # keep it usable by the service account that owns the folder
            owner = path.parent.stat()
            os.fchown(fd, owner.st_uid, owner.st_gid)
        os.close(fd)
    conn = sqlite3.connect(path, timeout=timeout, isolation_level=None, factory=Connection)
    conn.execute("PRAGMA auto_vacuum=INCREMENTAL")  # only takes effect on a new file
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def migrate(conn: Connection) -> None:
    conn.execute("BEGIN IMMEDIATE")
    with conn:
        conn.execute("CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)")
        row = conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
        version = int(row[0]) if row else 0
        if version > SCHEMA_VERSION:
            raise RuntimeError("The database was made by a newer version of nwp500-monitor.")
        if version < 1:
            # Page columns come first: SQLite stops decoding a row at the last column asked for.
            names = PAGE_COLUMNS + [c for c in OLD_LOG_COLUMNS if c not in PAGE_COLUMNS and c != "timestamp"]
            conn.execute("CREATE TABLE readings(device TEXT NOT NULL, ts INTEGER NOT NULL, "
                         f"source INTEGER NOT NULL, {', '.join(map(quote, names))}, "
                         "PRIMARY KEY(device, ts))")
            conn.execute("CREATE TABLE schedule(device TEXT PRIMARY KEY, fetched_ts INTEGER NOT NULL, "
                         "data TEXT NOT NULL)")
            conn.execute("INSERT OR REPLACE INTO meta VALUES('schema_version', ?)", (str(SCHEMA_VERSION),))
        # Added after version 1 without changing the number, so an older release still opens the file.
        conn.execute("CREATE TABLE IF NOT EXISTS device_info(device TEXT PRIMARY KEY, "
                     "fetched_ts INTEGER NOT NULL, data TEXT NOT NULL)")


def _columns(conn: Connection, wanted) -> None:
    """Add any column the table lacks."""
    if conn.columns is None:
        conn.columns = {r[1].lower() for r in conn.execute("PRAGMA table_info(readings)")}
    for name in wanted:
        if name.lower() not in conn.columns:
            try:
                conn.execute(f"ALTER TABLE readings ADD COLUMN {quote(name)}")
            except sqlite3.OperationalError as e:
                if "duplicate column" not in str(e):  # another process added it first
                    raise
            conn.columns.add(name.lower())


def insert_reading(conn: Connection, device: str, ts_ms: int, values: Mapping[str, object],
                   source: int = LIVE) -> bool:
    """Store one reading. Returns False if it was already there.

    A live reading replaces an imported one at the same time, never the reverse,
    and is dropped if this heater has a live one within DUPLICATE_MS.
    """
    names = tuple(n for n in values if n not in _RESERVED)
    _columns(conn, names)
    if source == LIVE and conn.execute(
            "SELECT 1 FROM readings WHERE device=? AND ts>? AND ts<? AND source=?",
            (device, ts_ms - DUPLICATE_MS, ts_ms + DUPLICATE_MS, LIVE)).fetchone():
        return False
    # Whole floats go in as integers, which SQLite stores in far fewer bytes.
    args = [device, ts_ms, source]
    args += [int(v) if type(v) is float and v.is_integer() and abs(v) < 2**53 else v
             for v in map(values.__getitem__, names)]
    return conn.execute(_insert_sql(names, source), args).rowcount > 0


@lru_cache(maxsize=32)
def _insert_sql(names: tuple[str, ...], source: int) -> str:
    update = "DO NOTHING"
    if source == LIVE:
        update = "DO UPDATE SET " + ", ".join(f"{quote(n)}=excluded.{quote(n)}" for n in ("source", *names))
    return (f"INSERT INTO readings(device, ts, source{''.join(', ' + quote(n) for n in names)}) "
            f"VALUES(?, ?, ?{', ?' * len(names)}) ON CONFLICT(device, ts) {update}")


def devices(conn: Connection) -> list[str]:
    """Every device with readings, found by skipping along the index."""
    found, last = [], ""
    while (row := conn.execute("SELECT min(device) FROM readings WHERE device>?", (last,)).fetchone())[0] is not None:
        last = row[0]
        found.append(last)
    return found


def relabel_imported(conn: Connection, device: str) -> int:
    """Give imported rows to the heater, if it is the only real one."""
    found = devices(conn)
    if UNKNOWN_DEVICE not in found or any(d not in (UNKNOWN_DEVICE, device) for d in found):
        return 0
    conn.execute("BEGIN IMMEDIATE")
    with conn:
        moved = conn.execute("UPDATE OR IGNORE readings SET device=? WHERE device=?",
                             (device, UNKNOWN_DEVICE)).rowcount
        conn.execute("DELETE FROM readings WHERE device=?", (UNKNOWN_DEVICE,))
    return moved


def stored_name(device: str | None, stored: list[str]) -> str | None:
    """The stored device meant by the 'device' setting, which may be written differently."""
    def plain(text):
        return "".join(c for c in text.lower() if c.isalnum())

    return next((d for d in stored if device and plain(d) == plain(device)), None)


def _scope(conn: Connection, device: str | None) -> list[str]:
    """The heater to show, plus unassigned imports.

    Without a device that matches stored rows (it may be a heater's name), the
    one heard from last is shown.
    """
    real = [d for d in devices(conn) if d != UNKNOWN_DEVICE]
    chosen = stored_name(device, real)
    if chosen is None and real:
        chosen = max(real, key=lambda d: conn.execute(
            "SELECT max(ts) FROM readings WHERE device=?", (d,)).fetchone()[0])
    return [chosen, UNKNOWN_DEVICE] if chosen else [UNKNOWN_DEVICE]


def to_ms(moment: datetime) -> int:
    return (moment - _EPOCH) // timedelta(milliseconds=1)


def from_ms(ms: int, tz: ZoneInfo) -> datetime:
    return datetime.fromtimestamp(ms // 1000, tz).replace(microsecond=ms % 1000 * 1000)


def _zone(tz: ZoneInfo | str) -> ZoneInfo:
    return ZoneInfo(tz) if isinstance(tz, str) else tz


def day_start_ms(day: date, tz: ZoneInfo | str) -> int:
    return to_ms(datetime.combine(day, time(), _zone(tz)))


def _bounds(day: str, tz) -> tuple[int, int]:
    first = date.fromisoformat(day)
    return day_start_ms(first, tz), day_start_ms(first + timedelta(1), tz)


def days(conn: Connection, tz: ZoneInfo | str, device: str | None = None) -> list[str]:
    """Local dates that have readings, with one index lookup per day."""
    tz, found = _zone(tz), set()
    sql = "SELECT min(ts) FROM readings WHERE device=? AND ts>=?"
    for d in _scope(conn, device):
        ts = conn.execute(sql, (d, -(2**62))).fetchone()[0]
        while ts is not None:
            day = from_ms(ts, tz).date()
            found.add(day.isoformat())
            ts = conn.execute(sql, (d, max(day_start_ms(day + timedelta(1), tz), ts + 1))).fetchone()[0]
    return sorted(found)


def _cell(name: str, value: object) -> str:
    if value is None:
        return ""
    if name in BOOL_COLUMNS and value in (0, 1):
        return "True" if value else "False"
    if name in _FLOAT_COLUMNS and type(value) is int:
        value = float(value)  # read back as it was written, although stored compactly
    return str(value)


def _combine(name: str, values: list) -> object:
    values = [v for v in values if v is not None]
    if not values:
        return None
    if name in _LAST_VALUE:
        return values[-1]
    if not all(isinstance(v, (int, float)) for v in values):
        return values[-1]
    if name in BOOL_COLUMNS or name == "error_code":
        return max(values)
    return round(sum(values) / len(values), 3)


def _time_average(samples: list, following: int | None, slot_end: int) -> float | None:
    """Mean of (ms, value) samples, each weighted by how long it held within the slot.

    As on the page, a reading holds until the next one, unless that is GAP_MS or more away.
    """
    times = [t for t, _ in samples]
    if following is None:  # the day's last reading: assume it held as long as the one before
        following = 2 * times[-1] - times[-2] if len(times) > 1 else times[-1]
    total = weight = 0
    for (t, value), after in zip(samples, [*times[1:], following]):
        if isinstance(value, (int, float)) and after - t < GAP_MS:
            held = min(after, slot_end) - t
            total += value * held
            weight += held
    return round(total / weight, 3) if weight else None


def day_rows(conn: Connection, day: str, tz: ZoneInfo | str, step: int = 0,
             device: str | None = None) -> Iterator[list[str]]:
    """Rows of one local day, as text in NEEDED + OPTIONAL order.

    With step (seconds) there is one row per slot, stamped with the slot's start.
    Power is averaged over time, since extra readings arrive when the heater changes state.
    Raises ValueError for a day that is not YYYY-MM-DD.
    """
    tz = _zone(tz)
    start, end = _bounds(day, tz)
    scope = _scope(conn, device)
    rows = conn.execute(
        f"SELECT ts, {', '.join(map(quote, PAGE_COLUMNS))} FROM readings "
        f"WHERE device IN ({','.join('?' * len(scope))}) AND ts>=? AND ts<? ORDER BY ts",
        (*scope, start, end))

    def text(ts: int, values) -> list[str]:
        stamp = from_ms(ts, tz).replace(tzinfo=None).isoformat(timespec="milliseconds")
        return [stamp, *map(_cell, PAGE_COLUMNS, values)]

    if step <= 0:
        for ts, *values in rows:
            yield text(ts, values)
        return
    width, slot, held = step * 1000, None, []

    power = PAGE_COLUMNS.index("current_inst_power")

    def flush(following: int | None) -> list[str]:
        out = [_combine(n, list(c)) for n, c in zip(PAGE_COLUMNS, zip(*(v for _, v in held)))]
        average = _time_average([(t, v[power]) for t, v in held], following, (slot + 1) * width)
        if average is not None:
            out[power] = average
        return text(slot * width, out)

    for ts, *values in rows:
        if ts // width != slot:
            if held:
                yield flush(ts)
            slot, held = ts // width, []
        held.append((ts, values))
    if held:
        yield flush(None)


def latest_change(conn: Connection, day: str, tz: ZoneInfo | str,
                  device: str | None = None) -> tuple[int, str] | None:
    """(last reading in ms, token) for one day, or None if it has no readings.

    The token changes when rows are added or removed, including older ones.
    """
    start, end = _bounds(day, tz)
    scope = _scope(conn, device)
    # The imported count changes when a live reading replaces an imported one.
    count, last, imported = conn.execute(
        f"SELECT count(*), max(ts), sum(source) FROM readings WHERE device IN ({','.join('?' * len(scope))}) "
        "AND ts>=? AND ts<?", (*scope, start, end)).fetchone()
    return (last, f"{last}-{count}-{imported}") if count else None


def save_schedule(conn: Connection, device: str, data: Mapping, fetched_ts: int) -> None:
    conn.execute("INSERT OR REPLACE INTO schedule VALUES(?, ?, ?)",
                 (device, fetched_ts, json.dumps(data, separators=(",", ":"))))


def get_schedule(conn: Connection, device: str | None = None) -> tuple[int, str] | None:
    """(fetched time in ms, JSON text) of the device's schedule, or else the newest."""
    stored = [r[0] for r in conn.execute("SELECT device FROM schedule ORDER BY fetched_ts DESC")]
    if not stored:
        return None
    return conn.execute("SELECT fetched_ts, data FROM schedule WHERE device=?",
                        (stored_name(device, stored) or stored[0],)).fetchone()


def save_device_info(conn: Connection, device: str, data: Mapping, fetched_ts: int) -> None:
    """Keeps what was known before when a later reply leaves something out."""
    row = conn.execute("SELECT data FROM device_info WHERE device=?", (device,)).fetchone()
    merged = {**(json.loads(row[0]) if row else {}), **data}
    conn.execute("INSERT OR REPLACE INTO device_info VALUES(?, ?, ?)",
                 (device, fetched_ts, json.dumps(merged, separators=(",", ":"))))


def get_device_info(conn: Connection, device: str | None = None) -> tuple[int, str] | None:
    """(fetched time in ms, JSON text) for the heater whose readings are shown.

    Before it has any readings, the configured or newest information is used.
    """
    # A web service upgraded before the collector has started finds no such table.
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='device_info'").fetchone():
        return None
    stored = [r[0] for r in conn.execute("SELECT device FROM device_info ORDER BY fetched_ts DESC")]
    if not stored:
        return None
    shown = _scope(conn, device)[0]
    if shown == UNKNOWN_DEVICE:
        shown = stored_name(device, stored) or stored[0]
    return conn.execute("SELECT fetched_ts, data FROM device_info WHERE device=?", (shown,)).fetchone()
