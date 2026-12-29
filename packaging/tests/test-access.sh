#!/bin/sh
# TEST ONLY. Visits an installed test container from a second container whose
# address is not private (ranges reserved for documentation). It leaves a test
# virtual host behind, so discard the server container afterwards.
#   test-access.sh NAME     (an existing container nwp500-test-NAME)
set -eu
server=nwp500-test-$1
net=nwp500-test-net-$1
client=nwp500-test-client-$1
case $1 in *10*) n=114 ;; *) n=113 ;; esac
cleanup() {
    docker rm -f "$client" >/dev/null 2>&1 || true
    docker network disconnect "$net" "$server" >/dev/null 2>&1 || true
    docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create --subnet "203.0.$n.0/24" "$net" >/dev/null
docker network connect --ip "203.0.$n.10" "$net" "$server"
docker run -d --name "$client" --network "$net" registry.access.redhat.com/ubi9/ubi sleep 600 >/dev/null
visit() {
    printf '%s: ' "$1"
    docker exec "$client" curl -sS -o /tmp/body -w '%{http_code}' "http://203.0.$n.10/nwp500/healthz"
    printf ' %s\n' "$(docker exec "$client" head -c 2 /tmp/body)"
}
site() { # label, virtual host body
    printf '<VirtualHost *:80>\n%b\n</VirtualHost>\n' "$2" |
        docker exec -i "$server" tee /etc/httpd/conf.d/zz-site.conf >/dev/null
    docker exec "$server" systemctl reload httpd
    sleep 2
    visit "$1"
}
visit "public address, default rules"
site 'site with ProxyPass /' '    ProxyPass "/" "http://127.0.0.1:9/"'
site 'site with <Location /> Require all granted' '    <Location "/">\n    Require all granted\n    </Location>'
site 'site with <Location /> ProxyPass' '    <Location "/">\n    ProxyPass "http://127.0.0.1:9/"\n    </Location>'
