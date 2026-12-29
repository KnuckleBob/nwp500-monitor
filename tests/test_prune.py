import subprocess
import sys
import textwrap
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

from conftest import MAC, reading
from nwp500_monitor import db, prune


@pytest.mark.parametrize("today", ["2026-03-10", "2026-11-03"])  # both sides of a clock change
def test_keeps_exactly_n_local_days(cfg, conn, today):
    today = date.fromisoformat(today)
    for back in range(6):
        for clock in ("00:00:05", "23:59:55"):
            moment = datetime.fromisoformat(f"{today - timedelta(back)}T{clock}").replace(tzinfo=cfg.tz)
            db.insert_reading(conn, MAC, db.to_ms(moment), reading())
    now = datetime.fromisoformat(f"{today}T23:59:59").replace(tzinfo=cfg.tz)
    assert prune.prune(conn, 0, cfg.tz, now=now).rows == 0
    assert prune.prune(conn, 3, cfg.tz, dry_run=True, now=now).rows == 6
    assert len(db.days(conn, cfg.tz)) == 6
    assert prune.prune(conn, 3, cfg.tz, now=now, pause=0).rows == 6
    assert db.days(conn, cfg.tz) == [str(today - timedelta(b)) for b in (2, 1, 0)]
    with pytest.raises(ValueError):
        prune.prune(conn, -1, cfg.tz)


def test_prune_while_another_process_writes(cfg, conn, tmp_path):
    now = db.to_ms(datetime.now(cfg.tz))
    conn.execute("BEGIN")
    for i in range(30_000):
        db.insert_reading(conn, MAC, now - 40 * 86_400_000 + i * 3000, reading(note="x" * 200), source=db.IMPORTED)
    conn.execute("COMMIT")
    size = cfg.db_path.stat().st_size + Path(f"{cfg.db_path}-wal").stat().st_size
    stop = tmp_path / "stop"
    writer = subprocess.Popen([sys.executable, "-c", textwrap.dedent(f"""
        import os, sys, time
        sys.path.insert(0, {str(Path(db.__file__).parents[1])!r})
        from nwp500_monitor import db
        conn = db.connect({str(cfg.db_path)!r}, timeout=5)
        n = 0
        while not os.path.exists({str(stop)!r}):
            db.insert_reading(conn, {MAC!r}, {now} + n * 10000, {{"tank_upper_temperature": 1.0}})
            n += 1
            print(n, flush=True)
            time.sleep(0.01)
    """)], stdout=subprocess.PIPE, text=True)
    assert writer.stdout.readline()
    result = prune.prune(conn, 7, cfg.tz, pause=0.01)
    stop.touch()
    written = int(writer.communicate(timeout=20)[0].split()[-1])
    assert writer.returncode == 0
    assert result.rows == 30_000
    assert conn.execute("SELECT count(*) FROM readings").fetchone()[0] == written
    assert cfg.db_path.stat().st_size < size / 3  # space was given back
