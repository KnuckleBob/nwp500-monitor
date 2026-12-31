# Settings and files

## The settings file

| System | File |
|---|---|
| Red Hat | `/etc/nwp500/config.toml` |
| macOS | `~/Library/Application Support/nwp500/config.toml` |

Edit it on Red Hat:

```bash
sudo nano /etc/nwp500/config.toml
```

Edit it on a Mac:

```bash
nano "$HOME/Library/Application Support/nwp500/config.toml"
```

A line starting with `#` is ignored, and the default is used. Remove the `#` to change a setting. Put text in quotes. Write numbers without quotes. A misspelled setting name is an error.

| Setting | Default | Allowed | Meaning |
|---|---|---|---|
| `retention_days` | `365` | 0 to 36500 | Days of readings to keep. 0 keeps everything. |
| `poll_seconds` | `30` | 15 to 240 | Seconds between readings. |
| `timezone` | the computer's own | a name such as `"America/Chicago"` | Decides where each day starts and ends. |
| `device` | first heater on the account | the heater's name or MAC address | Which heater to record. |
| `listen` | `"127.0.0.1"` | an address | Where the web service listens. |
| `port` | `8009` | 1 to 65535 | The web service's port. |

Notes:

- **`poll_seconds`:** 240 is the most allowed. The page counts no time across a silence of 5 minutes or more, so slower polling would leave gaps in the charts and make the totals wrong. The heater may also send extra readings when it changes what it is doing.
- **`device`:** setup fills this in with the MAC address if your account has several heaters. The page shows one heater.
- **`listen`:** on Red Hat, leave it alone. Apache is what other computers talk to, and the service is set up to refuse other computers. On a Mac, see [Open the page to your home network](install-macos.md#open-the-page-to-your-home-network).
- **`timezone`:** `nwp500 setup` shows a list to choose from. Scroll with the arrow and page keys, or type part of a city name. Press Enter to choose, or Esc to keep the current setting. To set it without the list, run `nwp500 setup --timezone America/Chicago` (`system` means the same as the computer; on Red Hat, use `sudo`). If the computer's zone cannot be worked out, `UTC` is used. Readings are stored in UTC, so a change only regroups them into days; old CSV logs keep the times worked out when you imported them.

## Restart after a change

Red Hat:

```bash
sudo systemctl restart nwp500-collector nwp500-web
```

Mac:

```bash
launchctl kickstart -k "gui/$(id -u)/com.nwp500.collector"
```

```bash
launchctl kickstart -k "gui/$(id -u)/com.nwp500.web"
```

The clean-up reads the settings each time it runs, so it needs no restart.

## Changing the port

On Red Hat, Apache also has the port number. Change it in **both** places. After changing `port`, edit the two `ProxyPass` lines:

```bash
sudo nano /etc/httpd/conf.d/nwp500.conf
```

```bash
sudo httpd -t && sudo systemctl reload httpd
```

If you added your own block for this page in another website's settings, change the port there too. SELinux may also need to allow the new port.

## How long readings are kept

`retention_days = 30` keeps today and the 29 days before it. Older readings are deleted:

- Red Hat: once a day, between 3 and 5 in the morning. A missed run happens at the next start.
- Mac: daily at 3:17, and each time you log in.

Deleted readings are gone unless you have a backup. Before you lower the number, save the setting, then check what would be deleted. On Red Hat:

```bash
sudo nwp500 prune --dry-run
```

On a Mac:

```bash
nwp500 prune --dry-run
```

It prints how many readings would go and the first day that stays. It deletes nothing.

A reading takes about 363 bytes. At one every 30 seconds, a year is about 380 MB.

## Your Navien login

| System | File | Who can read it |
|---|---|---|
| Red Hat | `/etc/nwp500/credentials.toml` | the administrator (root) only |
| macOS | `~/Library/Application Support/nwp500/credentials.toml` | your user account only |

The password is stored as **plain text**. It is protected by file permissions, not encrypted. An administrator of the computer, or anyone who can read its disk or your backups of this file, can read it. Use a password you do not use anywhere else.

To change it, do not edit the file. On Red Hat:

```bash
sudo nwp500 login
```

On a Mac:

```bash
nwp500 login
```

This tests the new login, saves it and restarts the collector. If a program other than you changes the file so that other users can read it, the program refuses to use it.

The collector also keeps sign-in tokens in `tokens.json` next to the database, readable only by its owner.

## Where the files are

| What | Red Hat | macOS |
|---|---|---|
| Settings and login | `/etc/nwp500/` | `~/Library/Application Support/nwp500/` |
| Database `nwp500.db` | `/var/lib/nwp500/` | `~/Library/Application Support/nwp500/` |
| Program | `/usr/lib/nwp500/` | `~/Library/Application Support/nwp500/app/`, or with Homebrew `$(brew --prefix)/opt/nwp500-monitor/libexec/` |
| Python and libraries | `/opt/nwp500/` | `~/Library/Application Support/nwp500/env/` |
| Command | `/usr/bin/nwp500` | `~/.local/bin/nwp500`, or with Homebrew `$(brew --prefix)/bin/nwp500` |
| Services | `nwp500-collector`, `nwp500-web`, `nwp500-env`, `nwp500-prune.timer` | `~/Library/LaunchAgents/com.nwp500.*.plist` |
| Logs | the system journal | `~/Library/Logs/nwp500/` |
| Apache | `/etc/httpd/conf.d/nwp500.conf` | not used |

## The Settings tab

Settings you make on the page's **Settings** tab are saved in your browser, not on the server.

### Your heater

The top of the tab shows the heater's model, tank size and controller serial number, as the heater reports them to Navien's service. The collector asks when it connects, then once a day. Until then the page says "Not reported yet". The serial number is that of the heater's control board. It may differ from the number on the heater's label.

### Advice

The **Advice** tab uses the low water line, the weekend days and the hot water use settings. Its goal and household notes are saved in your browser with the other settings. See [How the advice works](advice.md).

### Temperature unit

Under **Charts**, choose °F or °C. °F is the default. It changes only how this page shows temperatures and reads the figures you type. It does not change your other settings, any result, or the heater's own display.

### Weekdays and weekend

Pick the days that count as your weekend, or days off. The others are weekdays. Saturday and Sunday are the weekend to begin with. **Typical day** on the History tab can show all days, weekdays or the weekend, when the dates chosen hold both kinds. The Advice tab uses the same days for your usual hot water times. If you pick no day, or all seven, there is nothing to split. The usual schedule that the page works out from the log, when the heater reports none, still treats Monday to Friday alike and Saturday and Sunday alike.

### Recirculation pump (optional)

Use this only if you have a separate, external hot water recirculation pump. It is not the heater's heat pump. The heater cannot see such a pump, so add the times it runs. The charts then shade those hours, and the usual drop in tank temperature when the pump starts is not counted as hot water use. You can set the size of that drop under **Hot water use detection**. A run that ends after midnight belongs to the day it starts, and a run with no days picked is off. With no external pump, add nothing.

No runs are set to begin with. A browser that already has saved settings keeps its runs.

### Hot water estimates

The tables of hot water uses show about how many gallons each use took and its average flow. These are estimates, worked out from the tank's two temperature sensors. They are of the hot water leaving the tank, not the flow at the tap, where cold water is mixed in.

- **Cold water temperature:** the water coming into the heater, 55°F to begin with (33 to 80°F). Measure a cold tap after running it for a minute. It changes with the seasons.
- **Tank size:** the size the heater reports. Enter another if it is wrong, or if none is reported (20 to 200 gallons). Clear the field to go back to the reported size. Without a size, no gallons are shown.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/estimates-dark.png">
  <img src="images/estimates-light.png" width="440" alt="Hot water estimates in the Settings tab: cold water temperature, tank size, and calibration with a known amount">
</picture>

To calibrate with a known amount:

1. Choose a time when nothing else uses hot water, any recirculation pump is off, and the heater is not heating if possible.
2. Run only hot water, at least 15 gallons, without a break. Measure it with a bucket or your water meter.
3. Wait 10 minutes, then pick that use under **Calibrate with a known amount**, enter the gallons and select **Add measurement**.

If a mixing valve at the heater blends in cold water, you measure the blended water, and the estimates will then be of that.

The estimates are then raised or lowered to match, by no more than double or half. A measurement more than twice or less than half its estimate is refused. Up to 10 are kept, and you can remove any of them. The uses offered are from the newest 14 logged days.
