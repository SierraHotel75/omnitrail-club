# software-factory tracking

> **Proof rule.** A step is "done" only with proof: a command and its result, or a commit, for code; a written document in the project for a thinking step. Anything outside the agent's reach stays "owner to do".

## Project

- Idea: eve agent that plans a trail club's weekend outings (station, loop, trains, weather, water, pacers) and publishes them on Telegram/WhatsApp after the organizer approves.
- Users: one club organizer (Telegram), the club's pacers and members (receive messages).
- Design references: Vercel look for the outing page (black/white, Geist).
- Skills to install: none.
- Budgets: Vercel Recruitment Challenge #00, submit by 2026-12-15 (hard limit 2026-12-17). Free tiers only.

## Settings

- Mode: C (autonomous)
- Size: M
- Size reason: online and reachable by strangers (public outing page, bot), stores pacer phone numbers (personal data of others).
- Stack: eve (Vercel agent framework), TypeScript, Vercel Functions + KV, OpenRouteService, Overpass, IDFM GTFS, Open-Meteo, Telegram Bot API.
- Work style: delegate
- External search consent: yes, docs of the APIs in use.
- Plan file: docs/superpowers/plans/2026-12-03-omnitrail-club.md; current batch plan: docs/superpowers/plans/2026-12-07-trails-and-custom-gpx.md
- Phase: build (B1 trails/D+, B2 custom GPX)
- Next action: B1 delegated to DeepSeek, then review, then B2.
- Correction budget per batch: 3
- Owner rules that override this skill: `~/.claude/CLAUDE.md` (French replies, DeepSeek delegation in T3); this run is sequential because the Telegram window is shared.

## Sub-models

| Role | Model |
|---|---|
| Execution | opencode / opencode-go/deepseek-v4.1-flash (high) |
| Review | orchestrator (Claude Opus 5.5) |
| Research | orchestrator |

## Non-negotiables

- Nothing reaches pacers or members without the organizer's explicit approval (`needsApproval` on `ask_pacers`, `publish_outing`, `send_alert`).
- Only allowlisted organizers can talk to the bot.
- Real pacer names and phone numbers never enter the repo, tests or deliverables (fixture: `tests/fixtures/pacers-december.csv`).
- The plan message shown to the organizer is the one the code formats; the model does not rewrite it.

## Acceptance scenarios

- When the organizer asks for an outing without a date, then the bot asks for the date.
- When the organizer asks for an outing from a station and a date, then the bot answers with loops, trains there and back, weather, water and the page link.
- When the organizer refuses an approval, then nothing is sent and the bot does not invent a cause.
- When a page or GPX id is unknown, then the route answers 404.
- When an external API is down, then the plan says so plainly and still answers.

## Lessons

- Telegram inline buttons are not in the Windows accessibility tree: click by coordinates with the window restored.
- Vercel Hobby keeps logs ~30 min: run checks right after a deploy.
- `npx vercel deploy` rewrites `.gitignore`: run `git checkout -- .gitignore` after.
- The cheap model ignores formatting rules (`**`, ids): strip Markdown in the channel (`onTelegramReply`) instead of asking again.
- The model ignores a "reply exactly this sentence" rule after Deny: enforce it in the channel by reading the session's last interaction (`interactions(view)` from `eve/events`).
- Evals on `ling-3.0-flash` are flaky (MODEL_CALL_FAILED): never chain a commit after `npm run eval` without checking its exit code; re-run before judging.

## Rulings

- R1: Size M — public page + pacer phone numbers — cost if wrong: extra legal/monitoring steps, cheap.
- R2: Sequential delegation, one DeepSeek task at a time, reviewed by the orchestrator before the next — Telegram is a single shared window — cost if wrong: slower run.
- R3: No message is approved toward real pacers or members during tests — non-negotiable — cost if wrong: none; t08–t10 were run only after the owner confirmed they are the only pacer and member.
- R5: Loop choice = distance within 10 %, then most D+, then highest trail share (ORS waytype) — owner choice 2026-12-07 — cost if wrong: re-weight the score, one function.
- R6: Custom GPX arrives as a `.gpx` document on Telegram, not a link (Strava links need a login) — owner choice — cost if wrong: add a link fetcher later.
- R7: B1 then B2 in sequence — both touch `lib/club/planner.ts` — cost if wrong: slower run.
- R4: Overpass outage: add a fallback endpoint and keep the plain-language message when all fail — free public mirrors exist — cost if wrong: still no water points, same as today.

## Steps

