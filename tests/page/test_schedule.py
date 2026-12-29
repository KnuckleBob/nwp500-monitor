"""The page's reading of schedule.json, as the collector saves it and db.get_schedule returns it."""

import json
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest
from nwp500.encoding import encode_week_bitfield

from nwp500_monitor import db
from nwp500_monitor.collector import schedule_from

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"]


def entry(days, hour, minute, mode, param, enable=2):
    return SimpleNamespace(enable=enable, week=encode_week_bitfield(days), hour=hour, min=minute,
                           mode=mode, param=param)


def as_page_reads(tmp_path, schedule):
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    conn = db.connect(tmp_path / "s.db")
    db.migrate(conn)
    db.save_schedule(conn, "heater", schedule_from(schedule), 1)
    text = db.get_schedule(conn, "heater")[1]
    conn.close()
    out = subprocess.run([node, Path(__file__).with_name("sched.js")], input=text, capture_output=True,
                         text=True, check=True).stdout
    return json.loads(out)


def test_days_mode_and_fahrenheit(tmp_path):
    result = as_page_reads(tmp_path, SimpleNamespace(reservation_use=2, reservation=[
        entry(WEEKDAYS, 6, 30, 4, 120),             # High demand, 60 °C
        entry(["saturday", "sunday"], 21, 5, 1, 98),  # Heat pump, 49 °C
        entry(WEEKDAYS, 12, 0, 2, 100, enable=1),   # switched off
    ]))
    first, second = result["entries"]
    assert (sorted(first["d"]), first["m"], first["mode"]) == ([1, 2, 3, 4, 5], 390, 4)  # 0 is Sunday
    assert first["temp"] == pytest.approx(140.0)
    assert (sorted(second["d"]), second["m"], second["mode"]) == ([0, 6], 1265, 1)
    assert second["temp"] == pytest.approx(120.2)


def test_a_schedule_that_is_off_is_not_used(tmp_path):
    result = as_page_reads(tmp_path, SimpleNamespace(reservation_use=1, reservation=[entry(WEEKDAYS, 6, 0, 3, 120)]))
    assert "turned off" in result["error"]
