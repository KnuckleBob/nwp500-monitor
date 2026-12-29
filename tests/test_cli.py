import sys
import time

import pytest

from conftest import MAC, reading
from nwp500_monitor import cli, db


def test_status_backup_prune(cfg, conn, tmp_path, capsys):
    assert cli.main(["status"]) == 1
    db.insert_reading(conn, MAC, int(time.time() * 1000) - 3_600_000, reading())
    assert cli.main(["status"]) == 1
    db.insert_reading(conn, MAC, int(time.time() * 1000), reading())
    assert cli.main(["status"]) == 0
    assert MAC not in capsys.readouterr().out
    target = tmp_path / "copy.db"
    assert cli.main(["backup", str(target)]) == 0
    assert target.stat().st_mode & 0o777 == 0o600
    copy = db.connect(target, readonly=True)
    assert copy.execute("SELECT count(*) FROM readings").fetchone() == (2,)
    copy.close()
    assert cli.main(["backup", str(cfg.db_path)]) == 78
    assert cli.main(["prune", "--dry-run"]) == 0
    assert cli.main(["import", str(tmp_path / "none.csv")]) == 78


def test_bad_config_and_missing_modules(cfg, monkeypatch, capsys):
    for name in ("web", "setup"):
        monkeypatch.setitem(sys.modules, f"nwp500_monitor.{name}", None)
    with monkeypatch.context() as m:
        m.setattr(cli.importlib, "import_module",
                  lambda n: (_ for _ in ()).throw(ModuleNotFoundError(name=n)))
        for command in ("serve", "setup", "uninstall"):
            assert cli.main([command]) == 78
    assert "module is missing" in capsys.readouterr().err
    cfg.config_path.write_text("port = 0\n")
    assert cli.main(["status"]) == 78
    assert "port" in capsys.readouterr().err


def test_device_information_stays_through_backup_and_prune(cfg, conn, tmp_path):
    db.insert_reading(conn, MAC, 1000, reading())  # long past retention
    db.save_device_info(conn, MAC, {"model_type_code": 513}, 1)
    assert cli.main(["prune"]) == 0 and cli.main(["status"]) == 1  # nothing left to report
    assert cli.main(["backup", str(tmp_path / "copy.db")]) == 0
    copy = db.connect(tmp_path / "copy.db", readonly=True)
    assert copy.execute("SELECT count(*) FROM device_info").fetchone() == (1,)
    copy.close()
