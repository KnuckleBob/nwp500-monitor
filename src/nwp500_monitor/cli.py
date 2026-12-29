"""The nwp500 command."""

import argparse
import importlib
import logging
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

from . import __version__, config, db

STALE_AFTER = 15 * 60


class _OwnRecordsOnly(logging.Filter):
    """Libraries log emails, tokens and MAC addresses, so only our records pass."""

    def filter(self, record: logging.LogRecord) -> bool:
        return record.name.split(".")[0] == __package__


def setup_logging() -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
    handler.addFilter(_OwnRecordsOnly())
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    for name in ("nwp500", "aiohttp", "awscrt"):
        library = logging.getLogger(name)
        library.setLevel(logging.CRITICAL + 1)
        library.propagate = False


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="nwp500", description="Water heater monitor.")
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command", required=True, metavar="COMMAND")

    def add(name, text):
        return commands.add_parser(name, help=text, description=text)

    for name, text in (("setup", "Install the services and save the Navien login."),
                       ("login", "Change the saved Navien login.")):
        p = add(name, text)
        p.add_argument("--yes", action="store_true", help="accept the default answers")
        p.add_argument("--login-file", metavar="FILE", help="read email and password from a TOML file")
        if name == "setup":
            p.add_argument("--timezone", metavar="NAME",
                           help='such as America/Chicago; "system" for the same as this computer')
    p = add("uninstall", "Remove the services.")
    p.add_argument("--purge", action="store_true", help="also delete the data and login")
    p.add_argument("--yes", action="store_true", help="accept the default answers")
    add("collect", "Run the collector (used by the service).")
    add("serve", "Run the web service (used by the service).")
    add("prune", "Delete readings older than retention_days.").add_argument("--dry-run", action="store_true")
    p = add("import", "Add CSV logs (plain or .gz) to the database.")
    p.add_argument("files", nargs="+", metavar="FILE")
    p.add_argument("--device", help="heater the rows belong to, when there are several")
    add("backup", "Copy the database, safely while it is in use.").add_argument("file", metavar="FILE")
    add("status", "Show what is stored. Fails if the last reading is old.")
    return parser


def _lazy(module: str, function: str):
    name = f"{__package__}.{module}"
    try:
        return getattr(importlib.import_module(name), function)
    except ModuleNotFoundError as e:
        if e.name != name:
            raise
        raise config.ConfigError(f"This installation is incomplete: the {module} module is missing.") from None


def _open(cfg: config.Config) -> db.Connection:
    conn = db.connect(cfg.db_path)
    db.migrate(conn)
    return conn


def _existing(cfg: config.Config) -> db.Connection:
    if not cfg.db_path.exists():
        raise config.ConfigError(f"No database yet at {cfg.db_path}.")
    return db.connect(cfg.db_path, readonly=True)


def _prune(cfg, args) -> int:
    from .prune import prune

    conn = _open(cfg)
    try:
        result = prune(conn, cfg.retention_days, cfg.tz, dry_run=args.dry_run)
    finally:
        conn.close()
    if result.first_day_kept is None:
        print("retention_days is 0: everything is kept.")
    else:
        verb = "would be deleted" if args.dry_run else "deleted"
        print(f"{result.rows:,} readings {verb}; keeping {result.first_day_kept} onwards.")
    return 0


def _import(cfg, args) -> int:
    from .importer import import_files

    for path in args.files:
        if not os.path.isfile(path):
            raise config.ConfigError(f"{path} was not found.")
    conn = _open(cfg)
    try:
        r = import_files(conn, args.files, cfg.tz, cfg.retention_days, args.device)
    finally:
        conn.close()
    print(f"{r.added:,} readings added, {r.present:,} already there, {r.bad:,} unreadable lines skipped.")
    if r.too_old:
        print(f"Warning: {r.too_old:,} of the added readings are older than retention_days "
              f"({cfg.retention_days}), so the next pruning will delete them.")
    return 0 if r.added or r.present else 1


def _backup(cfg, args) -> int:
    target = Path(args.file).absolute()
    if target.resolve() == cfg.db_path.resolve():
        raise config.ConfigError("The backup cannot replace the database itself.")
    source = _existing(cfg)
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=".backup-")  # 0600
    os.close(fd)
    try:
        copy = sqlite3.connect(tmp)
        try:
            source.backup(copy)
        finally:
            copy.close()
        os.replace(tmp, target)
    finally:
        source.close()
        Path(tmp).unlink(missing_ok=True)
    print(f"Saved {target}")
    return 0


def _status(cfg, args) -> int:
    conn = _existing(cfg)
    try:
        rows, first, last = conn.execute("SELECT count(*), min(ts), max(ts) FROM readings").fetchone()
    finally:
        conn.close()
    size = sum(p.stat().st_size for s in ("", "-wal", "-shm")
               if (p := Path(f"{cfg.db_path}{s}")).exists())
    keep = f"{cfg.retention_days} days" if cfg.retention_days else "everything"
    print(f"Database:  {cfg.db_path} ({size / 1e6:.1f} MB)\nKeeping:   {keep}\nReadings:  {rows:,}")
    if not rows:
        print("No readings yet.")
        return 1
    age = time.time() - last / 1000
    for label, ts in (("First:", first), ("Last:", last)):
        print(f"{label:<11}{db.from_ms(ts, cfg.tz):%Y-%m-%d %H:%M:%S %Z}")
    print(f"Age:       {max(0, age) / 60:.1f} minutes")
    if age > STALE_AFTER:
        print("The last reading is more than 15 minutes old. Check the collector.")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    setup_logging()
    try:
        if args.command in ("setup", "login", "uninstall"):
            return _lazy("setup", f"run_{args.command}")(args) or 0
        cfg = config.load()
        if args.command == "serve":
            return _lazy("web", "run")(cfg) or 0
        if args.command == "collect":
            return _lazy("collector", "run")(cfg)
        handler = {"prune": _prune, "import": _import, "backup": _backup, "status": _status}[args.command]
        return handler(cfg, args)
    except config.ConfigError as e:
        print(f"nwp500: {e}", file=sys.stderr)
        return 78
    except KeyboardInterrupt:
        return 130
    except sqlite3.Error as e:
        print(f"nwp500: database problem: {e}", file=sys.stderr)
        return 1
    except OSError as e:
        print(f"nwp500: {e}", file=sys.stderr)
        return 1
    except Exception as e:  # the message could hold private details
        print(f"nwp500: unexpected error: {type(e).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
