"""The ``setup``, ``login`` and ``uninstall`` commands.

``setup`` asks for the Navien login, tests it, stores it, starts the services
and checks that the page is reachable. It is safe to run again. The private
Python environment it runs in is built beforehand by the ``nwp500`` launcher.

The password is only ever typed or read from a file: it is never taken from the
command line or the environment, and never printed or logged.
"""

from __future__ import annotations

import asyncio
import getpass
import json
import logging
import os
import plistlib
import pwd
import re
import shutil
import socket
import stat
import subprocess
import sys
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MACOS = sys.platform == "darwin"
SERVICES = ("nwp500-collector.service", "nwp500-web.service")
TIMER = "nwp500-prune.timer"
AGENTS = ("collector", "web", "prune")
APACHE_CONF = Path("/etc/httpd/conf.d/nwp500.conf")
SHARE_DOCS = Path("/usr/share/doc/nwp500-monitor")
# Any one of these lets Apache connect to the web service's port.
SELINUX_BOOLEANS = (
    "httpd_can_network_relay",
    "httpd_graceful_shutdown",
    "httpd_can_network_connect",
)
SELINUX_COMMAND = "sudo setsebool -P httpd_can_network_relay"


class SetupError(Exception):
    """A problem to report to the user, without a traceback."""


def say(text: str = "") -> None:
    print(text, flush=True)


def dry_run() -> bool:
    return os.environ.get("NWP500_DRY_RUN") == "1"


def run(*command: str, check: bool = False) -> subprocess.CompletedProcess[str]:
    """Run a service manager command (only print it in a dry run)."""
    if dry_run() and command[0] in ("launchctl", "systemctl"):
        say("would run: " + " ".join(command))
        return subprocess.CompletedProcess(command, 0, "", "")
    try:
        result = subprocess.run(command, capture_output=True, text=True, check=False)
    except FileNotFoundError:
        result = subprocess.CompletedProcess(command, 127, "", f"{command[0]} not found")
    if check and result.returncode != 0:
        raise SetupError(f"'{' '.join(command)}' failed:\n{result.stderr.strip()}")
    return result


def confirm(question: str, args: object, default: bool = True) -> bool:
    if getattr(args, "yes", False) or not sys.stdin.isatty():
        return default
    answer = input(f"{question} [{'Y/n' if default else 'y/N'}] ").strip().lower()
    return default if not answer else answer.startswith("y")


def mac_base() -> Path:
    return Path.home() / "Library/Application Support/nwp500"


def mac_app() -> Path:
    """The program folder; the launcher says where it is."""
    override = os.environ.get("NWP500_APP")
    return Path(override) if override else mac_base() / "app"


def from_homebrew() -> bool:
    return mac_app() != mac_base() / "app"


def config_dir() -> Path:
    override = os.environ.get("NWP500_CONFIG_DIR")
    if override:
        return Path(override)
    return mac_base() if MACOS else Path("/etc/nwp500")


def state_dir() -> Path:
    override = os.environ.get("NWP500_STATE_DIR")
    if override:
        return Path(override)
    return mac_base() if MACOS else Path("/var/lib/nwp500")


def require_rights() -> None:
    if MACOS:
        if os.geteuid() == 0:
            raise SetupError("Run this as yourself, without sudo.")
    elif os.geteuid() != 0:
        raise SetupError("This needs administrator rights: use sudo.")


# --- settings and login ------------------------------------------------------


def load_config() -> object:
    from nwp500_monitor import config

    try:
        return config.load()
    except config.ConfigError as error:
        raise SetupError(str(error)) from None


