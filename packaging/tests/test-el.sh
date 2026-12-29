#!/bin/sh
# TEST ONLY. Creates a Red Hat container, copies the project into it and runs
# el-flow.sh stages in order.   test-el.sh 9|10 NAME STAGE...
set -eu
project=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
version=$1
name=nwp500-test-$2
shift 2
if ! docker inspect "$name" >/dev/null 2>&1; then
    docker run -d --privileged --name "$name" "registry.access.redhat.com/ubi$version/ubi-init" >/dev/null
    sleep 5
    # As on a real host; systemd needs it to hand services their credentials.
    docker exec "$name" mount --make-rshared /
fi
docker exec "$name" rm -rf /src
docker cp "$project" "$name:/src"
docker exec "$name" mkdir -p /out
for stage in "$@"; do
    echo "===== el$version $stage"
    docker exec "$name" /src/packaging/tests/el-flow.sh "$stage"
done
