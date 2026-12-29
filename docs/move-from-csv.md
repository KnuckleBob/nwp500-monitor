# Move from the older CSV setup

This is for a server that already runs the older setup: a logger that writes CSV files, the `web-days` service, the log rotation rule `/etc/logrotate.d/nwp500`, and a page at `/heater/`.

The plan: install the new one beside the old one, copy the old readings in, compare, then stop the old parts. **Delete nothing.**

## 1. Find the old parts

Your names may differ. Write down what you find.

```bash
sudo cat /etc/logrotate.d/nwp500
```

This shows where the CSV log is. Then look for the logger and other jobs:

```bash
systemctl list-units --all | grep -iE 'nwp|navien|heater|web-days'
```

```bash
sudo crontab -l; crontab -l
```

```bash
systemctl list-timers --all
```

```bash
sudo grep -rniE 'nwp|navien|heater' /etc/cron.d /etc/httpd/conf.d
```

## 2. Install beside it

Follow [Install on Red Hat](install-redhat.md). The new page is at `/nwp500/`, so the old page keeps working. The old logger keeps running for now.

For a while two programs sign in to your Navien account. This has not been tried with a real account.

## 3. Check two settings before importing

**Retention comes first.** By default, readings older than 365 days are deleted at the next daily clean-up, including ones you just imported. If your old logs go back further, edit the settings now:

```bash
sudo nano /etc/nwp500/config.toml
```

Set `retention_days = 0` to keep everything, or a number of days that is large enough.

**Time zone.** The old logs have local times with no time zone. They are read using the `timezone` setting, or the server's zone if it is not set. Check that the server's zone is the one the old logger used:

```bash
timedatectl
```

If not, set `timezone` in the same file. After a change, restart:

```bash
sudo systemctl restart nwp500-collector nwp500-web
```

## 4. Back up, then import

A backup lets you undo a wrong import:

```bash
sudo nwp500 backup /root/nwp500-before-import.db
```

Import the current log, the rotated files and any backup copies. Replace `/path/to` with the folder from step 1:

```bash
sudo sh -c 'nwp500 import /path/to/live*.csv*'
```

Add other files by name, one after another:

```bash
sudo nwp500 import /path/to/backup.csv /path/to/older.csv.gz
```

Plain and `.gz` files both work, with or without a heading row. Temperatures logged in °C are converted to °F. The command reports how many readings were added, how many were already there, and how many lines it could not read. Running it again adds nothing twice. It warns if readings are older than `retention_days`.

With one heater, do not use `--device`. With several heaters, add `--device` followed by the MAC address written exactly as on the `device` line of the settings file.

## 5. Compare

```bash
sudo nwp500 status
```

Check that "First" matches the start of your old logs. Then open `/heater/` and `/nwp500/` side by side and compare a few days, including the oldest.

Days when both loggers ran have readings from both, so there are about twice as many. The charts should look the same. Exact counts of hot water use may differ a little.

Give it at least a day.

### Your page settings

Settings you changed on the page (now on its **Settings** tab) are saved in your browser, per site address. The new page uses the same storage name as the old one. So if you open `/nwp500/` with the same `http` or `https`, server name and port as `/heater/`, your settings are there. A different name or address starts fresh.

## 6. Stop the old parts

Do this only when you are happy.

Stop the old page service:

```bash
sudo systemctl disable --now web-days
```

Stop the old logger. If it is a service or timer, use its name from step 1 in place of `OLD-LOGGER`:

```bash
sudo systemctl disable --now OLD-LOGGER
```

If it runs from cron, put `#` in front of its line with `sudo crontab -e` or `crontab -e`.

Move the rotation rule out of the way:

```bash
sudo mv /etc/logrotate.d/nwp500 /root/logrotate-nwp500.off
```

The `/heater/` page still opens, but it no longer updates. Leave the old files, scripts and logs where they are.

## 7. Import the last old readings

The new collector has been recording all along, so this step is only needed for any time it was down. Running the import from step 4 again is safe.

## If you need to go back

Start the old services again and move the rule back:

```bash
sudo mv /root/logrotate-nwp500.off /etc/logrotate.d/nwp500
```

```bash
sudo systemctl enable --now web-days
```
