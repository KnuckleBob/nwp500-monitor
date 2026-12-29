import csv
import gzip
import io

import pytest

from conftest import MAC, reading
from nwp500_monitor import config, db, importer

NAMES = ["timestamp", "tank_upper_temperature", "tank_lower_temperature", "comp_use", "temperature_type",
         "tou_status", "dhw_operation_setting", "error_code"]


def row(stamp, upper=120.0, unit="FAHRENHEIT", tou="2"):
    return [stamp, upper, 100.0, "True", unit, tou, "ENERGY_SAVER", "NO_ERROR"]


def write(path, rows, header=NAMES, tail=""):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerows(([header] if header else []) + rows)
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "wt", newline="") as f:
        f.write(out.getvalue() + tail)
    return path


def test_twice_gz_bad_and_partial_lines(cfg, conn, tmp_path):
    path = write(tmp_path / "log.csv.gz", [row("2026-05-01T12:00:00.123456"), ["junk"], row("not a time"),
                                           row("2026-05-01T12:00:30", tou="True")],
                 tail="2026-05-01T12:01:00,12")
    first = importer.import_files(conn, [path], cfg.tz)
    assert (first.added, first.present, first.bad) == (2, 0, 2)
    again = importer.import_files(conn, [path], cfg.tz)
    assert (again.added, again.present) == (0, 2)
    rows = [dict(zip(db.NEEDED + db.OPTIONAL, r)) for r in db.day_rows(conn, "2026-05-01", cfg.tz)]
    assert rows[0]["timestamp"] == "2026-05-01T12:00:00.123"
    assert (rows[0]["tou_status"], rows[0]["error_code"], rows[0]["comp_use"]) == ("2", "0", "True")
    assert rows[1]["tou_status"] == ""  # True cannot say whether it was peak


def test_celsius_and_camel_case(cfg, conn, tmp_path):
    header = ["timestamp", "tankUpperTemperature", "tankLowerTemperature", "temperatureType",
              "hpUpperOnDiffTempSetting", "currentSuperHeat", "dhwTemperatureSetting"]
    path = write(tmp_path / "c.csv", [["2026-05-01 12:00:00", 50, 40.5, "CELSIUS", 5, 10, 49]], header)
    assert importer.import_files(conn, [path], cfg.tz).added == 1
    assert conn.execute("SELECT tank_upper_temperature, tank_lower_temperature, temperature_type, "
                        "hp_upper_on_diff_temp_setting, current_super_heat, dhw_temperature_setting "
                        "FROM readings").fetchone() == (122.0, 104.9, "FAHRENHEIT", 9.0, 18.0, 120.2)


def test_without_heading_row(cfg, conn, tmp_path):
    values = dict.fromkeys(db.OLD_LOG_COLUMNS, 0)
    values.update(timestamp="2026-05-01T12:00:00.5", tank_upper_temperature=130.1, tank_lower_temperature=99,
                  tou_status=2, temperature_type="FAHRENHEIT")
    path = write(tmp_path / "old.csv", [list(values.values())], header=None)
    assert len(db.OLD_LOG_COLUMNS) == 102
    assert importer.import_files(conn, [path], cfg.tz).added == 1
    assert conn.execute("SELECT tank_upper_temperature, tou_status FROM readings").fetchone() == (130.1, 2)


def test_repeated_autumn_hour(cfg, conn, tmp_path):
    stamps = ["2026-11-01T00:59:30", "2026-11-01T01:00:00", "2026-11-01T01:30:00", "2026-11-01T01:59:30",
              "2026-11-01T01:00:00", "2026-11-01T01:30:00", "2026-11-01T01:59:30", "2026-11-01T02:00:00"]
    path = write(tmp_path / "dst.csv", [row(s, upper=100 + i) for i, s in enumerate(stamps)])
    assert importer.import_files(conn, [path], cfg.tz).added == 8
    assert [float(r[1]) for r in db.day_rows(conn, "2026-11-01", cfg.tz)] == [100 + i for i in range(8)]
    assert importer.import_files(conn, [path], cfg.tz).added == 0


def test_imports_join_the_live_heater(cfg, conn, tmp_path):
    path = write(tmp_path / "a.csv", [row("2026-05-01T12:00:00")])
    importer.import_files(conn, [path], cfg.tz)
    assert db.devices(conn) == [db.UNKNOWN_DEVICE]
    db.insert_reading(conn, MAC, 1_790_000_000_000, reading())
    assert len(db.days(conn, cfg.tz)) == 2  # shown together even before relabelling
    assert db.relabel_imported(conn, MAC) == 1
    assert db.devices(conn) == [MAC]
    assert importer.import_files(conn, [path], cfg.tz).added == 0


def test_device_option(cfg, conn, tmp_path):
    path = write(tmp_path / "a.csv", [row("2026-05-01T12:00:00")])
    assert importer.import_files(conn, [path], cfg.tz, device="Garage").added == 1  # no real heater yet
    conn.execute("DELETE FROM readings")
    db.insert_reading(conn, MAC, 1_790_000_000_000, reading())
    colons = ":".join(MAC[i:i + 2] for i in range(0, 12, 2)).upper()
    assert importer.import_files(conn, [path], cfg.tz, device=colons).added == 1
    assert db.devices(conn) == [MAC]
    with pytest.raises(config.ConfigError, match="--device") as e:
        importer.import_files(conn, [path], cfg.tz, device="Attic")
    assert MAC not in str(e.value)


def test_warns_about_rows_past_retention(cfg, conn, tmp_path):
    path = write(tmp_path / "old.csv", [row("2001-05-01T12:00:00")])
    assert importer.import_files(conn, [path], cfg.tz, retention_days=365).too_old == 1
