# Troubleshooting

On Red Hat, put `sudo` in front of `nwp500` commands. On a Mac, do not.

## Start here

Red Hat:

```bash
sudo nwp500 status
```

Mac:

```bash
nwp500 status
```

It shows where the database is, its size, how long readings are kept, the number of readings, the first and last one, and the age of the last one. It reports a problem if there are no readings or the last is more than 15 minutes old.

"No database yet" means the collector has never run. Run setup.

## No new readings

Look at the collector's log. Red Hat:

```bash
sudo journalctl -u nwp500-collector -n 50
```

Mac:

```bash
tail -n 50 "$HOME/Library/Logs/nwp500/collector.log"
```

| Log says | What to do |
|---|---|
| `Navien rejected the email or password` or `rejected this login earlier` | See [Login rejected](#login-rejected). |
| `No heater on this account matches the 'device' setting` | Fix or remove the `device` line in the settings, then restart. |
| `Connection failed` or `No reading for ... seconds; reconnecting` | It retries by itself, up to every 5 minutes. Check the internet connection, that the heater is online in Navien's app, and whether Navien's service is working. |
| `Database not writable` | Check free disk space with `df -h`. |
| Nothing recent | Check that the collector is running (below). |

Is it running? Red Hat:

```bash
systemctl status nwp500-collector
```

Mac:

```bash
launchctl print "gui/$(id -u)/com.nwp500.collector" | grep state
```

To start it again on Red Hat:

```bash
sudo systemctl restart nwp500-collector
```

On a Mac:

```bash
launchctl kickstart -k "gui/$(id -u)/com.nwp500.collector"
```

If the service will not start and the log mentions a setting, fix that line in [the settings file](configure.md#the-settings-file). If it says Python or a library is missing, run setup again while online.

On a Mac, if the jobs stopped working after `brew uninstall`, see [If you ran brew uninstall first](upgrade-and-remove.md#if-you-ran-brew-uninstall-first).

## Login rejected

The collector stops trying, so that Navien does not lock your account. Check that the password works in Navien's own app, then on Red Hat:

```bash
sudo nwp500 login
```

On a Mac:

```bash
nwp500 login
```

This tests the login, saves it and restarts the collector. Restarting the service alone does not help: a rejected login is not retried for 6 hours.

## The page shows an error

### 403 Forbidden

Apache refused your device. By default only private network addresses are allowed. See [403 Forbidden](access-control.md#403-forbidden).

### 503 Service Unavailable

Ask the web service directly, on the server:

```bash
curl -i http://127.0.0.1:8009/healthz
```

| Result | Meaning |
|---|---|
| `ok` | The service works. Apache cannot reach it, often because of SELinux. |
| `503` and "database is not ready" | The collector has not created the database. Check the collector. |
| `Connection refused` | The web service is not running. |

For the web service's log:

```bash
sudo journalctl -u nwp500-web -n 50
```

For SELinux, see [503 Service Unavailable](access-control.md#503-service-unavailable).

### 404 Not Found

- Use the address `/nwp500/`.
- Another website on the same Apache may take the request first. See [inside a website you already have](access-control.md#recipe-8-inside-a-website-you-already-have).
- A missing `schedule.json` or `heater.json` in the browser's developer tools is normal until the heater's schedule or model has been saved.

### The page will not load at all

On Red Hat, check that Apache is running and that the firewall lets you in (see [Open the firewall](install-redhat.md#open-the-firewall)):

```bash
systemctl status httpd
```

On a Mac, check the web page's log. From another device, see [Open the page to your home network](install-macos.md#open-the-page-to-your-home-network).

```bash
tail -n 30 "$HOME/Library/Logs/nwp500/web.log"
```

If the log says the address is already in use, another program has port 8009. Change the [port](configure.md#changing-the-port).

## Gaps in the charts

A gap means nothing was recorded then. Common causes:

- The Mac was asleep, shut down or you were logged out.
- The internet, Navien's service or the heater's Wi-Fi was down.
- The computer was restarting.

Missed readings cannot be fetched later.

## The database is large

A reading takes about 363 bytes. At one every 30 seconds, a year is about 380 MB. To make it smaller, lower `retention_days`. Check first, then delete now instead of waiting:

```bash
sudo nwp500 prune --dry-run
```

```bash
sudo nwp500 prune
```

On a Mac, leave out `sudo`. Deleted readings cannot be recovered without a backup.

## Where the logs are

| Part | Red Hat | macOS, in `~/Library/Logs/nwp500/` |
|---|---|---|
| Collector | `journalctl -u nwp500-collector` | `collector.log` |
| Web service | `journalctl -u nwp500-web` | `web.log` |
| Daily clean-up | `journalctl -u nwp500-prune` | `prune.log` |
| Building Python | `journalctl -u nwp500-env` | in the log of the job that started it |
| Apache | `/var/log/httpd/error_log` | not used |

On a Mac, a file ending `.log.1` holds older lines, and `.err` files hold errors from starting a job.

## Asking for help

Include:

- your system and version (`cat /etc/redhat-release`, or `sw_vers`) and processor (`uname -m`)
- how you installed: script, RPM or Homebrew
- the program version (`nwp500 --version`)
- the output of `nwp500 status`
- the last 30 to 50 log lines
- what you did, what you expected and what happened

Leave out:

- `credentials.toml`, your password and your email
- `tokens.json`
- the database and CSV files, which show when you are at home
- the heater's MAC address, from the `device` line in the settings
- the heater's serial number, from the page's Settings tab (also when you post a screenshot)
- your public address and server name, including in Apache logs

The program keeps the login and tokens out of its own log messages, but read what you send before you send it.
