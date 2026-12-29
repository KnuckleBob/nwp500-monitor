"""Delete readings older than the configured number of days."""

import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from . import db

BATCH = 2000


@dataclass
class PruneResult:
    rows: int
    first_day_kept: date | None  # None when everything is kept


def cutoff_day(retention_days: int, tz: ZoneInfo, now: datetime | None = None) -> date:
    """The oldest local day kept: today and the retention_days - 1 days before it."""
    today = (now or datetime.now(tz)).astimezone(tz).date()
    return today - timedelta(retention_days - 1)


def prune(conn: db.Connection, retention_days: int, tz: ZoneInfo, dry_run: bool = False,
          now: datetime | None = None, pause: float = 0.05) -> PruneResult:
    if retention_days < 0:
        raise ValueError("retention_days cannot be negative")
    if retention_days == 0:
        return PruneResult(0, None)
    first = cutoff_day(retention_days, tz, now)
    cutoff = db.day_start_ms(first, tz)
    total = 0
    for device in db.devices(conn):
        if dry_run:
            total += conn.execute("SELECT count(*) FROM readings WHERE device=? AND ts<?",
                                  (device, cutoff)).fetchone()[0]
            continue
        while True:
            row = conn.execute("SELECT ts FROM readings WHERE device=? AND ts<? ORDER BY ts LIMIT 1 OFFSET ?",
                               (device, cutoff, BATCH - 1)).fetchone()
            limit = row[0] + 1 if row else cutoff
            done = conn.execute("DELETE FROM readings WHERE device=? AND ts<?", (device, limit)).rowcount
            total += done
            if not row:
                break
            time.sleep(pause)  # let the collector write between batches
    if not dry_run and total:
        while conn.execute("PRAGMA freelist_count").fetchone()[0]:
            conn.executescript("PRAGMA incremental_vacuum(1000)")  # execute() would free one page
            time.sleep(pause)
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchall()
    return PruneResult(total, first)
