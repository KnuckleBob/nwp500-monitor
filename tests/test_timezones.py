"""The time zone question in setup."""

import io
import os
import select
import signal
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import pytest

from nwp500_monitor import cli, config, setup, timezones

ZONES = ["America/Chicago", "America/New_York", "Europe/London", "UTC"]
SRC = Path(__file__).parents[1] / "src"


def test_names_are_areas_and_utc():
    found = timezones.names()
    assert found == sorted(found)
    assert {"UTC", "America/New_York", "Europe/London"} <= set(found)
    assert all(z == "UTC" or z.split("/")[0] in timezones.AREAS for z in found)
    assert not {"US/Pacific", "Etc/UTC", "EST"} & set(found)
    assert "US/Pacific" in timezones.names("US/Pacific")
    assert "Mars/Olympus" not in timezones.names("Mars/Olympus")


def test_parse_and_offset():
    assert timezones.parse("america/new_york") == "America/New_York"
    assert timezones.parse("system") == "" == timezones.parse("")
    with pytest.raises(ValueError, match="Unknown time zone"):
        timezones.parse("Mars/Olympus")
    winter = datetime(2026, 1, 1, tzinfo=UTC)
    assert timezones.offset("America/Los_Angeles", winter) == "UTC-08:00"
    assert timezones.offset("Asia/Kolkata", winter) == "UTC+05:30"
    assert timezones.offset("America/St_Johns", winter) == "UTC-03:30"
    assert timezones.offset("UTC", winter) == "UTC+00:00"


def test_matching():
    assert timezones.matching(ZONES, "new york") == ["America/New_York"]
    assert timezones.matching(ZONES, "AMERICA") == ZONES[:2]
    assert timezones.matching(ZONES, "zz") == []


def test_picker_moves_pages_and_searches():
    picker = timezones.Picker(ZONES, "Europe/London")
    assert picker.selected() == "Europe/London"
    picker.move(-100)
    assert picker.selected() == ""  # the first row: same as this computer
    picker.move(-1)
    assert picker.index == 0
    picker.move(100)
    assert picker.selected() == "UTC"
    assert picker.visible(2) == ["Europe/London", "UTC"]
    picker.move(-4)
    assert picker.visible(2) == ["", "America/Chicago"]
    assert picker.visible(50) == ["", *ZONES]
    picker.search("new y")
    assert picker.matches == ["America/New_York"] and picker.selected() == "America/New_York"
    picker.search("new yz")
    assert picker.selected() is None and picker.visible(5) == []
    picker.move(1)
    picker.search("")
    assert picker.selected() == ""
    assert timezones.Picker(ZONES, "").selected() == ""


def answers(monkeypatch, *lines):
    typed = iter(lines)
    monkeypatch.setattr("builtins.input", lambda prompt: next(typed))


def test_plain_prompt(monkeypatch, capsys):
    answers(monkeypatch, "")
    assert timezones.ask(ZONES, "UTC", "UTC") is None
    answers(monkeypatch, "system")
    assert timezones.ask(ZONES, "UTC", "UTC") == ""
    answers(monkeypatch, "zz", "america", "new york")
    assert timezones.ask(ZONES, "", "UTC") == "America/New_York"
    shown = capsys.readouterr().out
    assert "No match." in shown and "  America/Chicago" in shown
    many = [f"Asia/Town{n:02}" for n in range(25)]
    answers(monkeypatch, "asia", "asia/town07")
    assert timezones.ask(many, "", "UTC") == "Asia/Town07"
    assert "and 5 more" in capsys.readouterr().out


@pytest.fixture
def settings(tmp_path, monkeypatch):
    monkeypatch.setenv("NWP500_CONFIG_DIR", str(tmp_path))
    monkeypatch.setenv("TZ", "Asia/Tokyo")  # only this shell has it, so setup must not name it
    monkeypatch.setattr(config.os.path, "realpath", lambda path: "/usr/share/zoneinfo/Europe/London")
    path = tmp_path / "config.toml"
    path.write_text('# Mine.\nretention_days = 30\n# timezone = "America/Chicago"\n')
    return path


def terminal(monkeypatch, is_one: bool) -> io.StringIO:
    class Stream(io.StringIO):
        def isatty(self):
            return is_one

    monkeypatch.setattr(sys, "stdin", Stream())
    out = Stream()
    monkeypatch.setattr(sys, "stdout", out)
    return out


@pytest.mark.parametrize("tty, yes", [(False, False), (True, True)])
def test_nothing_is_asked_without_a_terminal_or_with_yes(settings, monkeypatch, tty, yes):
    before = settings.read_text()
    out = terminal(monkeypatch, tty)
    monkeypatch.setattr(timezones, "pick", lambda *a: pytest.fail("asked"))
    setup.set_up_timezone(SimpleNamespace(yes=yes), None)
    assert out.getvalue() == "Time zone: Europe/London (same as this computer)\n"
    assert settings.read_text() == before