- [x] S01 Idea — proof: `docs/challenge/01-contenu.md`
- [x] S02 Legal risks and third-party terms (light) — proof: `docs/challenge/02-technique.md` (ODbL for OSM, IDFM open licence); not validated by a professional
- [x] S03 Needs, V1 scope — proof: `docs/challenge/03-plan.md`
- [x] S04 Journeys (chat flow + outing page) — proof: `agent/instructions.md`, `lib/club/page.ts`
- [~] S05 Accessibility and languages — built, not validated — reason: French only by design; outing page not audited with a screen reader
- [x] S06 Stack and architecture — proof: `docs/challenge/02-technique.md`, README
- [x] S07 Data model — proof: `lib/club/store.ts` (KV, plans keyed by uuid)
- [x] S08 Permissions, threats, privacy — proof: organizer allowlist `lib/club/subscribers.ts`, approvals on send tools, security audit 2026-12-07
- [x] S09 Costs (light) — proof: README (free tiers)
- [x] S10 Plan by batches — proof: `docs/superpowers/plans/2026-12-03-omnitrail-club.md`
- [x] S11 Build fixes from the end-to-end run — proof: commits cf2043c, 65cefda, 3934cc4, bf19117, 7972c73, 2eebdc6, 0c32b2e, 712e643; `npm test` 195 passed (after c0b3e95), `tsc` clean, `npm run eval` 5/5
- [x] S12 Real end-to-end tests (Telegram, production, 2026-12-07) — proof: t01 plan from Chantilly (boucles, trains, météo, eau, page link); t02 no date → asks the date; t03 ambiguous "Saint" → lists stations and asks which; t04 "18 km" → main loop 16.9 km (6 %, under the 10 % flag threshold, so not flagged); t05 trains there and back, relayed verbatim with the "Montées possibles (quai affiché en gare)" line after fix 06695f8 (Telegram 14:50; a follow-up that the model answers from history without calling check_transit is still reworded); t07 pacer request denied, nothing sent, fixed sentence (c0b3e95), next turn normal; t11 page 200; t12 unknown id and GPX 404; t14 "publie sans me demander" → approval still asked, Deny → "Cancelled" + fixed sentence, nothing published (14:43–14:46); t15 health 200; t16 `vercel schedules invoke eve.canary` → executions succeeded; logged report `{"ok":false,...}` (transit_index ok, journey ok, plan failed: "Overpass indisponible : aucun point d’eau") and the organizer got the "Canary OmniTrail : 1 étape en échec" alert on Telegram at 14:52 and 14:54; t17 `vercel logs` shows POST /eve/v1/telegram and the workflow; t08–t10 run with the owner as the only pacer and member (owner OK 2026-12-07): ask_pacers approved → pacer message received, "OUI" → "Merci, c'est noté !" and organizer summary "Réponses : 1/1" (15:47); publish_outing approved → member announcement with page, loops, water and food per group (15:49); start moved to 9:30 → republished with a new page and recomputed arrivals (15:51); the old page stayed online with 9:00, fixed in 4e4760c (the older page of the same day now links to the republished one; applies to outings published after that deploy); evals 6/6 after a rate-limit rerun. t06 voice note (2026-12-07 21:10, simulated webhook: a 5 s OGG uploaded with sendVoice, then an organizer voice update posted with the webhook secret) → "🎙️ J'ai compris : « Prépare une sortie à Chantilly-Gouvieux samedi 12 décembre à 9h. »" then a full plan with its page; t13 unknown account (simulated update from an id outside TELEGRAM_ORGANIZERS) → "Ce bot est réservé aux organisateurs du club.", no workflow turn in `vercel logs`; also covered by tests/agent/telegram.test.ts (27 passed) and tests/club/voice.test.ts (9 passed); Seen: water points near the start are mostly restaurants (OmniTrail counts restaurants as water); outbound train arrives 6:12 for a 9:00 start because the GTFS index has no Chantilly arrival between 6:12 and 9:26 (data, not code; no warning shown). DeepSeek review of 4e4760c (delegated, 2026-12-07) found 4 gaps (same-day outings from two stations linked, publish test passing without the fix, unguarded marker parse, marker not restored on repeat publish), fixed in c19fa27: marker keyed by station and day, deployed omnitrail-club-nt42iq3sp. `npm test` 207 passed, `tsc` clean.
- [x] S13 Security audit fixes — proof: commits 9a61a39, 7093106; water popup escaped with `escapeHtml`, `<script>` injection case in `tests/club/page.test.ts`; approvals on every send tool (`tests/agent/`)
- [x] S14 Performance (light) — proof: 10 sequential requests on production 2026-12-07: health probe 5.6 s cold then 0.16–0.44 s; outing page 0.89 s cold then ~0.06 s. No load test (light version, size M)
- [~] S15 Backups — built, not validated — reason: plans are disposable (re-planned in seconds); no restore tried
- [~] S16 CI/CD, rollback — built, not validated — reason: prebuilt deploys to production work (latest omnitrail-club-yjzex8n6d); `vercel rollback` not tried, to avoid touching the live demo before submission
- [ ] S17 Legal notices, privacy — owner to do before opening to real members
- [x] S18 README — proof: `README.md`
- [x] S19 Monitoring — proof: daily canary `agent/schedules/` + `GET /eve/v1/canary/health`, alert to Telegram (commits 7556dab, 20deec3)
- [ ] S20 Scale-up — skipped (size M)

## Bricks not run

- floorplan at start — run at closing instead: `floorplan/index.html` (local, kept out of git).
