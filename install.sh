#!/bin/sh
# Installs nwp500-monitor from this folder.
#   Red Hat 9/10 (and Rocky, Alma, CentOS Stream):  sudo ./install.sh
#   macOS 26/27:                                    ./install.sh
set -eu
umask 022

usage() {
    cat <<'USAGE'
Usage: install.sh [options]
  --login-file FILE  read the Navien email and password from a TOML file
                     (email = "...", password = "...") instead of asking
  --yes              accept the default answer to every question
  --no-setup         only copy the files; run "nwp500 setup" later
  --force            install on a system that is not supported
  --dry-run          macOS: print the launchctl commands instead of running them
  --uninstall        remove the program (keeps data and login)
  --purge            with --uninstall: also delete data and login, after asking
USAGE
}

force=0 yes=0 setup=1 uninstall=0 purge=0 login_file=
while [ $# -gt 0 ]; do
    case $1 in
        --force) force=1 ;;
        --yes) yes=1 ;;
        --no-setup) setup=0 ;;
        --uninstall) uninstall=1 ;;
        --purge) purge=1 ;;
        --dry-run) export NWP500_DRY_RUN=1 ;;
        --login-file)
            [ $# -ge 2 ] || { usage >&2; exit 2; }
            login_file=$2
            shift
            ;;
        -h | --help)
            usage
            exit 0
            ;;
        *)
            usage >&2
            exit 2
            ;;
    esac
    shift
done

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=packaging/sh/env.sh
. "$here/packaging/sh/env.sh"
# shellcheck source=packaging/sh/platform.sh
. "$here/packaging/sh/platform.sh"

die() {
    say "$*"
    exit 1
}

if [ -n "$login_file" ]; then
    [ -r "$login_file" ] || die "cannot read $login_file"
    login_file=$(CDPATH='' cd -- "$(dirname -- "$login_file")" && pwd)/$(basename -- "$login_file")
fi

if ! reason=$(unsupported_reason); then
    [ "$force" -eq 1 ] || die "$reason Use --force to try anyway."
    say "$reason Continuing because of --force."
fi

os=$(uname -s)
if [ "$os" = Darwin ]; then
    [ "$(id -u)" -ne 0 ] || die "on macOS run this as yourself, without sudo"
    # Two copies would share the background jobs and the data.
    for brewed in ${NWP500_BREW_DIRS:-/opt/homebrew/opt/nwp500-monitor /usr/local/opt/nwp500-monitor}; do
        [ -e "$brewed" ] || continue
        remedy="'nwp500 uninstall', then 'brew uninstall nwp500-monitor'"
        [ "$uninstall" -eq 0 ] || die "nwp500-monitor is installed with Homebrew. Remove it with $remedy."
        die "nwp500-monitor is installed with Homebrew. Upgrade with 'brew upgrade nwp500-monitor', or first remove it with $remedy."
    done
    base="$HOME/Library/Application Support/nwp500"
    app="$base/app"
    envdir="$base/env"
    command_path="$HOME/.local/bin/nwp500"
    docdir="$app/docs"
else
    [ "$(id -u)" -eq 0 ] || die "run this with sudo: sudo ./install.sh"
    app=/usr/lib/nwp500
    envdir=/opt/nwp500
    command_path=/usr/bin/nwp500
    docdir=/usr/share/doc/nwp500-monitor
    if command -v rpm >/dev/null 2>&1 && rpm -q nwp500-monitor >/dev/null 2>&1; then
        die "nwp500-monitor is installed as an RPM; use dnf to upgrade or remove it"
    fi
fi

run_setup() {
    set -- setup
    [ "$yes" -eq 1 ] && set -- "$@" --yes
    [ -n "$login_file" ] && set -- "$@" --login-file "$login_file"
    "$command_path" "$@"
}

# Removal when setup never built an environment; otherwise "nwp500 uninstall"
# does it.
if [ "$uninstall" -eq 1 ]; then
    [ -d "$app" ] || die "nwp500-monitor is not installed"
    NWP500_APP=$app NWP500_ENV=$envdir
    if env_usable; then
        if [ "$purge" -eq 1 ]; then
            exec "$command_path" uninstall --purge
        fi
        exec "$command_path" uninstall
    fi
    if [ "$os" = Darwin ]; then
        rm -rf "$app" "$envdir"
        rm -f "$command_path"
    else
        rm -f /etc/systemd/system/nwp500-collector.service /etc/systemd/system/nwp500-web.service \
            /etc/systemd/system/nwp500-env.service \
            /etc/systemd/system/nwp500-prune.service /etc/systemd/system/nwp500-prune.timer \
            /etc/httpd/conf.d/nwp500.conf /usr/lib/sysusers.d/nwp500.conf "$command_path"
        rm -rf "$app" "$envdir" "$docdir"
        systemctl daemon-reload || true
    fi
    say "removed. Settings, login and data were kept."
    exit 0
