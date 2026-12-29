#!/bin/sh
# Prints the Homebrew formula for one release.
#   packaging/homebrew/make-formula.sh VERSION TARBALL [URL]
# This is a template because the source archive cannot hold its own checksum.
# To release VERSION:
#   1. Tag vVERSION in the source repository and push the tag.
#   2. Download the tag's .tar.gz from URL (below).
#   3. Run this on it and save the output as Formula/nwp500-monitor.rb in the
#      tap repository (KnuckleBob/homebrew-tap), then commit and push that.
set -eu

[ $# -ge 2 ] && [ $# -le 3 ] && [ -r "$2" ] || {
    echo "usage: make-formula.sh VERSION TARBALL [URL]" >&2
    exit 2
}
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
url=${3:-https://github.com/KnuckleBob/nwp500-monitor/archive/refs/tags/v$1.tar.gz}
if command -v sha256sum >/dev/null 2>&1; then
    sum=$(sha256sum "$2")
else
    sum=$(shasum -a 256 "$2")
fi
sed -e "s|@URL@|$url|" -e "s|@SHA256@|${sum%% *}|" "$here/nwp500-monitor.rb.in"
