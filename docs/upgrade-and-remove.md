# Upgrade, back up, restore and remove

## Upgrade

Make a [backup](#back-up) first. Settings, login and readings are kept. An upgrade may download new libraries, so stay online.

**RPM install.** Build the new package (see [Build it](install-redhat.md#build-it)), then:

```bash
sudo dnf upgrade ./dist/nwp500-monitor-NEW-VERSION.noarch.rpm
```

The services restart by themselves. If new libraries are needed, they are downloaded as the services start. If that download fails, the old libraries stay in use. Run `sudo nwp500 setup` when you are online again.

If you changed the Apache file, `dnf` keeps yours and saves the new one as `nwp500.conf.rpmnew`.

**Script install on Red Hat.** In the new project folder:

```bash
sudo ./install.sh
```

Answer yes to keep the saved login. If you changed the Apache file, yours is kept and the new one is saved as `nwp500.conf.new`.

**Homebrew on a Mac.**

```bash
brew update
```

```bash
brew upgrade nwp500-monitor
```

The background jobs restart by themselves within a minute or two. Run `nwp500 setup` again only if the release notes say so.

**Script install on a Mac.** In the new project folder:

```bash
./install.sh
```

Answer yes to keep the saved login.

## Back up

The backup command is safe while the program is running. It copies the readings and the saved schedule. It does **not** copy your settings or login.

Red Hat:

```bash
sudo nwp500 backup /root/nwp500-backup.db
```

Mac:

```bash
nwp500 backup "$HOME/nwp500-backup.db"
```

The file is readable only by its owner. An existing file with that name is replaced. Keep a copy on another disk. To keep settings too, copy `config.toml`. See [Where the files are](configure.md#where-the-files-are).

## Restore

Restoring replaces all current readings with those in the backup.

First check `retention_days`. The next clean-up deletes restored readings older than that. On a Mac the clean-up runs as soon as the jobs start again.

### Red Hat

Stop the services:

```bash
sudo systemctl stop nwp500-collector nwp500-web nwp500-prune.timer nwp500-prune.service
```

Copy the backup into place with the right owner:

```bash
sudo install -o nwp500 -g nwp500 -m 0640 /root/nwp500-backup.db /var/lib/nwp500/nwp500.db
```

Remove the leftover working files. They belong to the old database and must not be mixed with the restored one:

```bash
sudo rm -f /var/lib/nwp500/nwp500.db-wal /var/lib/nwp500/nwp500.db-shm
```

Fix the SELinux label and start again:

```bash
sudo restorecon /var/lib/nwp500/nwp500.db
```

```bash
sudo systemctl start nwp500-collector nwp500-web nwp500-prune.timer
```

```bash
sudo nwp500 status
```

### Mac

Stop the background jobs:

```bash
for n in collector web prune; do launchctl bootout "gui/$(id -u)/com.nwp500.$n"; done
```

Copy the backup into place and remove the leftover working files:

```bash
cp "$HOME/nwp500-backup.db" "$HOME/Library/Application Support/nwp500/nwp500.db"
```

```bash
rm -f "$HOME/Library/Application Support/nwp500/nwp500.db-wal" "$HOME/Library/Application Support/nwp500/nwp500.db-shm"
```

Start the jobs again:

```bash
for n in collector web prune; do launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.nwp500.$n.plist"; done
```

```bash
nwp500 status
```

## Remove

Removing keeps your readings, login and settings unless you add `--purge`.

`--purge` **permanently deletes all readings, settings and the login**. It cannot be undone. It asks you to type `PURGE` first. Make a backup somewhere else if you might want the data.

### RPM install

If you want to keep Apache, run this first:

```bash
sudo dnf mark install httpd
```

To delete the data as well, run this before removing the package:

```bash
sudo nwp500 uninstall --purge
```

Then remove the package:

```bash
sudo dnf remove nwp500-monitor
```

Without `--purge`, the login and database stay. If you had changed the settings or Apache file, `dnf` keeps a copy ending in `.rpmsave`. After reinstalling, copy your settings back from `config.toml.rpmsave`.

### Script install on Red Hat

```bash
sudo nwp500 uninstall
```

Or, to delete the data too:

```bash
sudo nwp500 uninstall --purge
```

This also removes `/etc/httpd/conf.d/nwp500.conf`, even if you edited it. Apache itself stays installed.

### Mac

```bash
nwp500 uninstall
```

Or, to delete the data and logs too:

```bash
nwp500 uninstall --purge
```

With `install.sh`, that is all.

With Homebrew, then remove the program. Do this **second**, because `nwp500 uninstall` is what stops the background jobs:

```bash
brew uninstall nwp500-monitor
```

To go from Homebrew back to `install.sh`, do both steps without `--purge`, then run `./install.sh`.

#### If you ran brew uninstall first

The background jobs are still set up, but their program is gone. Stop them:

```bash
for n in collector web prune; do launchctl bootout "gui/$(id -u)/com.nwp500.$n"; done
```

Delete their three files:

```bash
for n in collector web prune; do rm -f "$HOME/Library/LaunchAgents/com.nwp500.$n.plist"; done
```

Your readings, login and settings stay in `~/Library/Application Support/nwp500/`. The Python files in its `env` folder can be deleted.

### Things you added yourself

These are not removed: firewall rules, the SELinux setting `httpd_can_network_relay` (other sites may use it; turn it off with `sudo setsebool -P httpd_can_network_relay off`), and Apache files you wrote, such as `zz-nwp500-access.conf` or a block inside another website. Remove them by hand if you no longer want them.
