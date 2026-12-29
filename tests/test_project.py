"""Files of the project that have to agree with each other."""

import re
import tomllib
from pathlib import Path

import nwp500_monitor

ROOT = Path(__file__).parents[1]


def test_the_two_versions_agree():
    project = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
    assert project["version"] == nwp500_monitor.__version__


def test_notices_list_exactly_the_locked_libraries():
    locked = dict(re.findall(r"^([a-z0-9._-]+)==(\S+)", (ROOT / "packaging/requirements.lock").read_text(), re.M))
    notices = (ROOT / "THIRD-PARTY-NOTICES.md").read_text()
    listed = dict(re.findall(r"^\| ([a-z0-9._-]+) \| (\d\S*) \|", notices, re.M))
    # nwp500-python has its own section, with its license in full.
    assert listed == {name: version for name, version in locked.items() if name != "nwp500-python"}
    assert f"Version {locked['nwp500-python']}. " in notices
    assert "## nwp500-python" in notices and "Copyright (c) 2025 Emmanuel Levijarvi" in notices
