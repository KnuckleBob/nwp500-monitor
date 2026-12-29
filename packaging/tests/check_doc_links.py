"""TEST ONLY: report broken relative links and anchors in a folder of Markdown.

Usage: check_doc_links.py FOLDER
"""

import re
import sys
from pathlib import Path


def anchors(path: Path) -> set[str]:
    found: set[str] = set()
    fenced = False
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("```"):
            fenced = not fenced
        elif not fenced and (heading := re.match(r"#{1,6}\s+(.*)", line)):
            slug = re.sub(r"[^\w\- ]", "", heading[1].strip().lower()).replace(" ", "-")
            found.add(slug)
    return found


def main(folder: str) -> int:
    files = sorted(Path(folder).rglob("*.md"))
    checked, broken = 0, []
    for file in files:
        for link in re.findall(r"\]\(([^)\s]+)\)", file.read_text(encoding="utf-8")):
            if re.match(r"[a-z]+:", link):
                continue
            checked += 1
            name, _, anchor = link.partition("#")
            target = file.parent / name if name else file
            if not target.is_file() or (anchor and anchor not in anchors(target)):
                broken.append(f"{file.name}: {link}")
    print(f"{len(files)} files, {checked} relative links, {len(broken)} broken")
    for item in broken:
        print("  " + item)
    return 1 if broken or not files else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
