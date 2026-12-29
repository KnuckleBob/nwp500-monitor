"""The macOS shell scripts, the switch between install.sh and Homebrew, and the formula.

Everything runs with a temporary HOME; nothing reaches the network or launchd.
"""

import hashlib
import os
import plistlib
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from nwp500_monitor import __version__, setup

ROOT = Path(__file__).parents[1]
SH = ROOT / "packaging/sh"
macos = pytest.mark.skipif(sys.platform != "darwin", reason="macOS only")


@pytest.fixture
def home(tmp_path, monkeypatch):
    path = tmp_path / "home"
    path.mkdir()
    monkeypatch.setenv("HOME", str(path))
    monkeypatch.setenv("NWP500_DRY_RUN", "1")
    for name in ("NWP500_APP", "NWP500_CONFIG_DIR", "NWP500_STATE_DIR"):
        monkeypatch.delenv(name, raising=False)
    return path


def program(folder: Path) -> Path:
    """The files of an installed program folder that the launcher reads."""
    (folder / "src/nwp500_monitor").mkdir(parents=True)
    shutil.copy(ROOT / "src/nwp500_monitor/__init__.py", folder / "src/nwp500_monitor")
    shutil.copy(ROOT / "packaging/requirements.lock", folder)
    shutil.copy(SH / "env.sh", folder)
    shutil.copy(SH / "nwp500", folder)
    (folder / "nwp500").chmod(0o755)
    return folder


