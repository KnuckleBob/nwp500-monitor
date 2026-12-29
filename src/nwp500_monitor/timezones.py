"""Choosing the time zone during setup: a scrolling list, or a plain prompt.

A choice of "" means "the same as this computer".
"""

from __future__ import annotations

import sys
import zoneinfo
from datetime import UTC, datetime

# Other names (Etc/, US/, posix/ and so on) repeat these.
AREAS = ("Africa", "America", "Antarctica", "Arctic", "Asia", "Atlantic", "Australia", "Europe",
         "Indian", "Pacific")
SHOWN_MATCHES = 20


def valid(name: str) -> bool:
    if not name:
        return True
    try:
        zoneinfo.ZoneInfo(name)
    except Exception:  # ZoneInfo raises several kinds for a bad name
        return False
    return True


def parse(text: str) -> str:
    """The zone meant by --timezone, correctly capitalised. ValueError if unknown."""
    text = text.strip()
    if text.lower() in ("", "system"):
        return ""
    # ZoneInfo alone accepts the wrong capitals on a Mac, which a Linux server would not.
    name = next((z for z in zoneinfo.available_timezones() if z.lower() == text.lower()), None)
    if name is None or not valid(name):
        raise ValueError(f"Unknown time zone: {text!r}. Use a name such as America/Chicago.")
    return name


def names(current: str = "") -> list[str]:
    found = {z for z in zoneinfo.available_timezones() if z.split("/")[0] in AREAS and "/" in z}
    found.add("UTC")
    if current and valid(current):
        found.add(current)
    return sorted(found)


def _plain(text: str) -> str:
    return text.lower().replace(" ", "_")


def matching(zones: list[str], text: str) -> list[str]:
    wanted = _plain(text)
    return [z for z in zones if wanted in _plain(z)]


def offset(name: str, now: datetime) -> str:
    seconds = int(now.astimezone(zoneinfo.ZoneInfo(name)).utcoffset().total_seconds())
    hours, minutes = divmod(abs(seconds) // 60, 60)
    return f"UTC{'-' if seconds < 0 else '+'}{hours:02}:{minutes:02}"


class Picker:
    """What the list shows and which row is selected; no drawing here."""

    def __init__(self, zones: list[str], current: str) -> None:
        self.zones = zones
        self.text = ""
        self.matches = ["", *zones]
        self.index = self.matches.index(current) if current in self.matches else 0
        self.top = 0

    def selected(self) -> str | None:
        return self.matches[self.index] if self.matches else None

    def search(self, text: str) -> None:
        kept = self.selected()
        self.text = text
        self.matches = matching(self.zones, text) if text else ["", *self.zones]
        self.index = self.matches.index(kept) if kept in self.matches else 0

    def move(self, rows: int) -> None:
        self.index = max(0, min(self.index + rows, len(self.matches) - 1))

    def visible(self, height: int) -> list[str]:
        """The rows to draw, scrolled so that the selected one is among them."""
        self.top = max(min(self.top, self.index), self.index - height + 1)
        self.top = max(0, min(self.top, len(self.matches) - height))
        return self.matches[self.top:self.top + height]


def _screen(screen, zones: list[str], current: str, system: str) -> str | None:
    import curses

    def put(row: int, text: str, style: int = 0) -> None:
        height, width = screen.getmaxyx()
        if 0 <= row < height and width > 1:
            screen.addnstr(row, 0, text, width - 1, style)  # the last column can raise

    curses.set_escdelay(25)
    # wrapper() turns colour on, which would otherwise paint a light terminal black.
    for optional in (curses.use_default_colors, lambda: curses.curs_set(0)):
        try:
            optional()
        except curses.error:
            pass
    picker = Picker(zones, current)
    picker.top = picker.index - (screen.getmaxyx()[0] - 3) // 2  # start with it mid-list
    now = datetime.now(UTC)
    offsets = {z: offset(z, now) for z in zones}
    longest = max(map(len, zones))
    errors = 0
    while errors < 100:  # a terminal that went away fails for ever
        height, width = screen.getmaxyx()
        rows = max(1, height - 3)
        column = max(1, min(longest, width - 12))
        screen.erase()
        put(0, "Choose your time zone", curses.A_BOLD)
        put(1, f"Search: {picker.text}")
        for line, name in enumerate(picker.visible(rows)):
            if name:
                label = f"{name[:column]:<{column}}  {offsets[name]}"
            else:
                label = f"Same as this computer ({system})"
            put(2 + line, label, curses.A_REVERSE if picker.top + line == picker.index else 0)
        if not picker.matches:
            put(2, "No match")
        if height > 2:
            put(height - 1, "Enter: choose  Esc: keep  Type: search")
        screen.refresh()

        try:
            key = screen.get_wch()
        except curses.error:
            errors += 1
            continue
        errors = 0
        if key in ("\n", "\r", curses.KEY_ENTER):
            if picker.selected() is not None:
                return picker.selected()
        elif key == "\x1b":
            return None
        elif key in ("\x7f", "\b", curses.KEY_BACKSPACE):
            picker.search(picker.text[:-1])
        elif key == curses.KEY_UP:
            picker.move(-1)
        elif key == curses.KEY_DOWN:
            picker.move(1)
        elif key == curses.KEY_PPAGE:
            picker.move(-rows)
        elif key == curses.KEY_NPAGE:
            picker.move(rows)
        elif key == curses.KEY_HOME:
            picker.move(-len(picker.matches))
        elif key == curses.KEY_END:
            picker.move(len(picker.matches))
        elif key == curses.KEY_RESIZE:
            curses.update_lines_cols()
        elif isinstance(key, str) and key.isprintable():
            picker.search(picker.text + key)
    return None


def ask(zones: list[str], current: str, system: str) -> str | None:
    """The plain prompt, for a terminal that cannot show the list."""
    print("Type a time zone name, or part of one. Press Enter to keep the current one,")
    print("or type system for the same zone as this computer.")
    while True:
        text = input(f"Time zone [{current or system}]: ").strip()
        if not text:
            return None
        if text.lower() == "system":
            return ""
        found = matching(zones, text)
        exact = [z for z in found if _plain(z) == _plain(text)]
        if exact or len(found) == 1:
            return (exact or found)[0]
        for name in found[:SHOWN_MATCHES]:
            print(f"  {name}")
        if len(found) > SHOWN_MATCHES:
            print(f"  ... and {len(found) - SHOWN_MATCHES} more; type more of the name.")
        elif not found:
            print("No match.")


def pick(current: str, system: str) -> str | None:
    """Ask for a zone. None means keep the current setting."""
    zones = names(current)
    try:
        import curses
    except ImportError:
        return ask(zones, current, system)
    try:
        # Unlike initscr, this raises for an unknown terminal instead of exiting.
        curses.setupterm(fd=sys.stdout.fileno())
        if curses.tigetstr("cup"):  # a "dumb" terminal cannot place the cursor
            return curses.wrapper(_screen, zones, current, system)
    except curses.error:
        pass
    return ask(zones, current, system)
