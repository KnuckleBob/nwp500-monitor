# shellcheck shell=sh
# Shared by install.sh, the nwp500 launcher and the systemd units: finds
# Python 3.14 and keeps the private virtual environment matching the lock file.
# The caller sets NWP500_APP (shipped code) and NWP500_ENV (built files).

UV_VERSION=0.14.0
UV_PYTHON_VERSION=3.14
# From the release's published .sha256 files.
UV_SHA_LINUX_X86_64=5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9
UV_SHA_LINUX_AARCH64=8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef
UV_SHA_MACOS_X86_64=07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45
UV_SHA_MACOS_AARCH64=9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1

say() { printf '%s\n' "nwp500: $*" >&2; }

# The real processor, also when this shell runs under Rosetta.
machine_arch() {
    if [ "$(uname -s)" = Darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then
        echo aarch64
        return
    fi
    case $(uname -m) in
        x86_64 | amd64) echo x86_64 ;;
        aarch64 | arm64) echo aarch64 ;;
        *) uname -m ;;
    esac
}

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d' ' -f1
    else
        shasum -a 256 "$1" | cut -d' ' -f1
    fi
}

lock_id() { sha256_of "$NWP500_APP/requirements.lock" | cut -c1-16; }

# True when some built environment can run, whatever lock it was built from.
env_usable() {
    [ -f "$NWP500_ENV/venv/.complete" ] &&
        "$NWP500_ENV/venv/bin/python" -I -c 'pass' >/dev/null 2>&1
}

env_current() {
    case $(readlink "$NWP500_ENV/venv" 2>/dev/null) in
        "venvs/$(lock_id)."*) env_usable ;;
        *) return 1 ;;
    esac
}

# The environment can outlive the way the program was installed (install.sh or
# Homebrew), and then still point at the old program folder.
repoint_env() {
    for pth in "$NWP500_ENV"/venv/lib/python*/site-packages/nwp500_monitor.pth; do
        [ -f "$pth" ] || continue
        old=
        IFS= read -r old <"$pth"
        [ "$old" = "$NWP500_APP/src" ] && continue
        printf '%s\n' "$NWP500_APP/src" >"$pth.$$" && mv -f "$pth.$$" "$pth" ||
            say "could not update $pth"
    done
}

python_ok() {
    [ -x "$1" ] &&
        "$1" -I -c 'import sys, venv, ensurepip; sys.exit(sys.version_info[:2] != (3, 14))' >/dev/null 2>&1
}

fetch() {
    curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
        --retry 2 --connect-timeout 20 --max-time 600 --output "$2" "$1"
}

# Prints the path of the pinned uv, downloading and checking it first.
private_uv() {
    uv_bin="$NWP500_ENV/uv/$UV_VERSION/uv"
    if [ -x "$uv_bin" ]; then
        printf '%s\n' "$uv_bin"
        return 0
    fi
    case "$(uname -s)-$(machine_arch)" in
        Linux-x86_64) target=x86_64-unknown-linux-gnu sum=$UV_SHA_LINUX_X86_64 ;;
        Linux-aarch64) target=aarch64-unknown-linux-gnu sum=$UV_SHA_LINUX_AARCH64 ;;
        Darwin-x86_64) target=x86_64-apple-darwin sum=$UV_SHA_MACOS_X86_64 ;;
        Darwin-aarch64) target=aarch64-apple-darwin sum=$UV_SHA_MACOS_AARCH64 ;;
        *)
            say "no uv download for this system"
            return 1
            ;;
    esac
    tmp=$(mktemp -d "$NWP500_ENV/.uv.XXXXXX") || return 1
    say "downloading uv $UV_VERSION"
    if ! fetch "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-$target.tar.gz" "$tmp/uv.tar.gz"; then
        rm -rf "$tmp"
        say "could not download uv"
        return 1
    fi
    if [ "$(sha256_of "$tmp/uv.tar.gz")" != "$sum" ]; then
        rm -rf "$tmp"
        say "the uv download does not match its checksum; not using it"
        return 1
    fi
    mkdir -p "$NWP500_ENV/uv/$UV_VERSION" &&
        tar -xzOf "$tmp/uv.tar.gz" "uv-$target/uv" >"$tmp/uv" &&
        chmod 755 "$tmp/uv" &&
        mv "$tmp/uv" "$uv_bin"
    status=$?
    rm -rf "$tmp"
    [ "$status" -eq 0 ] && printf '%s\n' "$uv_bin"
}

