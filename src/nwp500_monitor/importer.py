"""Import CSV logs written by the old logger or by any nwp500-python version."""

import csv
import gzip
import re
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from zoneinfo import ZoneInfo

from . import db
from .config import ConfigError

BATCH = 2000
_RENAMED = {"he_lower_on_t_diffemp_setting": "he_lower_on_diff_temp_setting"}
_DELTA = re.compile(r"_diff_temp_setting$|_super_heat$")
_TEMPERATURE = re.compile(r"temperature2?$|(temperature|_temp)_setting$|_temp_(min|max)$")
_FLOW = {"current_dhw_flow_rate", "recirc_dhw_flow_rate", "cumulated_dhw_flow_rate"}


@dataclass
class ImportResult:
    added: int = 0
    present: int = 0  # already in the database
    bad: int = 0
    too_old: int = 0  # older than the retention setting


def _column(name: str) -> str:
    name = name.strip().lstrip("\ufeff")
    if not name.islower():  # camelCase
        name = re.sub(r"(?<=[a-z0-9])([A-Z])", r"_\1", name).lower()
    return _RENAMED.get(name, name)


def _lines(path) -> Iterator[str]:
    """Complete lines only: the logger may still be writing the last one."""
    opener = gzip.open if str(path).endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8-sig", errors="replace", newline="") as f:
        for line in f:
            if line.endswith("\n"):
                yield line


def _number(text: str):
    for kind in (int, float):
        try:
            return kind(text)
        except ValueError:
            pass
    return text


@lru_cache(maxsize=65536)  # most cells repeat from row to row
def _value(name: str, text: str):
    text = text.strip()
    if text in ("", "None"):
        return None
    low = text.lower()
    if name == "tou_status":
        # Only the raw 1 or 2 tells peak from off-peak; True/False cannot.
        number = _number(text)
        return number if type(number) is int else None
    if low in ("true", "false"):
        return int(low == "true")
    number = _number(text)
    if not isinstance(number, str):
        return number
    text = text.rpartition(".")[2] if re.fullmatch(r"[A-Za-z]+\.[A-Z0-9_]+", text) else text
    if name == "error_code":
        from nwp500 import ErrorCode

        member = ErrorCode.__members__.get(text)
        return int(member) if member is not None else text
    return text


def _to_us_units(values: dict) -> None:
    kind = str(values.get("temperature_type") or "").lower()
    if not (kind.startswith("c") or kind == "1"):
        return
    for name, v in values.items():
        if not isinstance(v, (int, float)):
            continue
        if _DELTA.search(name):
            values[name] = round(v * 9 / 5, 3)
        elif _TEMPERATURE.search(name):
            values[name] = round(v * 9 / 5 + 32, 3)
        elif name in _FLOW:
            values[name] = round(v * 0.264172, 3)
    values["temperature_type"] = "FAHRENHEIT"


class _Clock:
    """Turns the logger's local times into UTC, following the repeated autumn hour."""

    def __init__(self, tz: ZoneInfo):
        self.tz, self.last, self.fold = tz, None, 0

    def ms(self, text: str) -> int:
        moment = datetime.fromisoformat(text.strip())
        if moment.tzinfo:
            return db.to_ms(moment)
        first = moment.replace(tzinfo=self.tz, fold=0).astimezone(UTC)
        second = moment.replace(tzinfo=self.tz, fold=1).astimezone(UTC)
        if second <= first:  # not a repeated time (a skipped one has second < first)
            self.fold = 0
        elif self.last is not None and (self.last - first).total_seconds() > 60:
            self.fold = 1  # the clock went backwards
        self.last = second if self.fold else first
        return db.to_ms(self.last)


def _layout(row: list[str]) -> list[str] | None:
    """Columns of a file with no heading row."""
    short = db.NEEDED + db.OPTIONAL
    names = {len(db.OLD_LOG_COLUMNS): db.OLD_LOG_COLUMNS, len(short): short}.get(len(row))
    if names and re.match(r"\d{4}-\d\d-\d\d[T ]", row[names.index("timestamp")]):
        return names
    return None


def read_rows(path, tz: ZoneInfo) -> Iterator[tuple[int, dict] | None]:
    """(time in ms, values) for each row; None for a line that cannot be used."""
    clock, names, kept_for, kept = _Clock(tz), None, None, []
    reader = csv.reader(_lines(path))
    while True:
        try:
            row = next(reader)
        except StopIteration:
            return
        except csv.Error:
            yield None
            continue
        if not row:
            continue
        heading = [_column(c) for c in row] if any("timestamp" in c.lower() for c in row) else []
        if "timestamp" in heading:
            names = heading
            continue
        columns = names or _layout(row)
        if not columns or len(row) != len(columns):
            yield None
            continue
        try:
            ts = clock.ms(row[columns.index("timestamp")])
        except ValueError:
            yield None
            continue
        if columns is not kept_for:
            kept_for = columns
            kept = [(i, n) for i, n in enumerate(columns)
                    if n not in ("", "timestamp", "mac_address") and not n.endswith("_raw")]
        values = {n: _value(n, row[i]) for i, n in kept}
        _to_us_units(values)
        if not any(isinstance(values.get(n), (int, float))
                   for n in ("tank_upper_temperature", "tank_lower_temperature")):
            yield None
            continue
        yield ts, values


def default_device(conn: db.Connection) -> str:
    real = [d for d in db.devices(conn) if d != db.UNKNOWN_DEVICE]
    return real[0] if len(real) == 1 else db.UNKNOWN_DEVICE


def chosen_device(conn: db.Connection, wanted: str) -> str:
    """The stored heater meant by --device; any name will do while there is none."""
    real = [d for d in db.devices(conn) if d != db.UNKNOWN_DEVICE]
    if not real:
        return wanted
    found = db.stored_name(wanted, real)
    if found is None:
        raise ConfigError("No heater in the database matches --device. Leave --device out, "
                          "or check 'device' in config.toml.")
    return found


def import_files(conn: db.Connection, paths, tz: ZoneInfo, retention_days: int = 0,
                 device: str | None = None) -> ImportResult:
    from .prune import cutoff_day

    device = chosen_device(conn, device) if device else default_device(conn)
    cutoff = db.day_start_ms(cutoff_day(retention_days, tz), tz) if retention_days else None
    result, pending = ImportResult(), 0
    try:
        for path in paths:
            for row in read_rows(path, tz):
                if row is None:
                    result.bad += 1
                    continue
                if not pending:
                    conn.execute("BEGIN IMMEDIATE")
                if db.insert_reading(conn, device, *row, source=db.IMPORTED):
                    result.added += 1
                    result.too_old += cutoff is not None and row[0] < cutoff
                else:
                    result.present += 1
                pending += 1
                if pending >= BATCH:
                    conn.execute("COMMIT")
                    pending = 0
    finally:
        if conn.in_transaction:
            conn.execute("COMMIT")
    return result
