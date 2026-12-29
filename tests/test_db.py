import json
import sqlite3
from datetime import datetime

import pytest

from conftest import MAC, reading
from nwp500_monitor import db


def at(text, cfg, fold=0):
    return db.to_ms(datetime.fromisoformat(text).replace(tzinfo=cfg.tz, fold=fold))


def test_migrate_twice_and_file_mode(cfg, conn):
    db.migrate(conn)
    assert conn.execute("SELECT value FROM meta").fetchone() == ("1",)
    assert cfg.db_path.stat().st_mode & 0o777 == 0o640
    assert conn.execute("PRAGMA journal_mode").fetchone() == ("wal",)
    assert conn.execute("PRAGMA auto_vacuum").fetchone() == (2,)
    conn.execute("UPDATE meta SET value='9'")
    with pytest.raises(RuntimeError):
        db.migrate(conn)


def test_new_columns_are_added_and_quoted(cfg, conn):
    name = 'odd "name"; DROP TABLE readings--'
    assert db.insert_reading(conn, MAC, 10_000, reading(**{name: 5, "brand_new": "x"}))
    assert conn.execute(f"SELECT {db.quote(name)}, brand_new FROM readings").fetchone() == (5, "x")
    other = db.connect(cfg.db_path)  # a second process with a stale column cache
    db.insert_reading(other, MAC, 20_000, reading(later=1))
    assert db.insert_reading(conn, MAC, 30_000, reading(later=2))
    other.close()


def test_duplicates_and_live_wins(conn):
    assert db.insert_reading(conn, MAC, 10_000, reading(1), source=db.IMPORTED)
    assert not db.insert_reading(conn, MAC, 10_000, reading(2), source=db.IMPORTED)
    assert db.insert_reading(conn, MAC, 10_000, reading(3))
    assert not db.insert_reading(conn, MAC, 10_000, reading(4), source=db.IMPORTED)
    assert not db.insert_reading(conn, MAC, 11_500, reading(5))  # the same message again
    assert db.insert_reading(conn, MAC, 40_000, reading(6))
    assert [r[0] for r in conn.execute("SELECT tank_upper_temperature FROM readings ORDER BY ts")] == [3, 6]


def test_token_changes_when_live_replaces_imported(cfg, conn):
    ts = at("2026-05-01T12:00:00", cfg)
    db.insert_reading(conn, MAC, ts, reading(1), source=db.IMPORTED)
    before = db.latest_change(conn, "2026-05-01", cfg.tz)
    assert db.insert_reading(conn, MAC, ts, reading(2))
    after = db.latest_change(conn, "2026-05-01", cfg.tz)
    assert after[0] == before[0] and after[1] != before[1]


def test_whole_floats_are_stored_as_integers(conn):
    db.insert_reading(conn, MAC, 10_000, reading(1195.0, a=1.5, b=float("inf"), c="2.0", d=None))
    assert conn.execute("SELECT tank_upper_temperature, typeof(tank_upper_temperature), a, b, c, d "
                        "FROM readings").fetchone() == (1195, "integer", 1.5, float("inf"), "2.0", None)


def test_days_rows_and_change_token(cfg, conn):
    for text in ("2026-03-07T23:59:59", "2026-03-08T00:00:05", "2026-03-08T23:59:59", "2026-04-01T12:00:00"):
        db.insert_reading(conn, MAC, at(text, cfg), reading(comp_use=1, heat_upper_use=None))
    assert db.days(conn, cfg.tz) == ["2026-03-07", "2026-03-08", "2026-04-01"]
    rows = list(db.day_rows(conn, "2026-03-08", "America/Los_Angeles"))
    assert [r[0] for r in rows] == ["2026-03-08T00:00:05.000", "2026-03-08T23:59:59.000"]
    assert len(rows[0]) == len(db.NEEDED + db.OPTIONAL)
    assert rows[0][3:5] == ["True", ""]
    before = db.latest_change(conn, "2026-03-08", cfg.tz)
    assert before[0] == at("2026-03-08T23:59:59", cfg)
    db.insert_reading(conn, MAC, at("2026-03-08T01:00:00", cfg), reading(), source=db.IMPORTED)
    assert db.latest_change(conn, "2026-03-08", cfg.tz) != before
    assert db.latest_change(conn, "2026-05-01", cfg.tz) is None
    with pytest.raises(ValueError):
        list(db.day_rows(conn, "../etc", cfg.tz))


