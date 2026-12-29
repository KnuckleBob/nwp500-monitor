#!/bin/sh
# macOS only: what launchd starts. Keeps the log small and, when the program
# exits 78 (Navien rejected the login, or a setting is wrong), waits until the
# login or the settings change instead of retrying.
# Usage: run.sh NAME COMMAND
set -u
name=$1
command=$2
app="$HOME/Library/Application Support/nwp500/app"
data="$HOME/Library/Application Support/nwp500"
logs="$HOME/Library/Logs/nwp500"
log="$logs/$name.log"
max_bytes=${NWP500_LOG_MAX_BYTES:-2000000}
pause=${NWP500_WAIT_SECONDS:-30}
umask 077
mkdir -p "$logs"

# Copy and empty in place: the writer appends, so it carries on.
rotate() {
    size=$(wc -c 2>/dev/null <"$log") || return 0
    if [ "$size" -gt "$max_bytes" ]; then
        cp "$log" "$log.1" && : >"$log"
    fi
}

# Changes when the login or the settings do.
signature() { cat "$data/credentials.toml" "$data/config.toml" 2>/dev/null | cksum; }

child=
rotator=
stop() {
    [ -n "$child" ] && kill "$child" 2>/dev/null
    [ -n "$rotator" ] && kill "$rotator" 2>/dev/null
    [ -n "$child" ] && wait "$child" 2>/dev/null
    exit 0
}
trap stop TERM INT HUP

rotate
(
    # Sleep in the background so that stopping does not wait for it to end.
    sleeper=
    trap 'kill "$sleeper" 2>/dev/null; exit 0' TERM
    while :; do
        sleep "$pause" &
        sleeper=$!
        wait "$sleeper"
        rotate
    done
) </dev/null >/dev/null 2>&1 &
rotator=$!

while :; do
    before=$(signature)
    "$app/nwp500" "$command" >>"$log" 2>&1 &
    child=$!
    wait "$child"
    status=$?
    child=
    if [ "$status" -ne 78 ]; then
        kill "$rotator" 2>/dev/null
        exit "$status"
    fi
    echo "Waiting until the login ('nwp500 login') or config.toml changes." >>"$log"
    while [ "$(signature)" = "$before" ]; do
        sleep "$pause" &
        child=$!
        wait "$child"
        child=
    done
done