def set_config_value(name: str, value: str) -> None:
    """Change one line of config.toml, keeping everything else as it is."""
    path = config_dir() / "config.toml"
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    # A JSON string is also a valid TOML basic string.
    line = f"{name} = {json.dumps(value)}"
    pattern = re.compile(rf"^[ \t]*#?[ \t]*{re.escape(name)}[ \t]*=.*$", re.MULTILINE)
    live = re.compile(rf"^[ \t]*{re.escape(name)}[ \t]*=.*$", re.MULTILINE)
    match = live.search(text) or pattern.search(text)
    if match:
        text = text[: match.start()] + line + text[match.end() :]
    else:
        # A new key must go before the first table header.
        table = re.search(r"^\[", text, re.MULTILINE)
        cut = table.start() if table else len(text)
        head = text[:cut]
        if head and not head.endswith("\n"):
            head += "\n"
        text = head + line + "\n" + text[cut:]
    tomllib.loads(text)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    if not MACOS:
        path.chmod(0o644)  # the services read it, whatever root's umask is


def read_login_file(path: str) -> tuple[str, str]:
    file = Path(path)
    try:
        data = tomllib.loads(file.read_text(encoding="utf-8"))
    except OSError as error:
        raise SetupError(f"Cannot read {file}: {error.strerror}") from None
    except (tomllib.TOMLDecodeError, UnicodeDecodeError):
        # The parser's message can quote the file, password included.
        raise SetupError(f"{file} is not valid TOML.") from None
    email, password = data.get("email"), data.get("password")
    if not (isinstance(email, str) and email and isinstance(password, str) and password):
        raise SetupError(f'{file} must contain email = "..." and password = "..."')
    if file.stat().st_mode & 0o077:
        say(f"Note: other users can read {file}. Delete it now that it has been read.")
    return email, password


def stored_login() -> tuple[str, str] | None:
    from nwp500_monitor import config

    try:
        found = config.load_credentials()
    except config.ConfigError:  # none saved yet, or unreadable: ask
        return None
    return (found.email, found.password)


def ask_login() -> tuple[str, str]:
    if not sys.stdin.isatty():
        raise SetupError("No terminal to ask on. Use --login-file FILE.")
    email = input("Navien account email: ").strip()
    password = getpass.getpass("Navien password (not shown): ")
    if not email or not password:
        raise SetupError("Both the email and the password are needed.")
    return email, password


# --- time zone ---------------------------------------------------------------


def configured_timezone() -> str:
    """The setting as written ("" if unset); load_config gives the zone in effect."""
    try:
        data = tomllib.loads((config_dir() / "config.toml").read_text(encoding="utf-8"))
    except (OSError, ValueError):  # load_config reports what is wrong
        return ""
    return str(data.get("timezone", "")).strip()


def can_ask(args: object) -> bool:
    return not getattr(args, "yes", False) and sys.stdin.isatty() and sys.stdout.isatty()


def set_up_timezone(args: object, wanted: str | None) -> None:
    """Take --timezone, or else ask; then say which zone is in use."""
    from nwp500_monitor import config, timezones

    current, system = configured_timezone(), config.system_timezone(use_tz=False)
    choice = wanted
    if choice is None and can_ask(args):
        choice = timezones.pick(current, system)
    if choice is None:
        choice = current
    elif choice != current:
        set_config_value("timezone", choice)
    if not timezones.valid(choice):
        return  # left as it was; load_config says what is wrong
    say(f"Time zone: {choice}" if choice else f"Time zone: {system} (same as this computer)")


# --- talking to Navien -------------------------------------------------------


def heater_label(device: object) -> str:
    """A name for a heater that does not include its MAC address."""
    label = device.device_info.device_name or "water heater"
    city = getattr(getattr(device, "location", None), "city", None)
    return f"{label} ({city})" if city else label


def _plain(mac: str) -> str:
    return "".join(c for c in mac.lower() if c.isalnum())


