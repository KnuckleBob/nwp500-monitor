#!/bin/sh
# TEST ONLY. Runs inside a throwaway Red Hat 9/10 container with systemd.
#   el-flow.sh STAGE      (project at /src)
# Navien's address is pointed at this container, so nothing reaches Navien;
# the login is made up and the library is faked for the success path.
# Stand-in scripts are written with single quotes on purpose.
# shellcheck disable=SC2016,SC2086
set -eu
src=/src
t=$src/packaging/tests
units="nwp500-collector.service nwp500-web.service nwp500-prune.timer"

block_navien() {
    grep -q naviensmartcontrol /etc/hosts ||
        echo "127.0.0.1 nlus.naviensmartcontrol.com" >>/etc/hosts
}
login_file() {
    printf 'email = "tester@example.test"\npassword = "%s"\n' "${1:-correct-test-password}" >/root/login.toml
    chmod 600 /root/login.toml
}
fake_library() {
    rm -rf /test-fake && cp -R "$t/fake_navien" /test-fake && chmod -R a+rX /test-fake
    site=$(/opt/nwp500/venv/bin/python -I -c 'import sysconfig; print(sysconfig.get_path("purelib"))')
    # Only for setup and login; the services keep the real library.
    echo 'import sys; {"setup", "login"} & set(sys.orig_argv) and sys.path.insert(0, "/test-fake")' \
        >"$site/zz_test_fake.pth"
    chmod 644 "$site/zz_test_fake.pth"
}
show() {
    for u in $units; do printf '%s: %s / %s\n' "$u" "$(systemctl is-active "$u" || true)" "$(systemctl is-enabled "$u" || true)"; done
}
wait_web() {
    for _ in $(seq 30); do curl -fsS -o /dev/null http://127.0.0.1:8009/healthz 2>/dev/null && return; sleep 1; done
}
page() { curl -sS -o /dev/null -w "$1 -> %{http_code}\n" "http://127.0.0.1$1"; }
venv_name() { readlink /opt/nwp500/venv; }
build_rpm() { # release
    "$src/packaging/build-rpm.sh" --out /out --release "$1" >"/tmp/build-$1.log" 2>&1 ||
        { tail -30 "/tmp/build-$1.log"; exit 1; }
}