def test_setting_is_written_only_when_it_changes(settings, monkeypatch):
    before = settings.read_text()
    out = terminal(monkeypatch, True)
    for choice in (None, ""):  # Esc, and "same as this computer" while unset
        monkeypatch.setattr(timezones, "pick", lambda *a: choice)
        setup.set_up_timezone(SimpleNamespace(), None)
        assert settings.read_text() == before
    monkeypatch.setattr(timezones, "pick", lambda *a: "Asia/Tokyo")
    setup.set_up_timezone(SimpleNamespace(), None)
    assert settings.read_text() == '# Mine.\nretention_days = 30\ntimezone = "Asia/Tokyo"\n'
    assert out.getvalue().endswith("Time zone: Asia/Tokyo\n")
    setup.set_up_timezone(SimpleNamespace(), "")
    monkeypatch.delenv("TZ")
    assert 'timezone = ""' in settings.read_text() and config.load().timezone == "Europe/London"


@pytest.fixture
def quiet_setup(settings, monkeypatch):
    """run_setup with no Navien and no services; records the order of the steps."""
    steps = []
    monkeypatch.setattr(setup, "require_rights", lambda: None)
    monkeypatch.setattr(setup, "MACOS", False)
    monkeypatch.setattr(setup, "set_up_login",
                        lambda args, reuse: (setup.load_config(), steps.append("login")))
    monkeypatch.setattr(setup, "start_linux_services",
                        lambda: steps.append(f"start {setup.configured_timezone()}"))
    monkeypatch.setattr(setup, "set_up_apache", lambda args, port: None)
    return steps


def test_timezone_option(settings, quiet_setup, capsys):
    args = cli._parser().parse_args(["setup", "--yes", "--timezone", "asia/tokyo"])
    assert setup.run_setup(args) == 0
    assert quiet_setup == ["login", "start Asia/Tokyo"]
    assert "Time zone: Asia/Tokyo\n" in capsys.readouterr().out
    quiet_setup.clear()
    args.timezone = "Mars/Olympus"
    assert setup.run_setup(args) == 1
    assert quiet_setup == []  # refused before the login
    assert "Unknown time zone" in capsys.readouterr().out


def test_an_invalid_setting_can_be_replaced(settings, quiet_setup, monkeypatch, capsys):
    settings.write_text('timezone = "Mars/Olympus"\n')
    assert setup.run_setup(SimpleNamespace(yes=True)) == 1
    assert "not a known time zone" in capsys.readouterr().out
    monkeypatch.setattr(setup, "can_ask", lambda args: True)
    monkeypatch.setattr(timezones, "pick", lambda *a: "UTC")
    assert setup.run_setup(SimpleNamespace()) == 0
    assert quiet_setup == ["login", "start UTC"]


def drive(keys: list[bytes], term: str = "xterm", size=(10, 40),
          marker: bytes = b"search") -> str:
    """Run pick() on a real pseudo-terminal and return what it printed last."""
    import fcntl
    import pty
    import struct
    import termios

    # A test run in the background has Ctrl-C ignored, and children inherit that.
    code = ("import signal, sys\nsignal.signal(signal.SIGINT, signal.default_int_handler)\n"
            "sys.path.insert(0, sys.argv[1])\nfrom nwp500_monitor import timezones\n"
            "try:\n    print('RESULT', repr(timezones.pick('Europe/London', 'UTC')))\n"
            "except KeyboardInterrupt:\n    print('RESULT interrupted')\n")
    pid, fd = pty.fork()
    if pid == 0:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", *size, 0, 0))
        os.execve(sys.executable, [sys.executable, "-c", code, str(SRC)],
                  {"TERM": term, "PATH": os.environ["PATH"]})
    seen = b""

    def read_until(text: bytes) -> None:
        nonlocal seen
        end = time.monotonic() + 15
        while text not in seen:
            assert time.monotonic() < end, seen
            if select.select([fd], [], [], 0.1)[0]:
                seen += os.read(fd, 4096)

    try:
        read_until(marker)
        for key in keys:
            os.write(fd, key)
            time.sleep(0.2)
        read_until(b"RESULT")
        while b"\n" not in seen.split(b"RESULT")[1]:
            seen += os.read(fd, 4096)
    finally:
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.waitpid(pid, 0)
        os.close(fd)
    return seen.split(b"RESULT ")[1].split(b"\r")[0].decode()


def test_the_list_in_a_small_terminal():
    pytest.importorskip("curses")
    assert drive([b"new york", b"\r"]) == "'America/New_York'"
    assert drive([b"\x1b"]) == "None"
    assert drive([b"\x1bOH", b"\r"]) == "''"  # Home: the first row
    assert drive([b"zzzz", b"\r", b"\x1b"]) == "None"  # Enter does nothing with no match
    assert drive([b"\r"], size=(2, 8), marker=b"Choose") == "'Europe/London'"
    assert drive([b"\x03"]) == "interrupted"


def test_a_dumb_terminal_gets_the_prompt():
    pytest.importorskip("curses")
    assert drive([b"new york\r"], term="dumb", marker=b"]: ") == "'America/New_York'"
    assert drive([b"\r"], term="no-such-terminal", marker=b"]: ") == "None"