def choose_device(devices: list, args: object) -> tuple[object, bool]:
    """The heater to use, and whether to write that choice to config.toml.

    'device' is matched as the collector does: a name, or a MAC address in any
    format. A setting the owner made is never replaced without asking.
    """
    configured = load_config().device
    for device in devices:
        info = device.device_info
        if configured and (
            _plain(configured) == _plain(info.mac_address) or configured == info.device_name
        ):
            return device, False
    ask = sys.stdin.isatty() and not getattr(args, "yes", False)
    if configured:
        say(f"No heater on this account matches 'device = \"{configured}\"' in config.toml.")
        if not ask:
            say("It was left as it is; the collector will not start until it matches.")
            return devices[0], False
    elif len(devices) == 1:
        return devices[0], False
    say("Heaters on this account:")
    for number, device in enumerate(devices, 1):
        say(f"  {number}. {heater_label(device)}")
    if not ask:
        say("Recording the first one. Set 'device' in config.toml to change it.")
        return devices[0], True
    while True:
        answer = input(f"Which one to record? [1-{len(devices)}] ").strip() or "1"
        if answer.isdigit() and 1 <= int(answer) <= len(devices):
            return devices[int(answer) - 1], True


async def read_status(auth: object, device: object) -> object:
    from nwp500 import NavienMqttClient

    loop = asyncio.get_running_loop()
    received: asyncio.Future = loop.create_future()

    def on_status(status: object) -> None:
        def deliver() -> None:
            if not received.done():
                received.set_result(status)

        loop.call_soon_threadsafe(deliver)

    mqtt = NavienMqttClient(auth_client=auth, unit_system="us_customary")
    await mqtt.connect()
    try:
        await mqtt.subscribe_device_status(device, on_status)
        await mqtt.request_device_status(device)
        return await asyncio.wait_for(received, 30)
    finally:
        await mqtt.disconnect()


async def probe(email: str, password: str, args: object) -> None:
    """Sign in, pick a heater and read one status from it."""
    from nwp500 import NavienAPIClient, NavienAuthClient

    async with NavienAuthClient(email, password, unit_system="us_customary") as auth:
        devices = await NavienAPIClient(auth_client=auth).list_devices()
        if not devices:
            say("Signed in, but this account has no water heater.")
            return
        device, save = choose_device(devices, args)
        say(f"Signed in. Heater: {heater_label(device)}")
        if save:
            set_config_value("device", device.device_info.mac_address)
        try:
            status = await read_status(auth, device)
        except Exception as error:  # the heater may be offline; not fatal
            say(f"The heater did not send a status ({type(error).__name__}). Is it online?")
            return
        temperature = getattr(status, "dhw_temperature", None)
        if temperature is None:
            say("The heater answered.")
        else:
            say(f"The heater answered: hot water at {temperature:.0f} °F.")


def test_and_save(args: object, email: str, password: str) -> bool:
    """Test the login and store it. False if Navien rejected it."""
    from nwp500 import AuthenticationError, InvalidCredentialsError
    from nwp500_monitor import config

    logging.disable(logging.CRITICAL)  # nothing from the library may reach the screen
    try:
        say("Testing the login with Navien...")
        try:
            asyncio.run(asyncio.wait_for(probe(email, password, args), 120))
        except InvalidCredentialsError:
            say("Navien rejected that email and password. Nothing was saved.")
            return False
        except SetupError:
            raise
        except Exception as error:
            # Some refusals are not reported as InvalidCredentialsError.
            if (
                isinstance(error, AuthenticationError)
                and not getattr(error, "retriable", False)
                and getattr(error, "status_code", None) in (400, 401, 403)
            ):
                say("Navien refused that login. Nothing was saved.")
                return False
            say(f"Could not reach Navien ({type(error).__name__}).")
            if not confirm("Save the login anyway and keep trying in the background?", args):
                raise SetupError("Nothing was saved.") from None
    finally:
        logging.disable(logging.NOTSET)
    config.write_credentials(email, password)
    say("Login saved, readable only by its owner.")
    return True


def set_up_login(args: object, reuse: bool) -> None:
    login_file = getattr(args, "login_file", None)
    if login_file:
        if not test_and_save(args, *read_login_file(login_file)):
            raise SetupError("Check the file and run this again.")
        return
    stored = stored_login() if reuse else None
    if stored and confirm(f"Keep the saved login for {stored[0]}?", args):
        if test_and_save(args, *stored):
            return
    # A few tries only: repeated failures can lock a Navien account.
    for _ in range(2):
        if test_and_save(args, *ask_login()):
            return
    raise SetupError("Stopping, so the account is not locked. Check the password and run again.")


