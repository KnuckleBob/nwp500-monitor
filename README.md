# nwp500-monitor

nwp500-monitor records readings from a Navien NWP500 heat pump water heater and shows them as charts in your web browser. It runs on your own computer and keeps the readings there.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/now-dark.png">
  <img src="docs/images/now-light.png" alt="The Now tab: the tank with its top and bottom temperatures, today's figures, and today's charts of temperature, domestic hot water, electricity and ambient air, and today's hot water uses with estimated gallons and flow">
</picture>

*The Now tab, shown with made-up readings.*

This is an unofficial project. Navien did not make it and does not support it. It talks to Navien's online service through the [nwp500-python](https://github.com/eman/nwp500-python) library. It only asks the heater for its status and schedule. It does not change any heater setting.

## Why this exists

This project started with a family complaint: some parts of the day there was plenty of hot water, and at other times there wasn't. Nobody could work out why.

So we started logging the readings that Navien's online service provides, and charted them. The charts let us piece together what was happening. An external recirculation pump ran on a schedule, and each time it started, the temperature in the tank dropped sharply.

With that in view, we adjusted the pump's schedule and the heater's settings in the Navien app. Now there is always hot water when we need it, and the heater still uses little power overall.

If your hot water comes and goes for no clear reason, this may help you find out why.

## How the parts fit

```
Navien online service
        |
    collector  ----->  database  <-----  daily clean-up
                          |
                     web service  ----->  Apache (Red Hat only)  ----->  your browser
                          |
                          +-------- on a Mac, straight to the browser
```

- The **collector** signs in with your Navien account and saves a reading about every 30 seconds.
- The **database** is a single SQLite file.
- The **web service** reads the database and serves the page.
- The **daily clean-up** deletes readings older than the number of days you choose (365 unless you change it).

The page has four tabs. The pictures here use made-up readings.

**Now** shows the tank and how fast it is warming or cooling (it compares the last 3 minutes with the 3 minutes ending 10 minutes earlier), with today's figures under it. Beside them are today's charts on one time axis: temperatures, domestic hot water (DHW) %, electricity and ambient air temperature. Today's hot water uses are listed below, each with the estimated gallons used and average flow, and its approximate recovery time: how long after the use stopped until the average tank temperature was back within 1°F (0.6°C) of where it was before. To look closer at today's charts, drag across them with a mouse or pen, or pinch with two fingers, and press **Show all 24 hours** to go back. With the chart focused, **+** and **-** zoom, the arrow keys move along it and **0** shows the whole day. The **Hot Water Use** row in the charts is the heater's own signal; the listed uses are estimates. It is the picture at the top of this page.

**History** shows the dates you choose, as an overview or day by day. The overview has each date's electricity split between the heat pump and the heating element, and a typical day that can be shown for all days, weekdays or the weekend. Two charts plot how fast the bottom of the tank warms, and the heat pump's power draw, against ambient air temperature, each with a slider for how hot the tank already is. The table of hot water uses has the same estimated gallons and flow. Both are estimates of hot water leaving the tank, not flow at the tap. The overview's charts and the day-by-day charts zoom the same way as today's charts on **Now**. Charts that share the hours of the day zoom together, so the same hours can be compared; **Electricity by day** zooms by date, and the two heat pump charts by ambient air temperature.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/history-dark.png">
  <img src="docs/images/history-light.png" alt="The History tab: a grid of top-of-tank temperatures for seven days, and the typical day under it">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/heat-pump-dark.png">
  <img src="docs/images/heat-pump-light.png" alt="Heat pump performance in the History tab: warming per 10 minutes and power draw, each plotted against ambient air temperature with a slider for the bottom-of-tank temperature">
</picture>

**Advice** shows your usual hot water times and why the heating element ran and, once 14 days are logged, suggests schedule changes and writes a prompt you can paste into an AI assistant. See [How the advice works](docs/advice.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/advice-dark.png">
  <img src="docs/images/advice-light.png" alt="The Advice tab: numbered suggestions with their evidence and trade-offs, the usual hot water times, and why the heating element ran">
</picture>

**Settings** shows your heater's model and controller serial number, and holds the temperature unit (°F or °C), chart, weekend days, hot water use and optional recirculation pump settings, and the cold water temperature, tank size and calibration behind the gallon estimates. A recirculation pump is a separate, external one, not the heat pump.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/settings-dark.png">
  <img src="docs/images/settings-light.png" alt="The Settings tab: the heater model, chart settings, the optional recirculation pump and hot water use detection beside an example day">
</picture>

## Supported systems

| System | Processors | How you open the page |
|---|---|---|
| Red Hat 9 and 10 (also Rocky, Alma, CentOS Stream) | x86_64, aarch64 | `http://your-server/nwp500/` |
| macOS 26 | Intel, Apple silicon | `http://localhost:8009/` |
| macOS 27 | Apple silicon only (Apple dropped Intel) | `http://localhost:8009/` |

You need an internet connection and your Navien account email and password.

## Quick start on Red Hat

Copy this project folder to the server, open a terminal in it, and run:

```bash
sudo ./install.sh
```

It asks for your Navien login and starts everything. Then read [Install on Red Hat](docs/install-redhat.md) for the firewall, HTTPS, and the RPM package.

## Quick start on a Mac

With [Homebrew](https://brew.sh), open Terminal and run these **without** `sudo`:

```bash
brew install KnuckleBob/tap/nwp500-monitor
```

```bash
nwp500 setup
```

Typing the full name tells Homebrew to trust this one formula, not everything in that collection.

Without Homebrew, copy this project folder to the Mac, open Terminal in it, and run:

```bash
./install.sh
```

Then open `http://localhost:8009/`. See [Install on macOS](docs/install-macos.md).

## Guides

- [Install on Red Hat](docs/install-redhat.md)
- [Install on macOS](docs/install-macos.md)
- [Settings and files](docs/configure.md)
- [How the advice works](docs/advice.md)
- [Who can open the page](docs/access-control.md)
- [Move from the older CSV setup](docs/move-from-csv.md)
- [Upgrade, back up, restore and remove](docs/upgrade-and-remove.md)
- [Troubleshooting](docs/troubleshooting.md)

## What has been tested

Tested:

- Automated tests of the collector, database, clean-up, import, commands and web service. They use a stand-in for Navien.
- Install, upgrade and removal in Red Hat 9 and 10 containers on x86_64, also with a stand-in for Navien.
- Install, upgrade and removal with Homebrew on an Intel Mac with macOS 26, including the background jobs and the switch from `install.sh`. This also used a stand-in for Navien.
- A real 80-gallon NWP500 water heater, on a Red Hat 9.9 server.

Not tested yet:

- Apple silicon computers.
- macOS 27.
- A server with SELinux enforcing.
- Red Hat on aarch64.

Watch the first day closely. `nwp500 status` tells you whether readings are arriving.

## License and credits

nwp500-monitor is released under the MIT License; see the file `LICENSE`. It relies on [nwp500-python](https://github.com/eman/nwp500-python) by Emmanuel Levijarvi and other libraries, and includes the Archivo font. See the file `THIRD-PARTY-NOTICES.md`. This project is not affiliated with Navien.
