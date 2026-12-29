# shellcheck shell=sh
# Which systems are supported. Sourced by install.sh.

# Prints nothing and returns 0 when supported; otherwise prints the reason.
unsupported_reason() {
    os=$(uname -s)
    arch=$(machine_arch)
    case $os in
        Linux)
            osr=${NWP500_OS_RELEASE:-/etc/os-release}
            id=$(sed -n 's/^ID=//p' "$osr" 2>/dev/null | tr -d '"')
            ver=$(sed -n 's/^VERSION_ID=//p' "$osr" 2>/dev/null | tr -d '"')
            case $id in
                rhel | rocky | almalinux | centos) ;;
                *)
                    echo "Linux '${id:-unknown}' is not supported; Red Hat 9 or 10 (or Rocky, Alma, CentOS Stream) is needed."
                    return 1
                    ;;
            esac
            case ${ver%%.*} in
                9 | 10) ;;
                *)
                    echo "$id $ver is not supported; version 9 or 10 is needed."
                    return 1
                    ;;
            esac
            case $arch in
                x86_64 | aarch64) ;;
                *)
                    echo "The $arch processor is not supported; x86_64 or aarch64 is needed."
                    return 1
                    ;;
            esac
            ;;
        Darwin)
            ver=$(sw_vers -productVersion)
            case ${ver%%.*} in
                26) ;;
                27)
                    if [ "$arch" != aarch64 ]; then
                        echo "macOS 27 is only supported on Apple silicon."
                        return 1
                    fi
                    ;;
                *)
                    echo "macOS $ver is not supported; macOS 26 or 27 is needed."
                    return 1
                    ;;
            esac
            ;;
        *)
            echo "$os is not supported."
            return 1
            ;;
    esac
}
