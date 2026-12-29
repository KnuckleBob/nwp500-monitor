#!/bin/sh
# Builds the noarch RPM.
#   packaging/build-rpm.sh [--container [IMAGE]] [--version X] [--release N] [--out DIR]
# Without --container, needs rpm-build and systemd-rpm-macros on this machine.
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
out="$here/dist"
version=
release=1
image=
while [ $# -gt 0 ]; do
    case $1 in
        --container)
            image=registry.access.redhat.com/ubi9/ubi
            case ${2-} in
                '' | --*) ;;
                *)
                    image=$2
                    shift
                    ;;
            esac
            ;;
        --version) version=$2; shift ;;
        --release) release=$2; shift ;;
        --out) out=$2; shift ;;
        *)
            echo "usage: build-rpm.sh [--container [IMAGE]] [--version X] [--release N] [--out DIR]" >&2
            exit 2
            ;;
    esac
    shift
done
if [ -z "$version" ]; then
    version=$(sed -n 's/^version *= *"\([^"]*\)".*/\1/p' "$here/pyproject.toml" 2>/dev/null | head -n 1)
    version=${version:-1.0.0}
fi
mkdir -p "$out"
out=$(CDPATH='' cd -- "$out" && pwd)

if [ -n "$image" ]; then
    name="nwp500-build-$$"
    exec docker run --rm --name "$name" -v "$here:/src:ro" -v "$out:/out" "$image" sh -c '
        dnf install -y -q rpm-build systemd-rpm-macros tar gzip >/dev/null &&
        /src/packaging/build-rpm.sh --out /out --version "$1" --release "$2"' \
        build "$version" "$release"
fi

command -v rpmbuild >/dev/null 2>&1 || {
    echo "rpmbuild is not installed; use --container, or: dnf install rpm-build systemd-rpm-macros" >&2
    exit 1
}
top=$(mktemp -d)
trap 'rm -rf "$top"' EXIT
name="nwp500-monitor-$version"
mkdir -p "$top/SOURCES" "$top/tree/$name"
for item in src packaging docs README.md LICENSE THIRD-PARTY-NOTICES.md; do
    if [ -e "$here/$item" ]; then cp -R "$here/$item" "$top/tree/$name/"; fi
done
tar -C "$top/tree" -czf "$top/SOURCES/$name.tar.gz" "$name"
rpmbuild -bb --define "_topdir $top" --define "pkg_version $version" --define "pkg_release $release" \
    "$here/packaging/nwp500-monitor.spec"
cp "$top"/RPMS/noarch/*.rpm "$out/"
echo "built: $out"
