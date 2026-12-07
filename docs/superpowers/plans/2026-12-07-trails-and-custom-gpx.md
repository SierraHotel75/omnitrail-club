# Trails, D+ and custom GPX (2026-12-07)

Owner feedback after the end-to-end run: generated loops run on roads; a trail
outing should climb as much as possible and stay on marked, open paths. The
organizer also wants to bring their own GPX.

Owner choices (2026-12-07): priority = distance first (±10 %), then D+, then
trail share; custom GPX = a `.gpx` file sent to the bot on Telegram.

## B1 — Pick hilly, trail-heavy loops

Acceptance scenarios (written before the code, the builder does not change them):

- When ORS returns two valid candidates of the same length, one with more D+,
  then the planner keeps the one with more D+.
- When two candidates have the same D+ and one runs mostly on paths/tracks
  (ORS `waytype` 4 Path, 5 Track, 7 Footway) and the other mostly on roads,
  then the planner keeps the trail one.
- When a candidate is more than 10 % off the requested distance and another is
  within 10 %, then the one within 10 % wins whatever its D+.
- When a plan is formatted, then each loop line shows its trail share,
  e.g. "Boucle Principale — 21,4 km, D+ 310 m, 78 % sentiers".
- When ORS fails for every seed, then the existing NO_ROUTE error is unchanged.

Notes: ask ORS for `extra_info: ["waytype"]` and read the summary; more seeds
than today (ORS free tier: 40 directions/min, 2000/day).

## B2 — Plan from the organizer's own GPX

Acceptance scenarios:

- When an organizer sends a `.gpx` document on Telegram, then the bot reads it
  and answers with the loop's distance, D+ and the nearest station to its start,
  and asks the date if none was given.
- When the organizer confirms, then `plan_outing` builds the same plan as a
  generated one (page, GPX download, water, trains, weather, groups) with the
  organizer's track as the main loop, unchanged.
- When the file is not a GPX, has fewer than 2 points, or exceeds the size cap,
  then the bot says so in one sentence and no turn uses it.
- When a stranger sends a GPX, then it is refused like any other message,
  without downloading the file.
- When the track starts more than 2 km from any station, then the bot says so
  and still plans, naming the nearest station.