# Prints a Python 3.14 to build the environment from.
find_python() {
    if [ "$(uname -s)" = Linux ]; then
        if python_ok /usr/bin/python3.14; then
            echo /usr/bin/python3.14
            return 0
        fi
        if [ "${NWP500_ALLOW_DNF:-0}" = 1 ] && command -v dnf >/dev/null 2>&1; then
            say "installing python3.14 with dnf, if this release has it"
            dnf install -y python3.14 >&2 || say "dnf has no python3.14; using a private copy"
            if python_ok /usr/bin/python3.14; then
                echo /usr/bin/python3.14
                return 0
            fi
        fi
    fi
    uv=$(private_uv) || return 1
    say "fetching a private Python $UV_PYTHON_VERSION"
    cache=$(mktemp -d "$NWP500_ENV/.cache.XXXXXX") || return 1
    UV_PYTHON_INSTALL_DIR="$NWP500_ENV/python" UV_CACHE_DIR="$cache" UV_NO_CONFIG=1 \
        "$uv" python install --no-bin "$UV_PYTHON_VERSION" >&2
    status=$?
    found=$(UV_PYTHON_INSTALL_DIR="$NWP500_ENV/python" UV_CACHE_DIR="$cache" UV_NO_CONFIG=1 \
        "$uv" python find --managed-python "$UV_PYTHON_VERSION" 2>/dev/null)
    rm -rf "$cache"
    if [ "$status" -ne 0 ] || ! python_ok "$found"; then
        say "could not get Python $UV_PYTHON_VERSION"
        return 1
    fi
    printf '%s\n' "$found"
}

env_lock() {
    if command -v flock >/dev/null 2>&1; then
        exec 9>"$NWP500_ENV/.flock"
        flock -w 1800 9
        return
    fi
    waited=0
    while ! mkdir "$NWP500_ENV/.lockdir" 2>/dev/null; do
        owner=$(cat "$NWP500_ENV/.lockdir/pid" 2>/dev/null)
        if { [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; } ||
            [ -n "$(find "$NWP500_ENV/.lockdir" -maxdepth 0 -mmin +30 2>/dev/null)" ]; then
            rm -rf "$NWP500_ENV/.lockdir"
            continue
        fi
        [ "$waited" -lt 1800 ] || return 1
        sleep 5
        waited=$((waited + 5))
    done
    echo $$ >"$NWP500_ENV/.lockdir/pid"
}

env_unlock() {
    if command -v flock >/dev/null 2>&1; then
        exec 9>&-
    else
        rm -rf "$NWP500_ENV/.lockdir"
    fi
}

# Points $2 at $1 in one step.
swap_link() {
    rm -f "$2.new"
    ln -s "$1" "$2.new" || return 1
    if [ "$(uname -s)" = Darwin ]; then
        mv -f -h "$2.new" "$2"
    else
        mv -f -T "$2.new" "$2"
    fi
}

build_env_locked() {
    env_current && return 0
    python=$(find_python) || return 1
    name="$(lock_id).$(date +%Y%m%d%H%M%S).$$"
    new="$NWP500_ENV/venvs/$name"
    say "building the Python environment (this needs the internet)"
    if ! { "$python" -I -m venv "$new" &&
        "$new/bin/python" -I -m pip install --quiet --disable-pip-version-check --no-input \
            --no-cache-dir --retries 2 --timeout 30 \
            --require-hashes --only-binary :all: -r "$NWP500_APP/requirements.lock" >&2 &&
        site=$("$new/bin/python" -I -c 'import sysconfig; print(sysconfig.get_path("purelib"))') &&
        printf '%s\n' "$NWP500_APP/src" >"$site/nwp500_monitor.pth" &&
        "$new/bin/python" -I -B -c 'import aiohttp, awscrt, nwp500, pydantic, nwp500_monitor' &&
        : >"$new/.complete"; }; then
        rm -rf "$new"
        say "building the environment failed; any earlier one is left as it was"
        return 1
    fi
    old=$(readlink "$NWP500_ENV/venv" 2>/dev/null)
    swap_link "venvs/$name" "$NWP500_ENV/venv" || return 1
    for dir in "$NWP500_ENV"/venvs/*; do
        case "venvs/${dir##*/}" in
            "venvs/$name" | "$old") ;;
            *) rm -rf "$dir" ;;
        esac
    done
    # Give new files the SELinux labels the policy expects. Changes no policy.
    if command -v restorecon >/dev/null 2>&1; then
        restorecon -R "$NWP500_ENV" >/dev/null 2>&1 || true
    fi
    say "environment ready"
}

build_env() {
    (
        # Services run as another user and must be able to read these files.
        umask 022
        mkdir -p "$NWP500_ENV/venvs" || exit 1
        env_lock || {
            say "another build is still running"
            exit 1
        }
        build_env_locked
        status=$?
        env_unlock
        exit "$status"
    )
}