# --- Linux -------------------------------------------------------------------


def have_systemd() -> bool:
    return dry_run() or Path("/run/systemd/system").is_dir()


def fix_state_ownership() -> None:
    """Make the state folder's contents belong to the service user.

    That user can write there, so no link in it is ever followed: the walk and
    every change are relative to open folders, and hard links are left alone.
    """
    directory = state_dir()
    if directory.is_symlink():
        raise SetupError(f"{directory} is a symbolic link; replace it with a real folder.")
    try:
        account = pwd.getpwnam("nwp500")
    except KeyError:
        return
    owner = account.pw_uid, account.pw_gid
    directory.mkdir(mode=0o750, parents=True, exist_ok=True)
    top = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fchown(top, *owner)
        for _, folders, files, here in os.fwalk(".", dir_fd=top, follow_symlinks=False):
            for name in (*folders, *files):
                try:
                    info = os.stat(name, dir_fd=here, follow_symlinks=False)
                    if info.st_nlink > 1 and not stat.S_ISDIR(info.st_mode):
                        continue
                    os.chown(name, *owner, dir_fd=here, follow_symlinks=False)
                except FileNotFoundError:  # SQLite removes its side files
                    pass
    finally:
        os.close(top)


def start_linux_services() -> None:
    if not have_systemd():
        raise SetupError("systemd is not running, so the services cannot be started.")
    fix_state_ownership()
    run("systemctl", "daemon-reload", check=True)
    run("systemctl", "enable", *SERVICES, TIMER, check=True)
    run("systemctl", "reset-failed", *SERVICES)
    run("systemctl", "restart", *SERVICES, TIMER, check=True)
    time.sleep(0 if dry_run() else 5)
    for name in (*SERVICES, TIMER):
        state = run("systemctl", "is-active", name).stdout.strip()
        say(f"  {name}: {state or 'unknown'}")
        if state not in ("active", "") and name != TIMER:
            say(f"    see: journalctl -u {name} -n 50")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: object) -> None:
        return None


def healthz(url: str, attempts: int = 10) -> str | None:
    """None if the service answers at url, otherwise what went wrong.

    A redirect to HTTPS is returned as "redirect:<address>" and not followed:
    the certificate is for the server's name, not for 127.0.0.1.
    """
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
    problem = "no answer"
    for attempt in range(attempts):
        try:
            with opener.open(url, timeout=10) as reply:
                if reply.status == 200 and reply.read(16).strip() == b"ok":
                    return None
                problem = "another site answered instead"
        except urllib.error.HTTPError as error:
            location = error.headers.get("Location", "")
            if 300 <= error.code < 400 and location.startswith("https://"):
                return f"redirect:{location}"
            problem = f"HTTP {error.code}"
            if error.code in (401, 403):
                return problem
        except OSError as error:
            problem = str(getattr(error, "reason", error))
        if attempt + 1 < attempts:
            time.sleep(1)
    return problem


def https_address(location: str) -> str:
    """Where to open the page, given where plain HTTP sends visitors."""
    where = urllib.parse.urlsplit(location)
    name, port = where.hostname, where.port
    if name in (None, "localhost", "127.0.0.1", "::1"):
        name = socket.getfqdn()
    elif ":" in name:
        name = f"[{name}]"
    if port not in (None, 443):
        name = f"{name}:{port}"
    return f"https://{name}/nwp500/"


def selinux_blocks_apache() -> bool:
    """SELinux is on and no setting lets Apache reach the web service."""
    if run("getenforce").stdout.strip() not in ("Enforcing", "Permissive"):
        return False
    return not any(selinux_on(name) for name in SELINUX_BOOLEANS)


def selinux_on(name: str) -> bool:
    return run("getsebool", name).stdout.strip().endswith("--> on")


