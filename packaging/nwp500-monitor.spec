# Built by build-rpm.sh. Everything is script or data; nothing is compiled.
%global __brp_python_bytecompile %{nil}
%global __brp_mangle_shebangs %{nil}
%global debug_package %{nil}

Name:           nwp500-monitor
Version:        %{?pkg_version}%{!?pkg_version:1.0.0}
Release:        %{?pkg_release}%{!?pkg_release:1}
Summary:        Logs and charts a Navien NWP500 heat pump water heater
License:        MIT AND OFL-1.1
BuildArch:      noarch
Source0:        %{name}-%{version}.tar.gz

BuildRequires:  systemd-rpm-macros
Requires:       httpd
Requires:       systemd
Requires:       shadow-utils
Requires:       curl
Requires:       tar
Requires:       gzip
Requires(pre):  shadow-utils
Recommends:     python3.14

%description
Collects readings from a Navien NWP500 water heater into SQLite and shows them
on a page served through Apache. After installing, run "sudo nwp500 setup".
Setup downloads the locked Python libraries (and Python 3.14 if this release
does not provide it) into /opt/nwp500.

%prep
%autosetup

%install
app=%{buildroot}%{_prefix}/lib/nwp500
install -d $app/src %{buildroot}%{_bindir} %{buildroot}%{_unitdir} %{buildroot}%{_sysusersdir} \
    %{buildroot}%{_sysconfdir}/nwp500 %{buildroot}%{_sysconfdir}/httpd/conf.d \
    %{buildroot}/opt/nwp500 %{buildroot}%{_sharedstatedir}/nwp500 %{buildroot}%{_docdir}/%{name}
cp -R src/nwp500_monitor $app/src/
find $app/src -name __pycache__ -prune -exec rm -rf {} +
chmod -R u=rwX,go=rX $app/src
install -m 0644 packaging/requirements.lock packaging/sh/env.sh $app/
install -m 0755 packaging/sh/ensure-env $app/
install -m 0755 packaging/sh/nwp500 %{buildroot}%{_bindir}/nwp500
install -m 0644 packaging/systemd/*.service packaging/systemd/*.timer %{buildroot}%{_unitdir}/
install -m 0644 packaging/systemd/nwp500.sysusers %{buildroot}%{_sysusersdir}/nwp500.conf
install -m 0644 packaging/apache/nwp500.conf %{buildroot}%{_sysconfdir}/httpd/conf.d/nwp500.conf
install -m 0644 packaging/config.toml %{buildroot}%{_sysconfdir}/nwp500/config.toml
for doc in README.md docs/*.md; do
    # Installed side by side, so links into and out of docs/ change.
    if [ -f "$doc" ]; then
        sed -e 's#](docs/#](#g' -e 's#](\.\./README\.md#](README.md#g' "$doc" \
            >"%{buildroot}%{_docdir}/%{name}/${doc##*/}"
        chmod 0644 "%{buildroot}%{_docdir}/%{name}/${doc##*/}"
    fi
done

%pre
if [ -e %{_prefix}/lib/nwp500/.installed-by-script ]; then
    echo "nwp500-monitor was installed with install.sh. Remove that first:" >&2
    echo "  sudo nwp500 uninstall" >&2
    exit 1
fi
getent passwd nwp500 >/dev/null || \
    useradd --system --user-group --home-dir %{_sharedstatedir}/nwp500 --no-create-home \
        --shell /sbin/nologin --comment "NWP500 water heater monitor" nwp500

%post
systemctl daemon-reload >/dev/null 2>&1 || :
if [ $1 -eq 1 ]; then
    echo "nwp500-monitor is installed. Finish with: sudo nwp500 setup"
fi

%preun
if [ $1 -eq 0 ]; then
    systemctl disable --now nwp500-collector.service nwp500-web.service nwp500-prune.timer >/dev/null 2>&1 || :
    systemctl stop nwp500-prune.service >/dev/null 2>&1 || :
fi

%postun
systemctl daemon-reload >/dev/null 2>&1 || :
if [ $1 -eq 0 ]; then
    # Built by setup, not part of the package. Data and login are kept.
    rm -rf /opt/nwp500 %{_prefix}/lib/nwp500
    if getsebool httpd_can_network_relay 2>/dev/null | grep -q -- '--> on'; then
        echo "The SELinux setting httpd_can_network_relay is on and was left so; other sites may use it."
        echo "If nothing else needs it: sudo setsebool -P httpd_can_network_relay off"
    fi
    if systemctl is-active --quiet httpd.service && httpd -t >/dev/null 2>&1; then
        systemctl reload httpd.service >/dev/null 2>&1 || :
    fi
fi

%posttrans
# --no-block: if the lock file changed, the services rebuild the environment as
# they start, and dnf does not wait for that download.
systemctl --no-block try-restart nwp500-collector.service nwp500-web.service >/dev/null 2>&1 || :

%files
%license LICENSE THIRD-PARTY-NOTICES.md
%dir %{_prefix}/lib/nwp500
%{_prefix}/lib/nwp500/src
%{_prefix}/lib/nwp500/requirements.lock
%{_prefix}/lib/nwp500/env.sh
%{_prefix}/lib/nwp500/ensure-env
%{_bindir}/nwp500
%{_unitdir}/nwp500-collector.service
%{_unitdir}/nwp500-env.service
%{_unitdir}/nwp500-web.service
%{_unitdir}/nwp500-prune.service
%{_unitdir}/nwp500-prune.timer
%{_sysusersdir}/nwp500.conf
%dir %{_sysconfdir}/nwp500
%config(noreplace) %{_sysconfdir}/nwp500/config.toml
%config(noreplace) %{_sysconfdir}/httpd/conf.d/nwp500.conf
%dir /opt/nwp500
%dir %attr(0750,nwp500,nwp500) %{_sharedstatedir}/nwp500
%doc %{_docdir}/%{name}
