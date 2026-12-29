# Who can open the water heater page

This guide is for the page at `http://your-server/nwp500/` on Red Hat 9 or 10.
For a Mac, see [On a Mac](#on-a-mac).

## Which one do you want?

| I want | Go to |
|---|---|
| To know what happens if I change nothing | [The default](#the-default) |
| Only certain computers or networks, or one address away from home | [Recipe 1](#recipe-1-only-certain-addresses) |
| A password for everyone | [Recipe 2](#recipe-2-password) |
| No password at home, a password from anywhere else | [Recipe 3](#recipe-3-password-or-home-network) |
| A password, and only from home | [Recipe 4](#recipe-4-password-and-home-network) |
| Work or school accounts (LDAP, Active Directory) | [Recipe 5](#recipe-5-ldap-or-active-directory-outline) |
| Sign in with Google, Microsoft or another provider | [Recipe 6](#recipe-6-single-sign-on-with-openid-connect-outline) |
| To use a reverse proxy or tunnel | [Recipe 7](#recipe-7-behind-a-proxy-or-tunnel). Read this one. The default is not safe there. |
| To add the page to a website I already run | [Recipe 8](#recipe-8-inside-a-website-you-already-have) |
| Back in after locking myself out | [Undo a lockout](#undo-a-lockout) |

## The default

Anyone who can open the page can also see the heater's controller serial number, on the Settings tab.

Without any change, these can open the page, with no password:

- the server itself
- any device with a private address: `10.x.x.x`, `172.16.x.x` to `172.31.x.x`,
  `192.168.x.x`, and IPv6 addresses starting `fc`, `fd` or `fe80`

Everyone else gets "403 Forbidden".

Know these limits:

- "Private address" includes guest Wi-Fi and VPNs that use those ranges.
- Some home networks also give devices a public IPv6 address. Such a device can
  get 403 at home. Recipe 1 fixes that.
- The default does not use HTTPS.
- Behind a proxy or tunnel, the default can let **everyone** in. See
  [Recipe 7](#recipe-7-behind-a-proxy-or-tunnel).

The installer never opens the firewall. To let other devices reach Apache:

```sh
sudo firewall-cmd --permanent --add-service=http
sudo firewall-cmd --permanent --add-service=https   # only if you use HTTPS
sudo firewall-cmd --reload
```

## Where to put your changes

Put them in one new file of your own:

```
/etc/httpd/conf.d/zz-nwp500-access.conf
```

```sh
sudo nano /etc/httpd/conf.d/zz-nwp500-access.conf
```

Upgrades never touch this file. Leave `nwp500.conf` as it is, so that you keep
getting its fixes.

How the two files combine:

- Apache reads the files in alphabetical order. **The name must sort after
  `nwp500.conf`.** A file called `access.conf` is read first, and your rules are
  silently ignored.
- Your `Require` lines **replace** the default ones. They are not added to them.
  If you still want your home network, list it.
- Always include `Require` lines. A block without them keeps the default ones.
- Do not repeat the `ProxyPass` lines. They still apply.
- Use `<Location "/nwp500/">`, as shown. A `<Proxy>` block does not work: the
  rules in `<Location>` win over it.
- Do not add `AuthMerging`.
- Ignore old guides that use `Order`, `Allow`, `Deny` or `Satisfy`. Those are
  obsolete.

**Use one recipe at a time.** The file holds one recipe, not a stack of them.

### Apply a change

```sh
sudo httpd -t && sudo systemctl reload httpd
```

`httpd -t` checks for mistakes. If it prints an error, nothing is reloaded and
the old rules stay in force.

### Check a change

Run `curl` from another computer. It prints only the status code.

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://your-server/nwp500/healthz
```

| Code | Meaning |
|---|---|
| 200 | Allowed |
| 301 | Sent to another address, such as HTTPS |
| 401 | A password is needed, or it was wrong |
| 403 | Refused |

Check both ways: once from a device that should get in, and once from one that
should not. A phone on mobile data is a handy outside device.

## Recipe 1: only certain addresses

**What it does:** lets in the server, your home network and one outside address.
Refuses all others. No password.

Put this in `/etc/httpd/conf.d/zz-nwp500-access.conf`, with your own numbers:

```apache
<Location "/nwp500/">
    <RequireAny>
        # The server itself.
        Require local
        # Your home network (IPv4).
        Require ip 192.168.1.0/24
        # Your home's public IPv6 range, if your devices have one.
        Require ip 2001:db8:1234:5600::/64
        # One outside address, such as a relative's home.
        Require ip 203.0.113.25
    </RequireAny>
</Location>
```

Delete the lines you do not need.

- To find your own addresses, run `ip -brief address` on a device at home.
- `/24` means "all addresses that share the first three numbers". `/64` is the
  usual size of a home IPv6 range.
- Some VPNs, such as Tailscale, use `100.64.0.0/10`. The default does not include
  it. Add a `Require ip` line if you need it.

**An outside address can change.** Internet providers hand out home addresses on
loan. A router restart or a provider change can give you a new one, and your old
one may go to a stranger. Some providers also share one address among many homes.
Public IPv6 ranges can change too. For access from away, a password is safer:
see [Recipe 3](#recipe-3-password-or-home-network).

[Apply it](#apply-a-change), then check:

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://your-server/nwp500/healthz
```

Expected: `200` from a listed address, `403` from any other.

## Before any password: HTTPS and a password file

A password sent over plain HTTP can be read on the way. The password recipes
below therefore insist on HTTPS.

### Turn on HTTPS

```sh
sudo dnf install mod_ssl
sudo systemctl restart httpd
sudo firewall-cmd --permanent --add-service=https && sudo firewall-cmd --reload
```

Apache now answers on `https://` with a certificate it made itself. Browsers will
warn about it. For a page reached by a public name, install a real certificate
instead. Because of the self-made certificate, the checks below use `curl -k`,
which skips the certificate check.

### Make the password file

```sh
sudo htpasswd -c -B /etc/httpd/nwp500.htpasswd alice
sudo chown root:apache /etc/httpd/nwp500.htpasswd
sudo chmod 640 /etc/httpd/nwp500.htpasswd
sudo restorecon -v /etc/httpd/nwp500.htpasswd
ls -lZ /etc/httpd/nwp500.htpasswd
```

`htpasswd` asks for the password twice. `-B` stores it with bcrypt. The file is
outside any web folder, so nobody can download it. `ls` should show
`root apache`, `-rw-r-----` and `httpd_config_t`, which is the SELinux label
Apache may read.

Add people, change a password, or remove someone:

```sh
sudo htpasswd -B /etc/httpd/nwp500.htpasswd bob    # add, or change bob's password
sudo htpasswd -D /etc/httpd/nwp500.htpasswd bob    # remove bob
```

**Use `-c` only the first time.** It erases the file and starts over. No reload is
needed after these commands.

Apache does not limit password guesses. Use long passwords. `fail2ban` (from
EPEL, not from Red Hat) can block repeated failures.

## Recipe 2: password

**What it does:** asks everyone for a name and password, at home too. HTTPS only.

Do [the two steps above](#before-any-password-https-and-a-password-file) first.
Then put this in `/etc/httpd/conf.d/zz-nwp500-access.conf`:

```apache
<Location "/nwp500/">
    SSLRequireSSL
    AuthType Basic
    AuthName "Water heater"
    AuthUserFile "/etc/httpd/nwp500.htpasswd"
    Require valid-user

    # Do not pass the password on to the service behind Apache.
    RequestHeader unset Authorization
</Location>
```

`SSLRequireSSL` refuses plain HTTP with 403, before any password is asked for.

[Apply it](#apply-a-change), then check:

```sh
curl -sk -o /dev/null -w '%{http_code}\n' https://your-server/nwp500/healthz
curl -sk -o /dev/null -w '%{http_code}\n' -u alice https://your-server/nwp500/healthz
curl -s  -o /dev/null -w '%{http_code}\n' http://your-server/nwp500/healthz
```

Expected: `401` without a password, `200` with the right one, `403` over plain
HTTP. `-u alice` makes `curl` ask for the password, so it stays out of your
command history.

### Send plain HTTP to HTTPS (optional)

Instead of a 403, visitors can be moved to HTTPS. Add these lines at the **top**
of the same file, outside the `<Location>` block:

```apache
RewriteEngine On
RewriteCond "%{HTTPS}" "!=on"
RewriteRule "^/nwp500(/.*)?$" "https://%{HTTP_HOST}/nwp500/" [R=301,L]
```

Apply it. The plain HTTP check now gives `301`. If your site has its own
`<VirtualHost *:80>`, put these three lines inside it instead.

Do not use `Redirect` inside the `<Location>` block for this. Apache would ask
for the password over plain HTTP before redirecting.

## Recipe 3: password OR home network

**What it does:** devices at home get in with no password, over HTTP or HTTPS.
Everyone else needs HTTPS and a password.

Do [HTTPS and the password file](#before-any-password-https-and-a-password-file)
first. Change the home range if yours differs.

```apache
<Location "/nwp500/">
    AuthType Basic
    AuthName "Water heater"
    AuthUserFile "/etc/httpd/nwp500.htpasswd"
    <RequireAny>
        Require local
        Require ip 192.168.1.0/24
        <RequireAll>
            Require ssl
            Require valid-user
        </RequireAll>
    </RequireAny>

    RequestHeader unset Authorization
</Location>
```

Do **not** add `SSLRequireSSL` or the redirect here. Both would force HTTPS on
home devices too.

[Apply it](#apply-a-change), then check:

```sh
# At home: 200
curl -s  -o /dev/null -w '%{http_code}\n' http://your-server/nwp500/healthz
# Away, plain HTTP: 403, and no password is asked for
curl -s  -o /dev/null -w '%{http_code}\n' http://your-server/nwp500/healthz
# Away, HTTPS: 401, then 200 with the password
curl -sk -o /dev/null -w '%{http_code}\n' https://your-server/nwp500/healthz
curl -sk -o /dev/null -w '%{http_code}\n' -u alice https://your-server/nwp500/healthz
```

Away from home, type `https://` yourself or bookmark it.

This recipe trusts your home address range. Behind a proxy or tunnel, do not use
it as written: see [Recipe 7](#recipe-7-behind-a-proxy-or-tunnel).

## Recipe 4: password AND home network

**What it does:** you must be at home and know the password. HTTPS only.

Do [HTTPS and the password file](#before-any-password-https-and-a-password-file)
first.

```apache
<Location "/nwp500/">
    SSLRequireSSL
    AuthType Basic
    AuthName "Water heater"
    AuthUserFile "/etc/httpd/nwp500.htpasswd"
    <RequireAll>
        <RequireAny>
            Require local
            Require ip 192.168.1.0/24
        </RequireAny>
        Require valid-user
    </RequireAll>

    RequestHeader unset Authorization
</Location>
```

[Apply it](#apply-a-change), then check:

```sh
curl -sk -o /dev/null -w '%{http_code}\n' -u alice https://your-server/nwp500/healthz
```

Expected: `200` at home, `403` away from home even with the right password. At
home without a password: `401`.

## Recipe 5: LDAP or Active Directory (outline)

**This is an outline to adapt. It passes Apache's syntax check but has not been
tried against a real directory.**

```sh
sudo dnf install mod_ssl mod_ldap
sudo systemctl restart httpd
```

Both packages come from the Red Hat AppStream repository.

```apache
<Location "/nwp500/">
    SSLRequireSSL
    AuthType Basic
    AuthName "Water heater"
    AuthBasicProvider ldap
    AuthLDAPURL "ldaps://dc.example.com:636/DC=example,DC=com?sAMAccountName?sub?(objectClass=user)"
    AuthLDAPBindDN "CN=apache-reader,OU=Service,DC=example,DC=com"
    AuthLDAPBindPassword "change-me"
    Require ldap-group CN=Home,OU=Groups,DC=example,DC=com

    RequestHeader unset Authorization
</Location>
```

- The file now holds a password. Run
  `sudo chmod 600 /etc/httpd/conf.d/zz-nwp500-access.conf`.
- For a directory other than Active Directory, `sAMAccountName` is usually `uid`.
- If the directory uses your own certificate authority, add this line outside the
  block: `LDAPTrustedGlobalCert CA_BASE64 /etc/pki/tls/certs/your-ca.pem`
- SELinux blocks Apache from the directory by default. If the log shows a denial,
  run `sudo setsebool -P httpd_can_connect_ldap on`.

Check: `401` without a password, `200` with a group member's, `401` for others.

## Recipe 6: single sign-on with OpenID Connect (outline)

**This is an outline to adapt. It passes Apache's syntax check but has not been
tried against a real provider.**

```sh
sudo dnf install mod_ssl mod_auth_openidc
sudo systemctl restart httpd
```

Both packages come from the Red Hat AppStream repository. At your provider,
register an application with this redirect address:
`https://your-server.example.com/nwp500/redirect_uri`

```apache
OIDCProviderMetadataURL "https://login.example.com/.well-known/openid-configuration"
OIDCClientID "your-client-id"
OIDCClientSecret "your-client-secret"
OIDCRedirectURI "https://your-server.example.com/nwp500/redirect_uri"
OIDCCryptoPassphrase "a-long-random-string-you-make-up"
OIDCScope "openid email"

<Location "/nwp500/">
    SSLRequireSSL
    AuthType openid-connect
    Require claim email:alice@example.com
    Require claim email:bob@example.com
</Location>
```

- The file holds secrets. Run
  `sudo chmod 600 /etc/httpd/conf.d/zz-nwp500-access.conf`.
- **List the people.** With a public provider, `Require valid-user` lets in anyone
  who has an account there.
- **Open the page by the same name as in the redirect address.** By IP address or
  another name you get a 500 error, and the log says the hostname `does not
  match`.
- Apache must reach the provider. If the log shows a SELinux denial, run
  `sudo setsebool -P httpd_can_network_relay on` (see
  [503](#503-service-unavailable)).
- When a sign-in expires, the open page stops updating. Reload it.

Check: `curl` without signing in gives `302` to your provider, not `200`.

## Recipe 7: behind a proxy or tunnel

**Read this if anything sits in front of this Apache**: a reverse proxy, a load
balancer, a router that proxies web traffic, or a tunnel such as Cloudflare
Tunnel or `ssh -R`.

Apache then sees the proxy's address for every visitor. A proxy at home has a
private address. A tunnel program on the server looks like the server itself. In
both cases the default rules **let the whole internet in**.

You have two fixes. A password ([Recipe 2](#recipe-2-password)) is the simplest
and works with any proxy. The proxy must then connect to Apache with `https://`,
or `SSLRequireSSL` refuses everything.

The other fix keeps address rules. **What it does:** Apache reads the visitor's
real address from the `X-Forwarded-For` header, but only believes your proxy.

First find the proxy's address. Open the page through the proxy, then run:

```sh
sudo tail -n 3 /var/log/httpd/access_log /var/log/httpd/ssl_access_log
```

The first item on each line is the address. Use it in both places below, instead
of `192.168.1.5`:

```apache
RemoteIPHeader X-Forwarded-For
RemoteIPInternalProxy 192.168.1.5

<Location "/nwp500/">
    <RequireAll>
        <RequireAny>
            Require local
            Require ip 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7 fe80::/10
        </RequireAny>
        # If the proxy sends no visitor address, refuse instead of trusting it.
        Require not ip 192.168.1.5
    </RequireAll>
</Location>
```

If the proxy or tunnel runs **on the server itself**, the address is `127.0.0.1`
or `::1`. Use these lines:

```apache
RemoteIPHeader X-Forwarded-For
RemoteIPInternalProxy 127.0.0.1 ::1

<Location "/nwp500/">
    <RequireAll>
        <RequireAny>
            Require local
            Require ip 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7 fe80::/10
        </RequireAny>
        Require not ip 127.0.0.1 ::1
    </RequireAll>
</Location>
```

With this second form, `curl http://127.0.0.1/nwp500/healthz` on the server
gives 403. That is expected.

Good to know:

- The two `RemoteIP` lines apply to every site on this Apache.
- Never list an address range that visitors can use. Anyone listed can claim to
  be anyone.
- Point the proxy or tunnel at Apache, never straight at port 8009. Port 8009 has
  no access control at all.
- If your proxy passes raw connections and adds no header, everyone gets 403.
  Use a password instead.

[Apply it](#apply-a-change), then check **through the proxy**:

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://your-public-name/nwp500/healthz
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Forwarded-For: 192.168.1.10' https://your-public-name/nwp500/healthz
```

Run both from **outside**, for example on mobile data. Both must print `403`.
The second one pretends to be a home device. If either prints `200`, take the
page offline until fixed. From home, straight to the server, expect `200`.

## Recipe 8: inside a website you already have

If your server already has an HTTPS site, the page usually works inside it with
no change, and your rules apply there too. Check these three things in the
site's configuration:

| The site has | What happens | What to do |
|---|---|---|
| `Require` lines in `<Location "/">` | They replace the water heater rules, and may open the page to everyone | Add the block below |
| `ProxyPass` inside `<Location "/">` | The site takes the request first | Add the block below |
| A catch-all `RewriteRule ... [P]` | The site takes the request first | Add the [rewrite line](#a-site-that-forwards-everything) |

**What this does:** gives the page its own block inside that site. Add it inside
the site's `<VirtualHost>`, **after** the site's own `<Location>` and `ProxyPass`
lines:

```apache
<Location "/nwp500/">
    ProxyPass "http://127.0.0.1:8009/"
    ProxyPassReverse "http://127.0.0.1:8009/"
    ProxyPreserveHost Off
    RequestHeader unset Authorization
    <RequireAny>
        Require local
        Require ip 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7 fe80::/10
    </RequireAny>
</Location>
```

**Inside that site, these `Require` lines are the ones that count.** They override
`zz-nwp500-access.conf`. If you use a password recipe, copy its lines into this
block, keeping the two `ProxyPass` lines.

### A site that forwards everything

A plain `ProxyPass "/" ...` line does not take over `/nwp500/`. Only the address
without the final slash, `/nwp500`, goes to the site. To fix that, add this line
**above** the site's `ProxyPass "/"` line:

```apache
ProxyPassMatch "^/nwp500$" "!"
```

A catch-all `RewriteRule` with `[P]` does take over. The block above does not
help. Add this line **above** the catch-all rule:

```apache
RewriteRule "^/nwp500(/|$)" "-" [L]
```

[Apply it](#apply-a-change), then check the site's own name, from home and from
outside:

```sh
curl -sk -o /dev/null -w '%{http_code}\n' https://your-site/nwp500/healthz
```

Expected: `200` from home, `403` from outside.

## What these rules do not cover

- **Accounts on the server.** Anyone with a login on the server can open
  `http://127.0.0.1:8009/` directly, with no password. So can any program running
  there. Do not give accounts to people who should not see the data.
- **The `listen` setting.** Leave `listen = "127.0.0.1"` in
  `/etc/nwp500/config.toml`. On Linux there is a second safeguard: the
  `nwp500-web` service only accepts connections from the server itself. So
  changing `listen` does not open the page to other computers. It cannot help
  them, and another value can stop Apache from reaching the service. Check with
  `sudo ss -ltnp | grep 8009`. It should show `127.0.0.1:8009` only. A Mac has
  no such safeguard: see [On a Mac](#on-a-mac).
- **The firewall.** Do not open port 8009. Open only `http` or `https`.
- **The server.** These rules do not protect the database file or your Navien
  login. File permissions do that.

## On a Mac

There is no Apache and no password on a Mac.

By default only that Mac can open the page, at `http://localhost:8009/`. Leave it
that way if you can.

To open it to your network, edit
`~/Library/Application Support/nwp500/config.toml`, set this, and save:

```toml
listen = "0.0.0.0"
```

Then restart the web service:

```sh
launchctl kickstart -k "gui/$(id -u)/com.nwp500.web"
```

**Everyone on that network can then see the page**: guests, and strangers too if
you take a laptop to a café. There is no HTTPS. Never forward port 8009 from your
router. To undo it, set `listen = "127.0.0.1"` and restart again.

## Undo a lockout

You cannot lock yourself out of the server with these files. SSH is not affected.
On the server:

```sh
sudo mv /etc/httpd/conf.d/zz-nwp500-access.conf /root/zz-nwp500-access.conf.off
sudo httpd -t && sudo systemctl reload httpd
```

You are back on [the default](#the-default). If you used Recipe 7 because of a
proxy or tunnel, **stop the proxy or tunnel first**, or the default lets everyone
in.

If you added a block inside a website (Recipe 8), remove it there. If you edited
`nwp500.conf` itself, restore it:

```sh
sudo mv /etc/httpd/conf.d/nwp500.conf /root/nwp500.conf.old
sudo dnf reinstall nwp500-monitor
sudo systemctl reload httpd
```

(If you installed with `install.sh`, run it again instead of `dnf reinstall`.)

Forgot a password? Set a new one with
`sudo htpasswd -B /etc/httpd/nwp500.htpasswd alice`.

## Troubleshooting

### Where the logs are

| File | What is in it |
|---|---|
| `/var/log/httpd/error_log` | Problems, over HTTP |
| `/var/log/httpd/ssl_error_log` | Problems, over HTTPS |
| `/var/log/httpd/access_log`, `ssl_access_log` | Every request, with address and status code |
| `journalctl -u nwp500-web` | The web service |
| `journalctl -u nwp500-collector` | The collector |

```sh
sudo tail -n 30 /var/log/httpd/error_log /var/log/httpd/ssl_error_log
```

### 401 Unauthorized

A password is needed or was wrong. The log says `Password Mismatch` or
`user alice not found`. Set the password again with `htpasswd -B` (no `-c`).

A 500 error instead, with `Could not open password file` in the log, means Apache
cannot read the file. Repeat the `chown`, `chmod` and `restorecon` steps.

### 403 Forbidden

Apache refused the request. The log line names why, often
`AH01630: client denied by server configuration`, and shows the address it saw.

- Is that address in your `Require ip` lines? Home devices may use public IPv6.
- Does your recipe need `https://`?
- Is your file name after `nwp500.conf` in the alphabet?
- Behind a proxy? See [Recipe 7](#recipe-7-behind-a-proxy-or-tunnel).

### 503 Service Unavailable

Apache allowed you in but got no good answer from the service on port 8009. Look
at the log:

- `(111)Connection refused: AH00957`: the service is not running. Run
  `sudo systemctl status nwp500-web`.
- `(13)Permission denied: AH00957`: SELinux blocked Apache. See below.
- Nothing from Apache: the service answered 503 itself, because the database is
  not ready. Run `sudo nwp500 status`.

**SELinux.** Red Hat's standard policy does not let Apache connect to other
services, including this one on port 8009. On a server with SELinux on,
`sudo nwp500 setup` says so and asks to turn on `httpd_can_network_relay`
(`--yes` accepts). If you said no, or see the "Permission denied" line, confirm
it:

```sh
getenforce
sudo ausearch -m avc -c httpd -ts recent
```

If the output shows `denied { name_connect }` with `dest=8009`, run:

```sh
sudo setsebool -P httpd_can_network_relay on
```

This lets Apache connect to web and proxy ports, on this computer and others.
It is narrower than `httpd_can_network_connect`, which allows every port. Keep
SELinux on.

### A note about `nwp500 setup`

Setup tests `http://127.0.0.1/nwp500/healthz` without a password. After Recipe 2,
4, 5 or 6, or the server-itself form of Recipe 7, it gets 401 or 403. It then
says that Apache's access rules answered. That is your rule working, but it also
means setup could not check the page itself.
