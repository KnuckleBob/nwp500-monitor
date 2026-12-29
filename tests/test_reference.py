"""The real log: page data for every day must match the old converter's.

Set NWP500_TEST_LOG to the log. NWP500_TEST_DAYS may name a folder of daily
files made by web_days.py; without it they are worked out from the log.
"""

import csv
import os
from pathlib import Path

import pytest

from nwp500_monitor import db, importer

LOG = Path(os.environ.get("NWP500_TEST_LOG", "/nonexistent"))


def reference():
    folder = os.environ.get("NWP500_TEST_DAYS")
    if folder:
        return {p.stem: list(csv.reader(p.open())) for p in Path(folder).glob("*-*-*.csv")}
    days = {}
    with LOG.open(newline="") as f:
        for r in csv.DictReader(f):
            days.setdefault(r["timestamp"][:10], {})[r["timestamp"]] = [r.get(c, "") for c in db.NEEDED + db.OPTIONAL]
    return {d: [rows[s] for s in sorted(rows)] for d, rows in days.items()}


def same(column, got, want):
    if column == "timestamp":
        return got == want[:23]  # stored to the millisecond
    if got == want:
        return True
    try:
        return float(got) == float(want)
    except ValueError:
        return False


@pytest.mark.skipif(not LOG.is_file(), reason="NWP500_TEST_LOG is not set")
def test_every_day_matches(cfg, conn):
    expected = reference()
    total = sum(map(len, expected.values()))
    first = importer.import_files(conn, [LOG], cfg.tz)
    assert (first.added, first.bad) == (total, 0)
    again = importer.import_files(conn, [LOG], cfg.tz)
    assert (again.added, again.present) == (0, total)
    assert db.days(conn, cfg.tz) == sorted(expected)
    columns = db.NEEDED + db.OPTIONAL
    for day, want in expected.items():
        got = list(db.day_rows(conn, day, cfg.tz))
        assert len(got) == len(want), day
        for a, b in zip(got, want):
            assert all(map(same, columns, a, b)), (day, a, b)