def script(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n" + text)
    path.chmod(0o755)


@macos
def test_version_needs_no_environment(home, tmp_path, monkeypatch):
    app = program(tmp_path / "opt/libexec")
    monkeypatch.setenv("NWP500_APP", str(app))
    result = subprocess.run(["sh", app / "nwp500", "--version"], capture_output=True, text=True, check=True)
    assert result.stdout == f"nwp500-monitor {__version__}\n"
    assert not list(home.iterdir())


@macos
def test_launcher_uses_the_given_app_and_repoints_the_environment(home, tmp_path, monkeypatch):
    app = program(tmp_path / "opt/libexec")
    base = home / "Library/Application Support/nwp500"
    lock = hashlib.sha256((app / "requirements.lock").read_bytes()).hexdigest()[:16]
    venv = base / f"env/venvs/{lock}.test"
    # Stands in for Python: passes the usability check, then shows what it got.
    script(venv / "bin/python", '[ "$2" = -c ] && exit 0\necho "$NWP500_APP"\n')
    (venv / ".complete").touch()
    pth = venv / "lib/python3.14/site-packages/nwp500_monitor.pth"
    pth.parent.mkdir(parents=True)
    pth.write_text("/somewhere/else/src\n")
    (base / "env/venv").symlink_to(f"venvs/{venv.name}")
    base.chmod(0o755)
    monkeypatch.setenv("NWP500_APP", str(app))

    result = subprocess.run(["sh", app / "nwp500", "status"], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == str(app)
    assert pth.read_text() == f"{app}/src\n"
    assert list(pth.parent.iterdir()) == [pth]
    written = pth.stat().st_mtime_ns
    subprocess.run(["sh", app / "nwp500", "status"], capture_output=True, check=True)
    assert pth.stat().st_mtime_ns == written


@macos
def test_base_folder_is_private_before_the_environment_is_built(home, tmp_path, monkeypatch):
    app = program(tmp_path / "libexec")
    with open(app / "env.sh", "a") as file:  # no download in a test
        file.write('build_env() { ls -ld "${NWP500_ENV%/env}"; return 1; }\n')
    monkeypatch.setenv("NWP500_APP", str(app))
    result = subprocess.run(["sh", app / "nwp500", "status"], capture_output=True, text=True)
    assert result.returncode == 1
    assert result.stdout.startswith("drwx------")

    result = subprocess.run(["sh", app / "nwp500", "uninstall"], capture_output=True, text=True, check=True)
    assert "brew uninstall nwp500-monitor" in result.stderr


def wait_for(condition, seconds=10.0):
    end = time.monotonic() + seconds
    while not condition():
        assert time.monotonic() < end, "timed out"
        time.sleep(0.05)


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


@pytest.fixture
def job(home, tmp_path, monkeypatch):
    """Starts run.sh through an "opt" link, as launchd would under Homebrew."""
    monkeypatch.setenv("NWP500_WAIT_SECONDS", "0.2")
    started = []
    opt = tmp_path / "opt"
    pids = tmp_path / "pid"

    def version(name: str, body: str = "exec sleep 60\n") -> Path:
        folder = tmp_path / name
        script(folder / "nwp500", f'echo $$ >"{pids}"\n{body}')
        shutil.copy(SH / "run.sh", folder)
        return folder

    def point(folder: Path | None) -> None:
        opt.unlink(missing_ok=True)
        if folder:
            opt.symlink_to(folder)

    def start(name="collector", command="collect", body="exec sleep 60\n"):
        point(version("v1", body))
        process = subprocess.Popen(["sh", opt / "run.sh", name, command], start_new_session=True)
        started.append(process)
        wait_for(lambda: pids.exists() and pids.read_text().strip())
        return process, int(pids.read_text())

    yield SimpleNamespace(start=start, version=version, point=point, home=home)
    for process in started:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass
        process.wait()


def test_job_leaves_when_a_new_program_is_in_place(job):
    process, child = job.start()
    job.point(None)  # brew is replacing the link
    time.sleep(0.8)
    assert process.poll() is None and alive(child)
    unfinished = job.version("v2")
    (unfinished / "nwp500").unlink()
    job.point(unfinished)
    time.sleep(0.8)
    assert process.poll() is None and alive(child)
    job.point(job.version("v3"))
    assert process.wait(10) == 0
    assert not alive(child)
    assert "program was updated" in (job.home / "Library/Logs/nwp500/collector.log").read_text()


def test_job_waiting_for_a_new_login_also_leaves(job):
    process, _ = job.start(body="exit 78\n")
    log = job.home / "Library/Logs/nwp500/collector.log"
    wait_for(lambda: log.exists() and "Waiting until" in log.read_text())
    job.point(job.version("v2"))
    assert process.wait(10) == 0


def test_cleanup_job_is_left_to_finish(job):
    process, child = job.start("prune", "prune")
    job.point(job.version("v2"))
    time.sleep(0.8)
    assert process.poll() is None and alive(child)


def test_job_stops_promptly(job, monkeypatch):
    monkeypatch.setenv("NWP500_WAIT_SECONDS", "30")
    process, child = job.start()
    process.terminate()
    assert process.wait(5) == 0
    assert not alive(child)


def homebrew_program(tmp_path: Path, monkeypatch) -> Path:
    app = tmp_path / "opt/libexec"
    shutil.copytree(ROOT / "packaging/launchd", app / "launchd")
    shutil.copy(ROOT / "packaging/config-macos.toml", app)
    monkeypatch.setenv("NWP500_APP", str(app))
    return app


def test_config_is_created_once(home, tmp_path, monkeypatch):
    app = homebrew_program(tmp_path, monkeypatch)
    monkeypatch.setenv("NWP500_CONFIG_DIR", str(tmp_path))
    target = tmp_path / "config.toml"
    setup.create_mac_config()
    assert target.read_bytes() == (app / "config-macos.toml").read_bytes()
    assert target.stat().st_mode & 0o777 == 0o600
    target.write_text("port = 8010\n")
    setup.create_mac_config()
    assert target.read_text() == "port = 8010\n"


@macos
def test_setup_under_homebrew_takes_over_from_install_sh(home, tmp_path, monkeypatch, capsys):
    app = homebrew_program(tmp_path, monkeypatch)
    base = home / "Library/Application Support/nwp500"
    (base / "app").mkdir(parents=True)
    (base / "nwp500.db").write_text("readings")
    link = home / ".local/bin/nwp500"
    link.parent.mkdir(parents=True)
    link.symlink_to(base / "app/nwp500")
    monkeypatch.setattr(setup, "set_up_login", lambda args, reuse: None)

    assert setup.run_setup(SimpleNamespace()) == 0
    web = plistlib.loads((home / "Library/LaunchAgents/com.nwp500.web.plist").read_bytes())
    assert web["ProgramArguments"][1] == f"{app}/run.sh"
    assert web["StandardErrorPath"] == f"{home}/Library/Logs/nwp500/web.err"
    assert (base / "config.toml").exists() and (base / "nwp500.db").exists()
    assert not (base / "app").exists() and not link.is_symlink()
    assert "Removed the program install.sh had installed" in capsys.readouterr().out

    assert setup.run_uninstall(SimpleNamespace()) == 0
    assert "brew uninstall nwp500-monitor" in capsys.readouterr().out


@macos
def test_install_sh_and_homebrew_do_not_mix(home, tmp_path, monkeypatch):
    brewed = tmp_path / "brewed"
    monkeypatch.setenv("NWP500_BREW_DIRS", f"{tmp_path}/absent {brewed}")
    install = ["sh", ROOT / "install.sh", "--force", "--no-setup", "--dry-run"]

    # Without it, install.sh works as before and the plists get their place from setup.
    subprocess.run(install, capture_output=True, check=True)
    app = home / "Library/Application Support/nwp500/app"
    assert "@APP@/run.sh" in (app / "launchd/com.nwp500.web.plist").read_text()
    shutil.rmtree(home / "Library")

    brewed.mkdir()
    for extra, advice in (([], "brew upgrade"), (["--uninstall"], "brew uninstall")):
        result = subprocess.run(install + extra, capture_output=True, text=True)
        assert result.returncode == 1
        assert advice in result.stderr
    assert not (home / "Library").exists()


def test_formula_generator(tmp_path):
    tarball = tmp_path / "source.tar.gz"
    tarball.write_bytes(b"release")
    make = ["sh", ROOT / "packaging/homebrew/make-formula.sh", "1.2.3", tarball]
    formula = subprocess.run(make, capture_output=True, text=True, check=True).stdout
    assert f'sha256 "{hashlib.sha256(b"release").hexdigest()}"' in formula
    assert 'url "https://github.com/KnuckleBob/nwp500-monitor/archive/refs/tags/v1.2.3.tar.gz"' in formula
    assert "@" not in formula
    other = subprocess.run([*make, "file:///x.tar.gz"], capture_output=True, text=True, check=True)
    assert 'url "file:///x.tar.gz"' in other.stdout
    for path in ("packaging/requirements.lock", "packaging/sh/env.sh", "packaging/sh/nwp500",
                 "packaging/sh/run.sh", "packaging/launchd", "packaging/config-macos.toml",
                 "src/nwp500_monitor", "THIRD-PARTY-NOTICES.md"):
        assert f'"{path}"' in formula and (ROOT / path).exists()