def allow_apache_in_selinux(args: object) -> None:
    if not selinux_blocks_apache():
        return
    say("\nSELinux does not let Apache connect to the water heater's web service yet.")
    say("The setting httpd_can_network_relay lets Apache connect to web-type ports, on this")
    say("computer and others. It stays on until you turn it off.")
    if not (getattr(args, "yes", False) or sys.stdin.isatty()):
        agreed = False  # nobody to ask, and --yes was not given
    else:
        agreed = confirm("Turn on httpd_can_network_relay?", args)
    if not agreed:
        say("Left off, so the page will answer 503. To turn it on:")
        say(f"  {SELINUX_COMMAND} on")
        return
    result = run("setsebool", "-P", "httpd_can_network_relay", "on")
    if result.returncode != 0:
        say(f"Could not change it: {result.stderr.strip()}")
        say(f"  {SELINUX_COMMAND} on")
        return
    say("Changed: the SELinux setting httpd_can_network_relay is now on.")


def explain_apache_failure(problem: str, port: int) -> None:
    say(f"\nThe page is not reachable through Apache ({problem}). Likely reasons:")
    direct = healthz(f"http://127.0.0.1:{port}/healthz", attempts=1)
    if direct == "HTTP 503":
        say("  - The database is not ready: journalctl -u nwp500-collector -n 50")
        return
    if direct is not None:
        say("  - The web service is not answering: journalctl -u nwp500-web -n 50")
        return
    say(f"  - The web service itself answers on port {port}, so Apache is the problem.")
    say("  - An existing site may forward everything elsewhere and take the request")
    say("    first. If so, add these lines inside that <VirtualHost>, after its own rules:")
    say('      <Location "/nwp500/">')
    say(f'          ProxyPass "http://127.0.0.1:{port}/"')
    say(f'          ProxyPassReverse "http://127.0.0.1:{port}/"')
    say("          ProxyPreserveHost Off")
    say("          RequestHeader unset Authorization")
    say("          <RequireAny>")
    say("              Require local")
    say("              Require ip 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7 fe80::/10")
    say("          </RequireAny>")
    say("      </Location>")
    say("    If that site has a catch-all 'RewriteRule ... [P]', also add this above it:")
    say('      RewriteRule "^/nwp500(/|$)" "-" [L]')
    if selinux_blocks_apache():
        say("  - SELinux does not let Apache connect to the service. To allow it, run:")
        say(f"      {SELINUX_COMMAND} on")
    say("  - Details: /var/log/httpd/error_log")


def set_up_apache(args: object, port: int) -> None:
    if shutil.which("httpd") is None:
        say("Apache (httpd) is not installed: dnf install httpd")
        return
    if port != 8009:
        say(f"Note: the port is {port}, but {APACHE_CONF} points at 8009. Edit that file.")
    test = run("httpd", "-t")
    if test.returncode != 0:
        say("Apache's configuration has an error, so it was not reloaded:")
        say(test.stderr.strip())
        return
    allow_apache_in_selinux(args)
    if run("systemctl", "is-active", "--quiet", "httpd.service").returncode == 0:
        run("systemctl", "reload", "httpd.service", check=True)
        say("Apache reloaded.")
    else:
        say("Apache is not running. Setup can start it now and at every boot.")
        say("It serves all of its configured sites, not only this page.")
        if not confirm("Start and enable httpd?", args):
            say("Left stopped. Later: sudo systemctl enable --now httpd")
            return
        run("systemctl", "enable", "--now", "httpd.service", check=True)
    if dry_run():
        return
    problem = healthz("http://127.0.0.1/nwp500/healthz")
    if problem and problem.startswith("redirect:"):
        address = https_address(problem.removeprefix("redirect:"))
        say(f"This server redirects to HTTPS, open {address}")
        say("(Setup did not check the page over HTTPS.)")
    elif problem in ("HTTP 401", "HTTP 403"):
        say(f"Apache is in front of the page and its access rules answered ({problem}).")
        say("Open http://<this server>/nwp500/ to check the page itself.")
    elif problem:
        explain_apache_failure(problem, port)
        return
    else:
        say("The page works through Apache: http://<this server>/nwp500/")
    say("The firewall was not changed. To let other computers in:")
    say("  sudo firewall-cmd --permanent --add-service=http && sudo firewall-cmd --reload")
    say(f"Who may open it: {SHARE_DOCS}/access-control.md")


