# Install on Red Hat

For Red Hat 9 and 10, and Rocky, Alma and CentOS Stream. Processors: x86_64 and aarch64.

## Before you start

You need:

- an account that can use `sudo`
- your Navien account email and password
- an internet connection from the server to Red Hat's package servers, `pypi.org`, `files.pythonhosted.org`, `github.com` and Navien

Choose one way to install: the install script or the RPM package. Do not use both. Each refuses to install over the other.

## Option 1: the install script

Copy the project folder to the server, go into it, and run:

```bash
sudo ./install.sh
```

The script installs Apache and a few small tools, creates a user called `nwp500`, copies the program, and then runs setup (see [What setup does](#what-setup-does)).

Other choices:

| Option | What it does |
|---|---|
| `--no-setup` | Only copy the files. Run `sudo nwp500 setup` later. |
| `--login-file FILE` | Read the Navien login from a file instead of asking. |
| `--yes` | Accept the default answer to every question. |
| `--force` | Install on a system that is not supported. |

A login file holds two lines:

```toml
email = "you@example.com"
password = "your-password"
```

Only you should be able to read it (`chmod 600`). Delete it after setup.

## Option 2: the RPM package

### Build it

On a Red Hat machine, in the project folder:

```bash
sudo dnf install rpm-build systemd-rpm-macros
```

```bash
packaging/build-rpm.sh
```

The package appears in the `dist` folder, named like `nwp500-monitor-0.10.0-1.noarch.rpm`.

On a computer with Docker you can build it in a Red Hat container instead:

```bash
packaging/build-rpm.sh --container
```

The script runs the `docker` command. With Podman you would need something that provides that command, such as the `podman-docker` package. Building with Podman has not been tested.

### Install it

```bash
sudo dnf install ./dist/nwp500-monitor-0.10.0-1.noarch.rpm
```

```bash
sudo nwp500 setup
```

Installing the package downloads no Python libraries. Setup does that.

## Keep Apache if you remove this later

The package depends on Apache. If Apache was installed only because of this package, removing the package can remove Apache too. This happened in testing. If you use Apache, or plan to, run:

```bash
sudo dnf mark install httpd
```

## What setup does

1. Builds a private Python environment in `/opt/nwp500`. It uses `python3.14` from `dnf` if your release has it. Otherwise it downloads a private copy. The system Python is not changed.
2. Asks for your Navien email and password. The password is not shown as you type.
3. Signs in to check them, and reads one status from the heater. If you have several heaters, it asks which one to record.
4. Saves the login.
5. Asks for your [time zone](configure.md#the-settings-file). Scroll the list or type a city name, then press Enter.
6. Starts the services.
7. Asks before starting Apache if it is not running, then checks that the page answers.

If Navien rejects the password twice, setup stops so that your account is not locked. It is safe to run setup again:

```bash
sudo nwp500 setup
```

## Check that it works

```bash
sudo nwp500 status
```

It should show a growing number of readings and an age of under a minute or two.

## Open the page

Go to `http://your-server/nwp500/`, replacing `your-server` with the server's name or address.

By default only the server itself and devices with private (home or office) network addresses can open it, with no password. To change that, see [Who can open the page](access-control.md).

## Open the firewall

Setup does not change the firewall. To let other devices reach Apache:

```bash
sudo firewall-cmd --permanent --add-service=http
```

```bash
sudo firewall-cmd --reload
```

This opens every site on this Apache, not only this page. Never open port 8009.

## If SELinux blocks Apache

SELinux stops Apache from reaching the web service until one setting is on. Setup asks to turn on `httpd_can_network_relay` (`--yes` accepts); it lets Apache connect to web-type ports. If you say no, you get a "503 Service Unavailable" page. See [503 Service Unavailable](access-control.md#503-service-unavailable). Keep SELinux on. This has not been tested on a real enforcing server.

## HTTPS

The default is plain HTTP. If your server already sends HTTP visitors to HTTPS, setup prints the `https://` address to open, but does not check the page over HTTPS. To set HTTPS up, see [Turn on HTTPS](access-control.md#turn-on-https). Do this before you add any password.

## Where the guides are after install

`/usr/share/doc/nwp500-monitor/`
