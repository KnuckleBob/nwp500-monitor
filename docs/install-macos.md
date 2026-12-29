# Install on macOS

For macOS 26 (Intel or Apple silicon) and macOS 27 (Apple silicon). You do not need Apache. Homebrew is optional. This program needs no administrator password.

A complete Mac install has not been tested on Apple silicon or macOS 27. See [What has been tested](../README.md#what-has-been-tested).

## Install

Choose one way. Do not use both at once.

### With Homebrew

You need [Homebrew](https://brew.sh). Run these **without** `sudo`:

```bash
brew install KnuckleBob/tap/nwp500-monitor
```

```bash
nwp500 setup
```

Typing the full name tells Homebrew to trust this one formula, not everything in that collection.

Homebrew only copies the program's files. `nwp500 setup` does the rest, as described under [What setup does](#what-setup-does).

If you used `install.sh` before, run Homebrew's command by its full path the first time:

```bash
"$(brew --prefix)/bin/nwp500" setup
```

Setup then removes the old copy of the program. Your login, settings and readings stay.

### With install.sh

Copy the project folder to the Mac. Open Terminal, go into the folder, and run this **without** `sudo`:

```bash
./install.sh
```

The script copies the program into your user account and runs setup.

## What setup does

Setup:

1. Downloads Python 3.14 and the libraries into a private folder. Your Mac's Python is not changed.
2. Asks for your Navien email and password. The password is not shown as you type.
3. Checks the login and reads one status from the heater.
4. Asks for your [time zone](configure.md#the-settings-file). Scroll the list or type a city name, then press Enter.
5. Starts three background jobs: the collector, the web page and a daily clean-up.

It needs to reach `github.com`, `pypi.org`, `files.pythonhosted.org` and Navien.

When it finishes, open `http://localhost:8009/`.

## Use the nwp500 command

With Homebrew, just type `nwp500`.

With `install.sh`, the command is installed at `~/.local/bin/nwp500`. You can always type the full path:

```bash
~/.local/bin/nwp500 status
```

To type just `nwp500`, add the folder to your PATH. In zsh, the Mac's usual shell:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

```bash
source ~/.zshrc
```

The other guides write `nwp500`. On a Mac, never put `sudo` in front of it.

## When the Mac records

The background jobs run only while you are logged in. A Mac that is asleep, shut down or logged out records nothing. The page shows that time as a gap, and it cannot be filled in later.

For continuous records, use a Mac that stays awake and logged in, or a Linux server. Sleep settings are in System Settings.

## Open the page to your home network

By default only this Mac can open the page. To let other devices in, open the settings file:

```bash
open -e "$HOME/Library/Application Support/nwp500/config.toml"
```

Add this line, or remove the `#` from the `listen` line and change its value, then save:

```toml
listen = "0.0.0.0"
```

Restart the web page:

```bash
launchctl kickstart -k "gui/$(id -u)/com.nwp500.web"
```

Find your Mac's network name:

```bash
scutil --get LocalHostName
```

Other devices can then use `http://NAME.local:8009/`, with your name in place of `NAME`. macOS may ask whether to allow incoming connections.

**This means anyone on the same network can see the page.** There is no password and no HTTPS. That includes guests, and strangers if you take the Mac to a shared network. Never forward port 8009 on your router. To undo it, remove the line and restart the web page again.

## Where the guides are after install

With Homebrew: `$(brew --prefix)/opt/nwp500-monitor/share/doc/nwp500-monitor/`

With `install.sh`: `~/Library/Application Support/nwp500/app/docs/`
