# How the advice works

The **Advice** tab looks at the latest 28 logged dates, leaving out today. It only advises. You make any change in Navien's app, and this program never changes the heater.

## What you need

A date counts when at least 12 hours were logged. Suggestions and the AI prompt need 14 such dates. Your usual hot water times and the reasons the heating element ran appear from 3.

The schedule is the one the heater reports. If it reports none, the page works one out from the mode changes in the latest 14 of those dates, and can miss changes. With no schedule at all, the page still describes what happened.

## How it decides

- **Why the heating element ran.** A run that starts just after a change of mode is put down to that change, either a scheduled one or one made by hand. Otherwise, a run within an hour of hot water use is put down to the use.
- **How fast the heat pump warms the tank.** It takes the middle figure from stretches of at least 30 minutes with the heat pump alone, no detected hot water use in them or in the 30 minutes before, and at least 5°F of warming.
- **Usual hot water times.** A time of day is usual when hot water use starts in that hour on at least 4 in 10 dates. Weekdays and weekends are separate when there are enough of each; you choose which days are the weekend under **Settings** (Saturday and Sunday to begin with).
- **Scheduled changes.** When the heating element often runs at a change to Energy Saver or High Demand, the page works out how long the heat pump alone would need. It may suggest staying in Heat Pump longer, or starting it earlier. It may also say that no schedule change would clearly help. If the heat pump at its slower pace would miss the time, the trade-off says so.
- **Low water.** When the top of the tank often goes below your low water line at a usual time, it says so.
- **Set temperature.** Below 120°F it warns about Legionella bacteria. It never suggests a lower temperature than that, or Vacation or Off.

At most four suggestions are shown, the most valuable first. The kWh figure is what the heating element runs in question used. A change may not save all of it.

## Limits

- Electricity figures are the heater's own estimates.
- Hot water use is inferred from falling tank temperatures. Small uses are missed.
- The tank has two temperature sensors and there is no flow measurement.
- A few weeks may not include guests, holidays or a change of season.

## The AI prompt

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/prompt-dark.png">
  <img src="images/prompt-light.png" alt="The Ask an AI section: a goal, optional notes about your household, the full prompt and a Copy prompt button">
</picture>

*Shown with made-up readings.*

This page sends nothing anywhere. It writes a text for you to read and copy. It holds the heater model and tank size, your set temperature and schedule, measured figures, hour by hour averages, the heating element runs, the page's own suggestions, your goal and any household notes you typed.

It leaves out your login, the serial number, the heater's name, your location, time zone and calendar dates. It does show weekdays and times of day, so it shows when your household uses hot water. Read it before you paste it, and check your notes for anything you do not want to share.

Treat the answer as advice to check, not as fact.