# --- macOS -------------------------------------------------------------------


def create_mac_config() -> None:
    """The first settings file; install.sh writes its own, Homebrew cannot."""
    source, target = mac_app() / "config-macos.toml", config_dir() / "config.toml"
    if target.exists() or not source.is_file():
        return
    with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as file:
        file.write(source.read_bytes())


def remove_script_install() -> bool:
    """Remove install.sh's program folder and command link. True if any was there."""
    app = mac_base() / "app"
    link = Path.home() / ".local/bin/nwp500"
    found = app.is_dir()
    if link.is_symlink() and Path(os.readlink(link)).parent == app:
        link.unlink()
        found = True
    remove(app)
    return found


def agent_dir() -> Path:
    return Path.home() / "Library/LaunchAgents"


def domain() -> str:
    return f"gui/{os.getuid()}"


def start_mac_agents() -> None:
    templates = mac_app() / "launchd"
    agent_dir().mkdir(parents=True, exist_ok=True)
    (Path.home() / "Library/Logs/nwp500").mkdir(mode=0o700, parents=True, exist_ok=True)
    for name in AGENTS:
        label = f"com.nwp500.{name}"
        template = plistlib.loads((templates / f"{label}.plist").read_bytes())

        def fill(value: object) -> object:
            if isinstance(value, str):
                return value.replace("@APP@", str(mac_app())).replace("@HOME@", str(Path.home()))
            if isinstance(value, list):
                return [fill(item) for item in value]
            return value

        target = agent_dir() / f"{label}.plist"
        target.write_bytes(plistlib.dumps({key: fill(v) for key, v in template.items()}))
        if shutil.which("plutil"):
            run("plutil", "-lint", str(target), check=True)
        run("launchctl", "bootout", f"{domain()}/{label}")  # fails if not loaded
        for _ in range(5):
            result = run("launchctl", "bootstrap", domain(), str(target))
            if result.returncode == 0:
                break
            time.sleep(1)  # bootout takes a moment to finish
        else:
            raise SetupError(f"launchctl could not load {target}: {result.stderr.strip()}")
    say("Background jobs installed; they start when you log in.")


def check_mac_page(port: int) -> None:
    if dry_run():
        return
    problem = healthz(f"http://127.0.0.1:{port}/healthz", attempts=30)
    if problem:
        say(f"The page does not answer yet ({problem}). See ~/Library/Logs/nwp500/web.log")
    else:
        say(f"Open the page at http://localhost:{port}/")
        say("The Mac records only while it is awake and you are logged in.")


# --- commands ----------------------------------------------------------------


def run_setup(args: object) -> int:
    from nwp500_monitor import timezones

    try:
        require_rights()
        wanted = getattr(args, "timezone", None)
        if wanted is not None:
            try:
                wanted = timezones.parse(wanted)
            except ValueError as error:
                raise SetupError(str(error)) from None
        config_dir().mkdir(mode=0o755 if not MACOS else 0o700, parents=True, exist_ok=True)
        if MACOS:
            create_mac_config()
        # The login test loads the settings, so a bad zone has to be replaced first.
        repair = not timezones.valid(configured_timezone()) and (wanted is not None or can_ask(args))
        if repair:
            set_up_timezone(args, wanted)
        set_up_login(args, reuse=True)
        if not repair:
            set_up_timezone(args, wanted)
        port = load_config().port
        if MACOS:
            start_mac_agents()
            check_mac_page(port)
            if from_homebrew() and remove_script_install():
                say("Removed the program install.sh had installed; login, settings and readings stay.")
        else:
            start_linux_services()
            set_up_apache(args, port)
    except SetupError as error:
        say(f"Setup stopped: {error}")
        return 1
    except (KeyboardInterrupt, EOFError):
        say("\nSetup cancelled.")
        return 130
    return 0