fi

# Copies the program into $app, swapping the source tree in as a whole.
copy_program() {
    [ -f "$here/src/nwp500_monitor/cli.py" ] || die "$here/src/nwp500_monitor is incomplete"
    mkdir -p "$app/src" "$docdir"
    rm -rf "$app/src/nwp500_monitor.new"
    cp -R "$here/src/nwp500_monitor" "$app/src/nwp500_monitor.new"
    find "$app/src/nwp500_monitor.new" -name __pycache__ -prune -exec rm -rf {} +
    chmod -R u=rwX,go=rX "$app/src/nwp500_monitor.new"
    rm -rf "$app/src/nwp500_monitor"
    mv "$app/src/nwp500_monitor.new" "$app/src/nwp500_monitor"
    cp "$here/packaging/requirements.lock" "$here/packaging/sh/env.sh" "$app/"
    cp "$here/LICENSE" "$here/THIRD-PARTY-NOTICES.md" "$docdir/"
    for doc in "$here/README.md" "$here"/docs/*.md; do
        # They are installed side by side, so links into and out of docs/ change.
        if [ -f "$doc" ]; then
            sed -e 's#](docs/#](#g' -e 's#](\.\./README\.md#](README.md#g' "$doc" >"$docdir/${doc##*/}"
        fi
    done
}

if [ "$os" = Darwin ]; then
    copy_program
    mkdir -p "$app/launchd" "$HOME/.local/bin"
    cp "$here/packaging/launchd/"*.plist "$app/launchd/"
    cp "$here/packaging/sh/nwp500" "$here/packaging/sh/run.sh" "$app/"
    chmod 755 "$app/nwp500" "$app/run.sh"
    chmod 700 "$base"
    [ -f "$base/config.toml" ] || install -m 0600 "$here/packaging/config-macos.toml" "$base/config.toml"
    ln -sfn "$app/nwp500" "$command_path"
    say "installed. The command is $command_path"
else
    say "installing system packages"
    dnf install -y httpd shadow-utils tar gzip >&2
    command -v curl >/dev/null 2>&1 || dnf install -y curl >&2
    if ! getent passwd nwp500 >/dev/null; then
        useradd --system --user-group --home-dir /var/lib/nwp500 --no-create-home \
            --shell /sbin/nologin --comment "NWP500 water heater monitor" nwp500
    fi
    copy_program
    : >"$app/.installed-by-script"
    install -m 0755 "$here/packaging/sh/ensure-env" "$app/ensure-env"
    install -m 0755 "$here/packaging/sh/nwp500" "$command_path"
    install -d -m 0755 /etc/nwp500 /usr/lib/sysusers.d "$envdir"
    [ ! -L /var/lib/nwp500 ] || die "/var/lib/nwp500 is a symbolic link; replace it with a real folder"
    install -d -m 0750 -o nwp500 -g nwp500 /var/lib/nwp500
    [ -f /etc/nwp500/config.toml ] || install -m 0644 "$here/packaging/config.toml" /etc/nwp500/config.toml
    install -m 0644 "$here/packaging/systemd/nwp500.sysusers" /usr/lib/sysusers.d/nwp500.conf
    install -m 0644 "$here"/packaging/systemd/*.service "$here"/packaging/systemd/*.timer /etc/systemd/system/
    conf=/etc/httpd/conf.d/nwp500.conf
    if [ ! -f "$conf" ]; then
        install -m 0644 "$here/packaging/apache/nwp500.conf" "$conf"
    # (cmp is not on minimal systems.)
    elif [ "$(sha256_of "$conf")" != "$(sha256_of "$here/packaging/apache/nwp500.conf")" ]; then
        install -m 0644 "$here/packaging/apache/nwp500.conf" "$conf.new"
        say "kept your $conf; the new default is in $conf.new"
    fi
    if command -v restorecon >/dev/null 2>&1; then
        restorecon -R "$app" "$command_path" /etc/nwp500 /etc/systemd/system "$conf" >/dev/null 2>&1 || true
    fi
    systemctl daemon-reload || say "systemd is not running; services cannot be started here"
fi

if [ "$setup" -eq 1 ]; then
    run_setup
else
    if [ "$os" = Linux ]; then
        systemctl --no-block try-restart nwp500-collector.service nwp500-web.service >/dev/null 2>&1 || true
        say "files are in place. Finish with: sudo nwp500 setup"
    else
        say "files are in place. Finish with: $command_path setup"
    fi
fi