case $1 in
    build)
        dnf install -y -q rpm-build systemd-rpm-macros tar gzip >/dev/null
        build_rpm 1
        build_rpm 2
        # Releases 3 and 4 change the lock file, so they need a new environment.
        cp -R "$src" /tmp/src3
        echo "# changed for the upgrade test" >>/tmp/src3/packaging/requirements.lock
        /tmp/src3/packaging/build-rpm.sh --out /out --release 3 >/tmp/build-3.log 2>&1
        echo "# changed again" >>/tmp/src3/packaging/requirements.lock
        /tmp/src3/packaging/build-rpm.sh --out /out --release 4 >/tmp/build-4.log 2>&1
        ls /out
        rpm -qp --requires /out/*-1.noarch.rpm | tr '\n' ' '
        echo
        rpm -qp --recommends /out/*-1.noarch.rpm
        ;;
    install)
        block_navien
        dnf install -y /out/nwp500-monitor-*-1.noarch.rpm >/tmp/dnf.log 2>&1 || { tail -30 /tmp/dnf.log; exit 1; }
        grep -E 'nwp500-monitor is installed|Finish with' /tmp/dnf.log
        rpm -q python3.14 httpd nwp500-monitor
        id nwp500
        test ! -e /opt/nwp500/venv && echo "no environment yet (nothing downloaded by the RPM)"
        ;;
    setup-offline)
        login_file
        nwp500 setup --yes --login-file /root/login.toml
        show
        venv_name
        cat /opt/nwp500/venv/pyvenv.cfg | grep -E '^(home|version)'
        ;;
    setup-fake)
        login_file
        fake_library
        nwp500 setup --yes --login-file /root/login.toml
        echo "--- wrong password"
        cp /etc/nwp500/credentials.toml /tmp/cred.before
        login_file wrong-test-password
        nwp500 login --login-file /root/login.toml && echo "UNEXPECTED success"
        cmp /etc/nwp500/credentials.toml /tmp/cred.before && echo "stored login unchanged"
        login_file
        echo "--- an owner's choice of device is kept"
        cp /etc/nwp500/config.toml /tmp/config.before
        for value in "Test heater" "AA:BB:CC:DD:EE:FF" "no such heater"; do
            printf 'device = "%s"\n' "$value" >/etc/nwp500/config.toml
            nwp500 setup --yes --login-file /root/login.toml | grep -E 'No heater|left as it is' || true
            printf 'after setup: %s\n' "$(cat /etc/nwp500/config.toml)"
        done
        cp /tmp/config.before /etc/nwp500/config.toml
        systemctl restart nwp500-collector nwp500-web
        ;;
    docs)
        find /usr/share/doc/nwp500-monitor -type f -printf '%f '
        echo
        mkdir -p /out && cp -R /usr/share/doc/nwp500-monitor /out/docs
        ;;
    check)
        show
        wait_web
        page /nwp500/healthz
        curl -sS -o /dev/null -w "/nwp500 -> %{http_code} %{redirect_url}\n" http://127.0.0.1/nwp500
        ip=$(getent ahostsv4 "$(cat /etc/hostname)" | awk 'NR==1{print $1}')
        curl -sS -o /dev/null -w "from private address $ip -> %{http_code}\n" "http://$ip/nwp500/healthz"
        curl -sS -x http://127.0.0.1:80 -o /dev/null -w "open proxy attempt -> %{http_code}\n" http://example.invalid/ || true
        stat -c '%a %U:%G %n' /etc/nwp500/credentials.toml /etc/nwp500/config.toml /var/lib/nwp500 /opt/nwp500
        for u in nwp500-collector nwp500-web; do
            pid=$(systemctl show -p MainPID --value "$u")
            printf '%s: user=%s NoNewPrivs=%s Seccomp=%s restarts=%s\n' "$u" "$(ps -o user= -p "$pid")" \
                "$(awk '/NoNewPrivs/{print $2}' "/proc/$pid/status")" \
                "$(awk '/^Seccomp:/{print $2}' "/proc/$pid/status")" "$(systemctl show -p NRestarts --value "$u")"
        done
        webpid=$(systemctl show -p MainPID --value nwp500-web)
        tr '\0' '\n' <"/proc/$webpid/environ" | grep -c CREDENTIALS_DIRECTORY || true
        runuser -u nwp500 -- cat /etc/nwp500/credentials.toml 2>&1 | grep -c 'Permission denied'
        n=$( (journalctl -b --no-pager; ps axww -o args) | grep -c 'correct-test-passwor[d]' || true)
        echo "password occurrences in journal and process list: $n"
        journalctl -b --no-pager -u nwp500-collector | tail -4
        systemd-analyze security nwp500-collector.service 2>/dev/null | tail -1
        ;;
    sandbox)
        dnf install -y -q openssl >/dev/null
        openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=localhost -days 1 \
            -keyout /tmp/k.pem -out /tmp/c.pem 2>/dev/null
        openssl s_server -quiet -accept 18883 -key /tmp/k.pem -cert /tmp/c.pem </dev/null >/dev/null 2>&1 &
        server=$!
        sleep 1
        install -m 0644 "$t/sandbox_probe.py" /usr/local/share/nwp500_probe.py
        set --
        for line in $(sed -n -E '/^(User|Group|StateDirectory|UMask|NoNewPrivileges|Protect|Private|Restrict|LockPersonality|MemoryDeny|SystemCall|CapabilityBoundingSet)/p' \
            /usr/lib/systemd/system/nwp500-collector.service | tr ' ' '#'); do
            set -- "$@" -p "$(echo "$line" | tr '#' ' ')"
        done
        echo "properties applied: $(($# / 2))"
        systemd-run --pipe --wait --quiet "$@" /opt/nwp500/venv/bin/python -I -B /usr/local/share/nwp500_probe.py
        kill $server
        ;;
    prune)
        systemctl start nwp500-prune.service
        systemctl show -p Result -p ExecMainStatus nwp500-prune.service
        systemctl list-timers --no-pager nwp500-prune.timer | head -2
        ;;
    upgrade)
        sed -i 's/^#retention_days = .*/retention_days = 90/' /etc/nwp500/config.toml
        echo "# local edit" >>/etc/httpd/conf.d/nwp500.conf
        for release in 2 3; do
            before=$(venv_name)
            pid=$(systemctl show -p MainPID --value nwp500-web)
            dnf install -y /out/nwp500-monitor-*-$release.noarch.rpm >/tmp/dnf.log 2>&1 || { tail -30 /tmp/dnf.log; exit 1; }
            for _ in $(seq 90); do
                sleep 2
                [ "$(systemctl is-active nwp500-web)" = active ] && [ "$(systemctl show -p MainPID --value nwp500-web)" != "$pid" ] && break
            done
            echo "release $release: $before -> $(venv_name); web restarted: $([ "$(systemctl show -p MainPID --value nwp500-web)" != "$pid" ] && echo yes || echo no)"
            sleep 20
            show
        done
        grep '^retention_days' /etc/nwp500/config.toml
        tail -1 /etc/httpd/conf.d/nwp500.conf
        wait_web
        page /nwp500/healthz
        ;;
    upgrade-offline)
        before=$(venv_name)
        echo "127.0.0.1 pypi.org files.pythonhosted.org" >>/etc/hosts
        dnf install -y --disablerepo='*' /out/nwp500-monitor-*-4.noarch.rpm >/tmp/dnf.log 2>&1 || { tail -30 /tmp/dnf.log; exit 1; }
        for _ in $(seq 150); do
            sleep 2
            [ "$(systemctl is-active nwp500-web)" = active ] && [ "$(systemctl is-active nwp500-collector)" = active ] && break
        done
        echo "offline upgrade to release 4: $before -> $(venv_name)"
        show
        wait_web
        page /nwp500/healthz
        journalctl -b --no-pager -u nwp500-web | grep -E 'WARNING|failed' | tail -3
        ls /opt/nwp500/venvs
        sed -i '/pypi.org/d' /etc/hosts 2>/dev/null || { grep -v pypi.org /etc/hosts >/tmp/hosts; cat /tmp/hosts >/etc/hosts; }
        nwp500 status >/dev/null || true # fails with no readings yet
        echo "rebuilt once online: $(venv_name)"
        ;;
    remove)
        dnf remove -y nwp500-monitor >/tmp/dnf.log 2>&1 || { tail -30 /tmp/dnf.log; exit 1; }
        for u in $units; do printf '%s: %s\n' "$u" "$(systemctl is-active "$u" || true)"; done
        for p in /usr/bin/nwp500 /usr/lib/nwp500 /opt/nwp500 /usr/lib/systemd/system/nwp500-web.service \
            /etc/httpd/conf.d/nwp500.conf /etc/httpd/conf.d/nwp500.conf.rpmsave /etc/nwp500/credentials.toml \
            /etc/nwp500/config.toml.rpmsave /var/lib/nwp500; do
            if [ -e "$p" ]; then echo "kept    $p"; else echo "gone    $p"; fi
        done
        rpm -q httpd || true # dnf drops dependencies nothing else needs
        ;;
    uv-setup)
        block_navien
        dnf install -y --exclude='python3.14*' /out/nwp500-monitor-*-1.noarch.rpm >/tmp/dnf.log 2>&1 || { tail -30 /tmp/dnf.log; exit 1; }
        rpm -q python3.14 || true
        echo "exclude=python3.14*" >>/etc/dnf/dnf.conf
        login_file
        nwp500 setup --yes --login-file /root/login.toml
        readlink -f /opt/nwp500/venv/bin/python
        /opt/nwp500/venv/bin/python -V
        ls /opt/nwp500/uv
        show
        page /nwp500/healthz
        ;;
    script-install)
        block_navien
        cp -R "$src" /tmp/tree
        login_file
        (umask 077 && /tmp/tree/install.sh --yes --login-file /root/login.toml)
        show
        page /nwp500/healthz
        mkdir -p /out && cp -R /usr/share/doc/nwp500-monitor /out/docs
        echo "--- rerun"
        fake_library
        /tmp/tree/install.sh --yes --login-file /root/login.toml | tail -8
        ;;
    script-uninstall)
        echo "no" | nwp500 uninstall --purge || true
        test -e /usr/bin/nwp500 && echo "still installed after refusing"
        /tmp/tree/install.sh --uninstall
        for p in /usr/bin/nwp500 /usr/lib/nwp500 /opt/nwp500 /etc/systemd/system/nwp500-web.service \
            /etc/httpd/conf.d/nwp500.conf /etc/nwp500/credentials.toml /var/lib/nwp500; do
            if [ -e "$p" ]; then echo "kept    $p"; else echo "gone    $p"; fi
        done
        /tmp/tree/install.sh --yes --login-file /root/login.toml >/dev/null 2>&1
        echo "PURGE" | nwp500 uninstall --purge
        for p in /usr/bin/nwp500 /etc/nwp500 /var/lib/nwp500; do
            if [ -e "$p" ]; then echo "kept    $p"; else echo "gone    $p"; fi
        done
        id nwp500 2>&1 || true
        ;;
    rejected)
        # What the collector does after a refused login: exit 78, stay stopped.
        touch /var/lib/nwp500/login-rejected
        systemctl restart nwp500-collector
        sleep 90
        printf 'collector: %s, exit %s, restarts %s\n' "$(systemctl is-active nwp500-collector || true)" \
            "$(systemctl show -p ExecMainStatus --value nwp500-collector)" \
            "$(systemctl show -p NRestarts --value nwp500-collector)"
        login_file
        fake_library
        nwp500 login --login-file /root/login.toml | tail -1
        sleep 5
        echo "after login: $(systemctl is-active nwp500-collector)"
        ;;
    links)
        # Planted links in the folder the service user can write.
        before=$(stat -c '%U:%G %a' /etc/shadow /etc/passwd /etc | tr '\n' ' ')
        s=/var/lib/nwp500
        runuser -u nwp500 -- ln -s /etc/shadow $s/planted-file
        runuser -u nwp500 -- ln -s /etc $s/planted-dir
        runuser -u nwp500 -- ln -s /etc/shadow $s/planted.csv
        runuser -u nwp500 -- ln -s /etc/passwd $s/planted-backup.db
        login_file
        fake_library
        nwp500 login --login-file /root/login.toml | tail -1
        nwp500 setup --yes --login-file /root/login.toml >/dev/null && echo "setup ok"
        nwp500 prune
        nwp500 status >/dev/null || true
        secret() { # arguments: an nwp500 command that must be refused
            if out=$(nwp500 "$@" 2>&1); then echo "NOT REFUSED: $*"; else echo "refused: $out"; fi
        }
        secret import $s/planted.csv
        secret import $s/planted-dir/shadow
        ln -s $s/planted-file /root/hop.csv
        secret import /root/hop.csv
        secret backup $s/planted-dir/nwp500-should-not-exist
        test ! -e /etc/nwp500-should-not-exist && echo "nothing written to /etc"
        install -m 600 /dev/null $s/rootfile.csv
        secret import $s/rootfile.csv
        unlink /root/hop.csv
        echo "--- import and backup by root"
        printf 'timestamp,tank_upper_temperature,tank_lower_temperature\n2026-12-01 10:00:00,120,110\n2026-12-01 10:00:30,121,111\n' >/root/log.csv
        chmod 600 /root/log.csv
        cp /root/log.csv /root/old.csv && gzip -f /root/old.csv
        nwp500 import /root/log.csv
        (cd /root && nwp500 import old.csv.gz)
        nwp500 backup /root/x.db
        (cd /root && nwp500 backup rel.db)
        nwp500 backup /tmp/x.db
        nwp500 backup $s/planted-backup.db
        stat -c '%a %U:%G %F %n' /root/x.db /root/rel.db /tmp/x.db $s/planted-backup.db
        /opt/nwp500/venv/bin/python -I -c 'import sqlite3; print("rows in /root/x.db:", sqlite3.connect("/root/x.db").execute("select count(*) from readings").fetchone()[0])'
        ls -d /var/tmp/nwp500.* 2>/dev/null || echo "no staging left"
        echo "root files before: $before"
        echo "root files after:  $(stat -c '%U:%G %a' /etc/shadow /etc/passwd /etc | tr '\n' ' ')"
        head -c 5 /etc/passwd; echo
        echo "--- state folder replaced by a link"
        systemctl stop nwp500-collector nwp500-web
        mv $s /var/lib/nwp500.real && ln -s /var/lib/nwp500.real $s
        nwp500 setup --yes --login-file /root/login.toml | tail -1
        unlink $s && mv /var/lib/nwp500.real $s
        systemctl start nwp500-collector nwp500-web
        ;;
    redirect)
        login_file
        fake_library
        site() {
            printf '<VirtualHost *:80>\n  ServerName heater.example.test\n  %s\n</VirtualHost>\n' "$1" >/etc/httpd/conf.d/zz-site.conf
            systemctl reload httpd
            sleep 2
            echo "--- $1"
            curl -sS -o /dev/null -w 'plain request: %{http_code} %{redirect_url}\n' http://127.0.0.1/nwp500/healthz
            nwp500 setup --yes --login-file /root/login.toml | sed -n '/^Apache reloaded/,$p' | head -4
        }
        site 'Redirect permanent / https://heater.example.test/'
        site 'RewriteEngine On
  RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]'
        printf '' >/etc/httpd/conf.d/zz-site.conf
        systemctl reload httpd
        ;;
    listen)
        grep -B4 '^#listen' /etc/nwp500/config.toml | head -5
        ;;
    selinux)
        # Stand-ins: containers cannot enforce SELinux.
        login_file
        fake_library
        mkdir -p /tmp/se
        printf '#!/bin/sh\ncat /tmp/se/mode\n' >/usr/sbin/getenforce
        printf '#!/bin/sh\nif grep -qx "$1" /tmp/se/on; then echo "$1 --> on"; else echo "$1 --> off"; fi\n' >/usr/sbin/getsebool
        printf '#!/bin/sh\necho "$*" >>/tmp/se/calls\n[ ! -e /tmp/se/fail ] || { echo "boom" >&2; exit 1; }\n[ "$3" = on ] && echo "$2" >>/tmp/se/on\n' >/usr/sbin/setsebool
        chmod 755 /usr/sbin/getenforce /usr/sbin/getsebool /usr/sbin/setsebool
        case_() { # label mode booleans-on
            echo "$2" >/tmp/se/mode
            printf '%s\n' $3 >/tmp/se/on
            : >/tmp/se/calls
            echo "--- $1"
        }
        out() { grep -E 'SELinux|Turn on|Changed|Left off|setsebool|Could not change' || true; }
        calls() { echo "setsebool calls: $(tr '\n' ';' </tmp/se/calls)"; }
        run_setup() { nwp500 setup "$@" --login-file /root/login.toml 2>&1 | out; calls; }
        for mode in Enforcing Permissive; do
            case_ "$mode, all off, --yes" "$mode" ""
            run_setup --yes
        done
        case_ "Disabled" Disabled ""
        run_setup --yes
        for b in httpd_can_network_relay httpd_graceful_shutdown httpd_can_network_connect; do
            case_ "Enforcing, $b already on" Enforcing "$b"
            run_setup --yes
        done
        case_ "Enforcing, nobody to ask, no --yes" Enforcing ""
        run_setup </dev/null
        # "script" gives a terminal, so the questions are asked.
        command -v script >/dev/null || dnf install -y -q util-linux-script >/dev/null 2>&1 || dnf install -y -q util-linux >/dev/null
        for answer in n ''; do
            case_ "Enforcing, asked, answer '${answer:-Enter}'" Enforcing ""
            # "Keep the saved login?" first, then the SELinux question.
            { sleep 3; echo; sleep 6; echo "$answer"; sleep 8; } |
                script -qfec "nwp500 setup" /dev/null | out
            calls
        done
        case_ "setsebool fails" Enforcing ""
        touch /tmp/se/fail
        run_setup --yes
        unlink /tmp/se/fail
        ;;
    access-rules)
        login_file
        fake_library
        echo "--- a Host name of someone else's, through Apache"
        curl -sS -o /dev/null -w '%{http_code}\n' -H 'Host: other.example' http://127.0.0.1/nwp500/healthz
        printf 'ProxyPreserveHost On\n<Location "/nwp500/">\n    AuthType Basic\n    AuthName heater\n    AuthUserFile /etc/httpd/test.htpasswd\n    Require valid-user\n</Location>\n' >/etc/httpd/conf.d/zz-nwp500-access.conf
        htpasswd -cbB /etc/httpd/test.htpasswd u test-only-pw 2>/dev/null
        chmod 644 /etc/httpd/test.htpasswd
        for rule in password denied; do
            [ "$rule" = password ] || printf '<Location "/nwp500/">\n    Require all denied\n</Location>\n' >/etc/httpd/conf.d/zz-nwp500-access.conf
            systemctl reload httpd
            sleep 2
            echo "--- access rule: $rule"
            nwp500 setup --yes --login-file /root/login.toml | sed -n '/^Apache reloaded/,/^The firewall/p'
            if [ "$rule" = password ]; then
                curl -sS -o /dev/null -w 'with the password: %{http_code}\n' -u u:test-only-pw -H 'Host: other.example' http://127.0.0.1/nwp500/healthz
            fi
        done
        : >/etc/httpd/conf.d/zz-nwp500-access.conf
        systemctl reload httpd
        ;;
    printed-block)
        # A site with a catch-all proxy rule, then the lines setup prints.
        login_file
        fake_library
        printf '<VirtualHost *:80>\n    RewriteEngine On\n    RewriteRule "^/(.*)$" "http://127.0.0.1:9/$1" [P]\n</VirtualHost>\n' >/etc/httpd/conf.d/zz-site.conf
        systemctl reload httpd
        sleep 2
        nwp500 setup --yes --login-file /root/login.toml >/tmp/printed || true
        sed -n '/<Location/,/<\/Location>/p' /tmp/printed | sed 's/^      //' >/tmp/block
        rule=$(grep 'RewriteRule "^/nwp500' /tmp/printed | sed 's/^ *//')
        { printf '<VirtualHost *:80>\n    RewriteEngine On\n    %s\n    RewriteRule "^/(.*)$" "http://127.0.0.1:9/$1" [P]\n' "$rule"; cat /tmp/block; echo '</VirtualHost>'; } >/etc/httpd/conf.d/zz-site.conf
        httpd -t 2>&1 | tail -1
        systemctl reload httpd
        sleep 2
        page /nwp500/healthz
        : >/etc/httpd/conf.d/zz-site.conf
        systemctl reload httpd
        ;;
    script-selinux-uninstall)
        printf '#!/bin/sh\necho "$1 --> on"\n' >/usr/sbin/getsebool
        chmod 755 /usr/sbin/getsebool
        nwp500 uninstall
        ;;
esac