def run_login(args: object) -> int:
    try:
        require_rights()
        set_up_login(args, reuse=False)
        if MACOS:
            run("launchctl", "kickstart", "-k", f"{domain()}/com.nwp500.collector")
        elif have_systemd():
            fix_state_ownership()
            run("systemctl", "reset-failed", SERVICES[0])
            if run("systemctl", "is-enabled", "--quiet", SERVICES[0]).returncode == 0:
                run("systemctl", "restart", SERVICES[0], check=True)
                say("Collector restarted.")
            else:
                say("Now run 'sudo nwp500 setup' to start the services.")
    except SetupError as error:
        say(f"Login not changed: {error}")
        return 1
    except (KeyboardInterrupt, EOFError):
        say("\nCancelled.")
        return 130
    return 0


def confirm_purge(paths: list[Path]) -> bool:
    say("--purge permanently deletes the settings, the Navien login and ALL readings:")
    for path in paths:
        say(f"  {path}")
    say("This cannot be undone.")
    try:
        return input("Type PURGE to confirm: ").strip() == "PURGE"
    except EOFError:
        return False


def remove(path: Path) -> None:
    if path.is_symlink() or path.is_file():
        path.unlink(missing_ok=True)
    elif path.is_dir():
        shutil.rmtree(path, ignore_errors=True)


def uninstall_mac(purge: bool) -> None:
    for name in AGENTS:
        label = f"com.nwp500.{name}"
        run("launchctl", "bootout", f"{domain()}/{label}")
        remove(agent_dir() / f"{label}.plist")
    base = mac_base()
    remove_script_install()
    say("Removed." if purge else f"Removed. Settings, login and data are still in {base}")
    if purge:
        remove(Path.home() / "Library/Logs/nwp500")
        remove(base)
    else:
        remove(base / "env")  # last: this program runs from it
    if from_homebrew():
        say("Now remove the program: brew uninstall nwp500-monitor")


def note_selinux_setting() -> None:
    if selinux_on("httpd_can_network_relay"):
        say("The SELinux setting httpd_can_network_relay was left on; other sites may use it.")
        say(f"If nothing else needs it: {SELINUX_COMMAND} off")


def uninstall_linux(purge: bool) -> None:
    script_install = Path("/usr/lib/nwp500/.installed-by-script").exists()
    if have_systemd():
        run("systemctl", "disable", "--now", *SERVICES, TIMER)
        run("systemctl", "stop", "nwp500-prune.service")
    if purge:
        remove(config_dir())
        remove(state_dir())
    if not script_install:
        say("Services stopped. Now remove the program: sudo dnf remove nwp500-monitor")
        if purge:
            say("Settings, login and data deleted.")
        note_selinux_setting()
        return
    for unit in (*SERVICES, "nwp500-env.service", "nwp500-prune.service", TIMER):
        remove(Path("/etc/systemd/system") / unit)
    remove(APACHE_CONF)
    remove(Path("/usr/lib/sysusers.d/nwp500.conf"))
    if have_systemd():
        run("systemctl", "daemon-reload")
        if (
            run("systemctl", "is-active", "--quiet", "httpd.service").returncode == 0
            and run("httpd", "-t").returncode == 0
        ):
            run("systemctl", "reload", "httpd.service")
    if purge:
        run("userdel", "nwp500")
    say("Removed." if purge else "Removed. Settings, login and data were kept.")
    note_selinux_setting()
    remove(Path("/usr/bin/nwp500"))
    remove(SHARE_DOCS)
    remove(Path("/usr/lib/nwp500"))
    remove(Path("/opt/nwp500"))  # last: this program runs from it


def run_uninstall(args: object) -> int:
    try:
        require_rights()
        purge = bool(getattr(args, "purge", False))
        if purge and not confirm_purge(
            [mac_base()] if MACOS else [config_dir(), state_dir()]
        ):
            say("Nothing was removed.")
            return 1
        if MACOS:
            uninstall_mac(purge)
        else:
            uninstall_linux(purge)
    except SetupError as error:
        say(f"Uninstall stopped: {error}")
        return 1
    except KeyboardInterrupt:
        say("\nCancelled.")
        return 130
    return 0
