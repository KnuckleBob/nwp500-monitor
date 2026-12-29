import os
import tomllib

import pytest

from conftest import EMAIL, PASSWORD
from nwp500_monitor import config


def test_defaults(cfg):
    assert (cfg.retention_days, cfg.poll_seconds, cfg.listen, cfg.port, cfg.device) == (365, 30, "127.0.0.1", 8009, "")
    assert cfg.db_path == cfg.state_dir / "nwp500.db"


@pytest.mark.parametrize("line, name", [
    ("retention_days = -1", "retention_days"), ("poll_seconds = 5", "poll_seconds"), ("poll_seconds = 241", "poll_seconds.*240.*5 minutes"),
    ('port = "80"', "port"), ('timezone = "Mars/Olympus"', "timezone"), ("retention = 3", "retention"),
    ("device = 4", "device"), ('listen = ""', "listen"), ("retention_days = true", "retention_days")])
def test_errors_name_the_setting(cfg, line, name):
    cfg.config_path.write_text(line + "\n")
    with pytest.raises(config.ConfigError, match=name):
        config.load()


def test_longest_poll(cfg):
    cfg.config_path.write_text("poll_seconds = 240\n")
    assert config.load().poll_seconds == 240


@pytest.mark.parametrize("password", [PASSWORD, "a\nb\tc\x00\x7f\\", "ünï 🔥 ''' \"\"\"", " padded "])
def test_credentials_round_trip(cfg, password):
    old = os.umask(0)
    try:
        path = config.write_credentials(EMAIL, password)
    finally:
        os.umask(old)
    assert path.stat().st_mode & 0o777 == 0o600
    assert tomllib.loads(path.read_text())["password"] == password
    assert tuple(config.load_credentials()) == (EMAIL, password)
    assert list(path.parent.glob(".credentials-*")) == []
    assert password not in repr(config.load_credentials())


def test_open_permissions_refused_except_from_systemd(cfg, tmp_path, monkeypatch):
    path = config.write_credentials(EMAIL, PASSWORD)
    path.chmod(0o640)
    with pytest.raises(config.ConfigError, match="chmod 600"):
        config.load_credentials()
    monkeypatch.setenv("CREDENTIALS_DIRECTORY", str(path.parent))
    assert config.load_credentials().email == EMAIL


def test_broken_credentials_message_has_no_content(cfg):
    path = config.write_credentials(EMAIL, PASSWORD)
    path.write_text('password = "hunter2\n')
    with pytest.raises(config.ConfigError) as e:
        config.load_credentials()
    assert "hunter2" not in str(e.value)