def test_newest_heater_plus_imports(cfg, conn):
    db.insert_reading(conn, "old", at("2026-01-01T12:00:00", cfg), reading())
    db.insert_reading(conn, "new", at("2026-02-01T12:00:00", cfg), reading())
    db.insert_reading(conn, db.UNKNOWN_DEVICE, at("2025-12-01T12:00:00", cfg), reading(), source=db.IMPORTED)
    assert db.days(conn, cfg.tz) == ["2025-12-01", "2026-02-01"]
    assert db.days(conn, cfg.tz, device="O-L-D") == ["2025-12-01", "2026-01-01"]
    assert db.days(conn, cfg.tz, device="Garage") == ["2025-12-01", "2026-02-01"]
    assert db.relabel_imported(conn, "new") == 0  # two heaters: nothing to guess


def test_step_averages(cfg, conn):
    start = at("2026-05-01T12:00:00", cfg)
    for i in range(10):
        db.insert_reading(conn, MAC, start + i * 30_000, reading(
            100 + i, current_inst_power=1000 if i < 5 else 0, comp_use=int(i == 2), heat_upper_use=0,
            tou_status=2 if i == 0 else 1, error_code=96 if i == 3 else 0,
            dhw_operation_setting="HEAT_PUMP" if i < 9 else "ELECTRIC", dhw_charge_per=50.0 + i))
    db.insert_reading(conn, MAC, start + 600_000, reading(90))
    first, second = db.day_rows(conn, "2026-05-01", cfg.tz, step=300)
    row = dict(zip(db.NEEDED + db.OPTIONAL, first))
    assert row["timestamp"] == "2026-05-01T12:00:00.000"
    # The tenth reading is followed by 330 s of silence, so its power covers no time.
    assert (row["tank_upper_temperature"], row["current_inst_power"], row["dhw_charge_per"]) == ("104.5", "555.556", "54.5")
    assert (row["comp_use"], row["heat_upper_use"], row["heat_lower_use"]) == ("True", "False", "")
    assert (row["tou_status"], row["error_code"], row["dhw_operation_setting"]) == ("1", "96", "ELECTRIC")
    assert second[0] == "2026-05-01T12:10:00.000"


def test_readonly_cannot_write(cfg, conn):
    reader = db.connect(cfg.db_path, readonly=True)
    with pytest.raises(sqlite3.OperationalError):
        reader.execute("DELETE FROM readings")
    reader.close()


def test_schedule(conn):
    db.save_schedule(conn, MAC, {"reservation": []}, 1)
    db.save_schedule(conn, MAC, {"reservation": [1]}, 2)
    assert db.get_schedule(conn) == (2, '{"reservation":[1]}')
    db.save_schedule(conn, "bb", {}, 1)
    assert db.get_schedule(conn, "B-B") == (1, "{}")
    assert db.get_schedule(conn, "Garage") == (2, '{"reservation":[1]}')


def test_device_information(cfg, conn):
    assert db.get_device_info(conn) is None
    db.save_device_info(conn, MAC, {"volume_code": 2, "controller_serial_number": "S1"}, 1)
    db.save_device_info(conn, MAC, {"model_type_code": 513}, 2)  # a partial reply forgets nothing
    fetched, data = db.get_device_info(conn, "a heater's name")
    assert fetched == 2
    assert json.loads(data) == {"volume_code": 2, "controller_serial_number": "S1", "model_type_code": 513}
    db.insert_reading(conn, "other", 1000, reading())
    assert db.get_device_info(conn) is None  # not another heater's


def test_an_older_database_gains_the_table_without_a_new_version(cfg, conn):
    db.insert_reading(conn, db.UNKNOWN_DEVICE, 1000, reading())
    conn.execute("DROP TABLE device_info")
    assert db.get_device_info(conn) is None
    db.migrate(conn)
    db.save_device_info(conn, MAC, {"model_type_code": 513}, 1)
    assert conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone() == ("1",)
    assert db.relabel_imported(conn, MAC) == 1 and db.get_device_info(conn)[0] == 1
