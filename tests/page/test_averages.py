"""Long ranges draw from 5-minute averages: their totals must stay close to those of the full readings.

Set WH_DB=/path/to/nwp500.db to check a real log instead of made-up readings.
"""

import json
import os
import shutil
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from nwp500_monitor import db

ZONE = ZoneInfo("America/Chicago")


def made_up(path):
    """A week with heating runs, element use, a daily mode change and gaps."""
    conn = db.connect(path)
    db.migrate(conn)
    conn.execute("BEGIN")
    for day in range(7):
        moment = datetime(2026, 9, 1 + day, tzinfo=ZONE)
        for step in range(2880):
            hour = step / 120
            if day == 3 and 9 <= hour < 14:
                continue
            heating = 5.07 <= hour % 8 < 7.33
            element = heating and 5.5 <= hour % 8 < 6.1
            values = {"tank_upper_temperature": 100.0 if 6 <= hour < 8 else 118.0,
                      "tank_lower_temperature": 96.0, "comp_use": int(heating), "heat_upper_use": int(element),
                      "heat_lower_use": 0, "current_inst_power": 3800.0 if element else 420.0 if heating else 1.0,
                      "temperature_type": "FAHRENHEIT", "tou_status": 1,
                      "dhw_operation_setting": "HEAT_PUMP" if 16 <= hour < 21 else "ENERGY_SAVER"}
            db.insert_reading(conn, "heater", db.to_ms(moment + timedelta(seconds=30 * step, milliseconds=412)), values)
    conn.execute("COMMIT")
    conn.close()


def test_averaged_totals_match_full_totals(tmp_path):
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    real = os.environ.get("WH_DB")
    path = Path(real) if real else tmp_path / "made.db"
    zone = os.environ.get("WH_TZ", "America/Chicago")
    if not real:
        made_up(path)
    conn = db.connect(path, readonly=True)
    for kind, step in (("full", 0), ("coarse", 300)):
        (tmp_path / kind).mkdir()
        for day in db.days(conn, zone):
            text = "".join(",".join(row) + "\n" for row in db.day_rows(conn, day, zone, step))
            (tmp_path / kind / f"{day}.csv").write_text(text)
    conn.close()
    out = subprocess.run([node, Path(__file__).with_name("totals.js"), tmp_path], capture_output=True,
                         text=True, check=True).stdout
    result = json.loads(out)
    full, coarse = result["full"], result["coarse"]

    def off(a, b):
        return abs(b - a) / a * 100 if a else abs(b)

    report = {name: (round(full[name], 2), round(coarse[name], 2), round(off(full[name], coarse[name]), 2))
              for name in ("hours", "low", "hp", "el", "kwh", "slots")}
    modes = [(round(a, 2), round(b, 2)) for a, b in zip(full["mh"], coarse["mh"]) if a or b]
    print("full, averaged, % apart:", report, "\nmode hours:", modes)
    assert coarse["hours"] > 0 and coarse["kwh"] > 0
    for name in ("hours", "slots"):
        assert off(full[name], coarse[name]) <= 1, name
    # db.day_rows averages power over time, so the extra readings sent when the heater changes what it is
    # doing do not skew it (on a real log: 0.1% under; averaging per reading was about 1.2% under).
    assert off(full["kwh"], coarse["kwh"]) <= 0.5
    # "Element on" is true for a whole slot if it was on at all, so a little moves between the two sources.
    for name in ("hp", "el"):
        assert abs(full[name] - coarse[name]) <= 0.015 * full["kwh"], name
    # Each mode to within 1% of all logged time.
    for a, b in zip(full["mh"], coarse["mh"]):
        assert abs(a - b) <= 0.01 * full["hours"]
    for a, b in zip(full["mk"], coarse["mk"]):
        assert abs(a - b) <= 0.015 * full["kwh"]
