"""Settings and the Navien login."""

import json
import os
import stat
import sys
import tempfile
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple
from zoneinfo import ZoneInfo

# The collector leaves this in the state folder after a refused login.
REJECTED_MARKER = "login-rejected"


class ConfigError(Exception):
    """A problem the user can fix; the message says how."""


@dataclass
class Config:
    retention_days: int
    poll_seconds: int
    timezone: str
    device: str  # "" means the first heater on the account
    listen: str
    port: int
    config_path: Path
    state_dir: Path
    db_path: Path
    credentials_path: Path

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)


class Credentials(NamedTuple):
    email: str
    password: str

    def __repr__(self) -> str:
        return "Credentials(hidden)"


def _dirs() -> tuple[Path, Path]:
    if sys.platform == "darwin":
        config = state = Path.home() / "Library/Application Support/nwp500"
    else:
        config, state = Path("/etc/nwp500"), Path("/var/lib/nwp500")
    return (Path(os.environ.get("NWP500_CONFIG_DIR") or config),
            Path(os.environ.get("NWP500_STATE_DIR") or state))


def system_timezone(use_tz: bool = True) -> str:
    """The computer's zone. use_tz=False skips TZ, which the services do not get from a shell."""
    candidates = [os.environ.get("TZ", "").lstrip(":")] if use_tz else []
    try:
        candidates.append(os.path.realpath("/etc/localtime").partition("zoneinfo/")[2])
    except OSError:
        pass
    for name in candidates:
        try:
            ZoneInfo(name)
            return name
        except Exception:
            continue
    return "UTC"


def load() -> Config:
    config_dir, state_dir = _dirs()
    path = config_dir / "config.toml"
    try:
        with open(path, "rb") as f:
            data = tomllib.load(f)
    except FileNotFoundError:
        data = {}
    except PermissionError:
        raise ConfigError(f"No permission to read {path}.") from None
    except (tomllib.TOMLDecodeError, UnicodeDecodeError) as e:
        raise ConfigError(f"{path} is not valid TOML: {e}") from None

    defaults = {"retention_days": 365, "poll_seconds": 30, "timezone": "", "device": "",
                "listen": "127.0.0.1", "port": 8009}
    unknown = sorted(set(data) - set(defaults))
    if unknown:
        raise ConfigError(f"Unknown setting {unknown[0]!r} in {path}. "
                          f"The settings are: {', '.join(defaults)}.")
    values = defaults | data

    def number(name: str, low: int, high: int, reason: str = "") -> int:
        v = values[name]
        if type(v) is not int or not low <= v <= high:
            raise ConfigError(f"{name} in {path} must be a whole number from {low} to {high}, not {v!r}.{reason}")
        return v

    def text(name: str) -> str:
        v = values[name]
        if not isinstance(v, str):
            raise ConfigError(f'{name} in {path} must be text in quotes, such as {name} = "...".')
        return v.strip()

    zone = text("timezone") or system_timezone()
    try:
        ZoneInfo(zone)
    except Exception:
        raise ConfigError(f"timezone in {path} is not a known time zone: {zone!r}. "
                          'Use a name such as "America/Chicago".') from None
    listen = text("listen")
    if not listen:
        raise ConfigError(f'listen in {path} must be an address, such as "127.0.0.1".')
    return Config(
        retention_days=number("retention_days", 0, 36500),
        poll_seconds=number("poll_seconds", 15, 240,
                            " The page counts no time across gaps of 5 minutes or more."),
        timezone=zone,
        device=text("device"),
        listen=listen,
        port=number("port", 1, 65535),
        config_path=path,
        state_dir=state_dir,
        db_path=state_dir / "nwp500.db",
        credentials_path=config_dir / "credentials.toml",
    )


def load_credentials() -> Credentials:
    directory = os.environ.get("CREDENTIALS_DIRECTORY")
    path = Path(directory) / "credentials.toml" if directory else None
    # systemd's copy has its own access rules, so only our own file is checked.
    managed = path is not None and path.exists()
    if not managed:
        path = _dirs()[0] / "credentials.toml"
    try:
        with open(path, "rb") as f:
            if not managed and stat.S_IMODE(os.fstat(f.fileno()).st_mode) & 0o077:
                raise ConfigError(f"{path} can be read by other users. Fix it with: chmod 600 '{path}'")
            data = tomllib.load(f)
    except FileNotFoundError:
        raise ConfigError(f"No Navien login saved yet ({path}). Run: nwp500 login") from None
    except PermissionError:
        raise ConfigError(f"No permission to read {path}.") from None
    except (tomllib.TOMLDecodeError, UnicodeDecodeError):
        # The parser's message could quote the password.
        raise ConfigError(f"{path} is not valid TOML. Run: nwp500 login") from None
    email, password = data.get("email"), data.get("password")
    if not (isinstance(email, str) and email and isinstance(password, str) and password):
        raise ConfigError(f"{path} must set both email and password. Run: nwp500 login")
    return Credentials(email, password)


def _toml_string(value: str) -> str:
    # A JSON string is a valid TOML basic string, apart from DEL.
    return json.dumps(value, ensure_ascii=False).replace("\x7f", "\\u007f")


def write_credentials(email: str, password: str) -> Path:
    config_dir, state_dir = _dirs()
    config_dir.mkdir(parents=True, exist_ok=True)
    path = config_dir / "credentials.toml"
    fd, tmp = tempfile.mkstemp(dir=config_dir, prefix=".credentials-")  # created 0600
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(f"email = {_toml_string(email)}\npassword = {_toml_string(password)}\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)
    try:
        (state_dir / REJECTED_MARKER).unlink(missing_ok=True)
    except OSError:
        pass
    return path
