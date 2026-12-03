<img src="assets/icon.svg" width="64" height="64" alt="">

# OmniTrail Club

**A trail running club's organizer, as an eve agent.** The club leaves from a Paris station every Saturday. The agent plans the loops, checks the trains and the weather, asks the pacers, publishes the outing, then keeps watching until the start.

Built for the Vercel recruitment challenge, with eve 1.6.1, on Telegram (WhatsApp also wired).

## The club day it plans

```
Organizer (Telegram):  "Sortie samedi 9 h depuis Chantilly"
        │
        ▼
find_station ─► check_transit ─► plan_outing ─► check_weather
        │           │                │
        │           │                ├─ main loop (~22 km, ~600 m D+): Easy ~3 h, Intermédiaire −10 %, Fast −10 % more
        │           │                ├─ Découverte loop (~12 km, ~300 m D+), ~1 h 45 to 2 h
        │           │                └─ water points on the loops, water and food per group (heat-aware)
        │           └─ train from Gare du Nord, where to board on the way, trains home after the regroup
        ▼
ask_pacers  (approval) ─► pacers answer OUI / NON on Telegram, organizer gets the tally
        ▼
publish_outing  (approval) ─► every member gets the outing + a link to its page
        ▼
schedules: transit re-check J-2, J-1, J0 · weather re-check the day before · feedback after the run
```

Every message that leaves for the club goes through a human approval (inline Telegram buttons).

## Vercel platform, as used here

| Piece | What it does in the club |
|---|---|
| **eve** agent (`agent/`) | Instructions, skill, typed tools, approvals, durable sessions. |
| **AI Gateway** | The model is `inclusionai/ling-3.0-flash`, a deliberately cheap model: a full planning turn costs about $0.0003. |
| **eve Telegram channel** | Organizer chat, `/start` gives a member their id, pacer replies are handled before the model (no token spent). |
| **AI Gateway transcription** | An organizer can send a voice note: `openai/whisper-1` transcribes it, the bot echoes what it understood, then the agent handles it as text. |
| **eve dynamic schedules** | Created by the publish tool, one per check, payload validated with zod. |
| **Vercel Blob** | Plans, pacer answers and publish markers survive cold starts and instances. The 94 MB train index lives there too (private). |
| **eve custom channel** | `GET /eve/v1/sortie/:id`: a mobile page with the loops on a map, the groups, the trains, GPX downloads. |
| **Web Analytics** | On the outing page. |
| **eve evals** | Core organizer flows with tool stubs (`npm run eval`). |
| **Chat SDK** | WhatsApp channel (`@chat-adapter/whatsapp`), kept behind `CLUB_CHANNEL=whatsapp`. |

## Data sources

- **Trains:** the IDFM GTFS feed, compiled into `data/transit-index.json` by `scripts/build-transit-index.ts`. It covers every station reachable from Gare du Nord, Saint-Lazare, Gare de Lyon and Châtelet, so any destination works. Disruptions come from PRIM.
- **Loops:** openrouteservice round trips, seeded so the same request gives the same loop.
- **Water points:** OpenStreetMap through Overpass.
- **Weather:** Open-Meteo.
- **Pacers:** the club's availability sheet. For the demo it is a local CSV copy that is never published (`PACERS_SHEET_CSV_PATH`).

## Run it

```bash
npm install
cp .env.example .env          # fill in the keys (see below)
npx tsx scripts/build-transit-index.ts   # once, ~94 MB index
npm test                      # unit and agent tests
npm run dev                   # eve dev (TUI)
npm run eval                  # evals
```

Keys: `AI_GATEWAY_API_KEY` (local only; on Vercel the deployment uses OIDC), `ORS_API_KEY`, `PRIM_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET_TOKEN`, `TELEGRAM_ORGANIZERS`, `TELEGRAM_SUBSCRIBERS`, `CLUB_PACERS` (`Prénom:<telegram id>`), `BLOB_READ_WRITE_TOKEN`.

## Production canary

The unit tests stub ORS, Overpass, Open-Meteo, PRIM and the 94 MB GTFS index, so a
daily schedule at 06:00 Europe/Paris (`agent/schedules/canary.ts`) exercises the
real ones without the LLM: it loads the transit index (`findStations`), checks the
next Sunday 09:00 journey, then plans a short 8 km loop. Every run logs its JSON
report; the organizer only gets a French alert when a step fails. `GET /eve/v1/canary/health`
is the cheap public probe: it only loads the transit index and
returns `{ ok, ms }` with `cache-control: no-store` (200 or 503) — no ORS or
Overpass call. Run it locally with `npx tsx scripts/canary.ts` (loads `.env`,
exit code 1 on failure).

## Deploy

```bash
eve link
npx tsx scripts/upload-transit-index.ts   # once per GTFS refresh, needs BLOB_READ_WRITE_TOKEN
eve build && vercel deploy --prebuilt
curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d url=https://<deployment>/eve/v1/telegram \
  -d secret_token=$TELEGRAM_WEBHOOK_SECRET_TOKEN \
  -d 'allowed_updates=["message","callback_query"]'
```

## Known shortcuts

Each one is a `shortcut:` comment in the code, with the limit and when to upgrade it. The main ones:

- Members and organizers are env lists. They should become an opt-in command.
- The pacer sheet is a local CSV. It should move to the Google Sheets API with a service account, so the sheet stays private.
- Platforms are not in the static timetable, so the agent says "quai affiché en gare".

## Layout

```
agent/        eve agent: instructions, skill, tools, channels, schedules
lib/club/     domain: planner, pace, transit index, weather, water, pacers, store, page
scripts/      GTFS index builder, live checks
tests/        vitest (club domain + agent tools and channels)
evals/        eve evals
docs/         challenge notes and the implementation plan
```
