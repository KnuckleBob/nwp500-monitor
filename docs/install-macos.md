# Install on macOS

For macOS 26 (Intel or Apple silicon) and macOS 27 (Apple silicon). You do not need Apache, Homebrew or an administrator password.

A complete Mac install has not been tested on Apple silicon or macOS 27. See [What has been tested](../README.md#what-has-been-tested).

## Install

Copy the project folder to the Mac. Open Terminal, go into the folder, and run this **without** `sudo`:

```bash
./install.sh
```

The script copies the program into your user account and runs setup. Setup:

1. Downloads Python 3.14 and the libraries into a private folder. Your Mac's Python is not changed.
2. Asks for your Navien email and password. The password is not shown as you type.
3. Checks the login and reads one status from the heater.
4. Starts three background jobs: the collector, the web page and a daily clean-up.

It needs to reach `github.com`, `pypi.org`, `files.pythonhosted.org` and Navien.

When it finishes, open `http://localhost:8009/`.

## Use the nwp500 command

The command is installed at `~/.local/bin/nwp500`. You can always type the full path:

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

`~/Library/Application Support/nwp500/app/docs/`
