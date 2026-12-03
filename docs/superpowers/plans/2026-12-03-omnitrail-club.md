# OmniTrail Club Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An eve agent, reachable on WhatsApp, that plans a club run as three loops (easy / intermediate / fast) starting and ending at the same train station, tells each group its time, water, food and water points, publishes the outing after human approval, and watches trains/weather before the run with dynamic schedules.

**Architecture:** This repo becomes an eve 1.6.1 app. Pure, offline-testable domain code lives in `lib/` (omni-trail core copied into `lib/omnitrail/`, club logic in `lib/club/`), every network call takes an injectable `fetchFn`. `agent/` holds thin eve tools over `lib/club`, a WhatsApp channel via eve's Chat SDK channel, and one `defineDynamicSchedules` definition whose occurrences send an instruction back into the agent, which then checks and drafts alerts behind approval.

**Tech Stack:** Node 26, TypeScript (ESM), eve 1.6.1, ai, zod, vitest, geolib, chat + @chat-adapter/whatsapp + @chat-adapter/state-memory, openrouteservice API, SNCF/Navitia API, Overpass (via omni-trail `fetchPOIs`), Open-Meteo (via omni-trail `fetchWeather`).

**Spec:** `docs/challenge/03-plan.md` (product + challenge mapping) and the "Spec values" section below (numbers this plan pins).

## Global Constraints

- Node `>=24`; `package.json` has `"type": "module"` and `"engines": { "node": "26.x" }`.
- Pin `eve@1.6.1`. Read the local docs in `node_modules/eve/docs/` before writing any eve file; do not guess eve APIs.
- Code, identifiers, commit messages: English. Every user-facing WhatsApp text: French.
- No secret in code, tests, fixtures or commits. Secrets only via env: `ORS_API_KEY`, `SNCF_API_KEY`, `WHATSAPP_*` (names per adapter docs), `AI_GATEWAY_API_KEY`. Provide `.env.example` with empty values; `.env*` stays in `.gitignore` (except `.env.example`).
- Tests never hit the network: every `lib/club` function that fetches takes `fetchFn: typeof fetch` (default `globalThis.fetch`); omni-trail functions that use global `fetch` are tested with `vi.stubGlobal('fetch', …)`.
- `lib/omnitrail/` is a verbatim copy of omni-trail `src/core/` (minus `mapRenderer.ts`, `trackMutator.ts`, `offClient.ts`); only import-path fixes allowed (add `.js` extensions if the TS config requires it). Source: `C:/Users/PCUSER/AppData/Local/Temp/claude/ca8b5a3f9ec4357d/f7a7435d-3b68-487e-a6e6-5b65593119a4/scratchpad/omni-trail/src/core/`.
- Mark every known limit with a comment `// shortcut: <limit>, <when to upgrade>`.
- Commit after each task on branch `feat/omnitrail-club`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Verification gate for every task: `npx vitest run` green and `npx tsc --noEmit` clean.

## Spec values

| Item | Value |
|---|---|
| Groups | `discovery` 8 km/h effort, `easy` 28/3 km/h, `intermediate` ×1.1, `fast` ×1.21 (effort speed, `effortKm = km + D+/100`); discovery runs its own loop, the three others share `main` |
| Distances | given per group by the user, 3–60 km each (reject outside) |
| Loop generation | ORS `POST https://api.heigit.org/openrouteservice/v2/directions/foot-hiking/geojson`, body `{coordinates:[[lon,lat]], elevation:true, options:{round_trip:{length:<m>, points:3, seed:<n>}}}`, header `Authorization: <ORS_API_KEY>` |
| Candidates | seeds `[1,2,3]` per group; keep best score |
| Score | `10 * abs(actualKm - targetKm) / targetKm + longestDryKm` (lower is better) |
| Water points | `fetchPOIs(points, 200)` filtered on `hasWater` |
| Water to carry | rate 500 ml/h, 750 ml/h if forecast max temp ≥ 20 °C; carry = `ceil(rate * longestDryHours / 250) * 250` ml, min 250, where `longestDryHours = estimatedTimeHours * longestDryKm / totalKm` |
| Water total | `ceil(rate * estimatedTimeHours / 250) * 250` ml |
| Food | 0 kcal if `estimatedTimeHours < 1`, else `round(250 * estimatedTimeHours)` kcal; gels = `ceil(kcal / 100)` |
| Station search | Navitia `GET https://api.sncf.com/v1/coverage/sncf/places?q=<q>&type[]=stop_area`, basic auth user=`SNCF_API_KEY`, empty password |
| Journey | `GET /v1/coverage/sncf/journeys?from=<stop_area id>&to=<stop_area id>&datetime=<YYYYMMDDTHHmmss>&datetime_represents=arrival` |
| Home station | env `CLUB_HOME_STATION_ID` (Navitia stop_area id, e.g. Paris Gare du Nord) |
| Checks (case 06) | `transit` at J-1 18:00 and J0 −2 h; `weather` at J-1 18:00; `feedback` at J0 + duration of slowest group + 2 h. Timezone `Europe/Paris` |
| WhatsApp | `streaming: false`; message max 4096 chars |

## Review Focus

1. ORS returns fewer than 3 routes or errors for one seed (rate limit 429, no road network): planner must keep the surviving candidates and fail only if a group has none, with a French message naming the group.
2. Station not found / ambiguous name ("Chantilly"): tool must return the candidate list so the agent asks, never silently pick a station in another region.
3. Overpass down or empty: plan still returned, water points `[]`, `longestDryKm = totalKm`, and the message says "aucun point d'eau trouvé" instead of crashing.
4. Outing date in the past or > 16 days ahead (weather API horizon): reject past dates; beyond 16 days, plan without weather (rate 500 ml/h) and say so.
5. A loop that is not closed (last point > 300 m from first) or wildly off-distance (> 25 % off): discard that candidate.

Each line has its test in the owning task (Tasks 4, 5, 4, 4, 3 respectively).

---

## Build 1 — offline core (`lib/`)

### Task 1: Scaffold + omni-trail core

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `.env.example`
- Create: `lib/omnitrail/*.ts` (copied, see Global Constraints)
- Test: `tests/omnitrail.smoke.test.ts`, fixture `tests/fixtures/loop-10km.gpx` (copy any real GPX from omni-trail `tests/` or `assets/`; if none, generate a closed 10 km synthetic polygon around 49.19,2.47 with 200 points)

**Interfaces:**
- Produces: `parseGpxContent`, `exportGpx`, `fetchPOIs`, `analyzeTrack`, `fetchWeather`, `defaultRunnerProfile`, types `GpxPoint`, `AidStation`, `TrackStats` from `lib/omnitrail/*`.

- [ ] **Step 1:** `git checkout -b feat/omnitrail-club`; create `package.json` (scripts `test: vitest run`, `typecheck: tsc --noEmit`, `dev: eve dev`, `build: eve build`), install `eve@1.6.1 ai zod geolib` and dev `typescript vitest @types/node`.
- [ ] **Step 2:** Copy the core files; fix imports only.
- [ ] **Step 3: Write the failing smoke test** `analyzeTrack on fixture`: parse fixture, `analyzeTrack(points)`; assert `totalDistanceMeters` within 10 % of fixture length and `estimatedTimeHours > 0`.
- [ ] **Step 4:** Run `npx vitest run tests/omnitrail.smoke.test.ts` → PASS; `npx tsc --noEmit` → clean.
- [ ] **Step 5:** Commit `chore: scaffold eve app and import omni-trail core`.

### Task 2: ORS round-trip client

**Files:** Create `lib/club/types.ts`, `lib/club/ors.ts`; Test `tests/club/ors.test.ts`, fixture `tests/fixtures/ors-roundtrip.json` (hand-written minimal GeoJSON FeatureCollection, ~20 `[lon,lat,ele]` coords forming a closed loop).

**Interfaces:**
- Produces in `lib/club/types.ts`: `type GroupId = 'easy'|'intermediate'|'fast'`; `type LatLon = {lat:number; lon:number}`; `class ClubError extends Error { constructor(public code: string, message: string) }` (message in French, shown to the user).
- Produces in `lib/club/ors.ts`: `generateRoundTrip(opts: {start: LatLon; lengthKm: number; seed: number; apiKey: string; fetchFn?: typeof fetch}): Promise<GpxPoint[]>`.

- [ ] **Step 1: Failing tests:**
  - `builds the ORS request`: stub fetchFn captures request; assert URL, method POST, `Authorization` header = apiKey, body `options.round_trip` = `{length: 12000, points: 3, seed: 2}` for `lengthKm: 12, seed: 2`, coordinates `[[lon,lat]]` order.
  - `maps GeoJSON coords to GpxPoint`: fixture → first point `{lat: coords[0][1], lon: coords[0][0], ele: coords[0][2]}`, length = coords length.
  - `throws ClubError code ORS_HTTP on non-2xx` (status 429 → message contains "429").
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS + typecheck.
- [ ] **Step 5:** Commit `feat(club): ORS round-trip client`.

### Task 3: Water points, supplies, candidate scoring

**Files:** Create `lib/club/water.ts`, `lib/club/supplies.ts`; Test `tests/club/water.test.ts`, `tests/club/supplies.test.ts`.

**Interfaces:**
- Consumes: `fetchPOIs`, `analyzeTrack`, `defaultRunnerProfile`, `GpxPoint`, `AidStation`.
- Produces:
  - `waterPointsAlong(points: GpxPoint[], stations: AidStation[]): {station: AidStation; kmFromStart: number}[]` — keeps `hasWater`, projects each to nearest track point (geolib `getDistance`), sorted by km.
  - `longestDryKm(totalKm: number, waterKms: number[]): number` — max gap among `[0, ...waterKms, totalKm]`.
  - `isValidLoop(points: GpxPoint[], targetKm: number, actualKm: number): boolean` — closed (first↔last ≤ 300 m) and `abs(actual-target)/target ≤ 0.25`.
  - `scoreCandidate(targetKm: number, actualKm: number, dryKm: number): number` — formula from Spec values.
  - `computeSupplies(input: {estimatedTimeHours: number; totalKm: number; dryKm: number; maxTempC: number | null}): {waterTotalMl: number; waterCarryMl: number; foodKcal: number; gels: number; ratePerHourMl: number}` — Spec values; `maxTempC === null` → 500 ml/h.

- [ ] **Step 1: Failing tests** (exact values):
  - `longestDryKm(20, [5, 12]) === 8`; `longestDryKm(10, []) === 10`.
  - `isValidLoop` false when last point 500 m from first; false when actual 13 vs target 10; true for fixture loop vs its own length.
  - `scoreCandidate(10, 11, 3) === 4`.
  - `computeSupplies({estimatedTimeHours: 2, totalKm: 20, dryKm: 10, maxTempC: 25})` → rate 750, waterTotalMl 1500, waterCarryMl 750, foodKcal 500, gels 5.
  - `computeSupplies({estimatedTimeHours: 0.8, totalKm: 8, dryKm: 8, maxTempC: null})` → rate 500, waterTotalMl 500, waterCarryMl 500, foodKcal 0, gels 0.
  - `waterPointsAlong` with 2 stations (one `hasWater:false`) → 1 result with plausible km.
- [ ] **Step 2–4:** FAIL → implement → PASS + typecheck.
- [ ] **Step 5:** Commit `feat(club): water gaps, supplies and loop scoring`.

### Task 4: Outing planner

**Files:** Create `lib/club/planner.ts`; Test `tests/club/planner.test.ts`.

**Interfaces:**
- Consumes: Tasks 2–3, `analyzeTrack`, `fetchPOIs`, `fetchWeather`, `exportGpx`.
- Produces:
  - `type GroupPlan = {group: GroupId; targetKm: number; actualKm: number; elevationGainM: number; estimatedTimeHours: number; waterPoints: {name: string; kmFromStart: number}[]; longestDryKm: number; supplies: ReturnType<typeof computeSupplies>; gpx: string; seed: number}`
  - `type OutingPlan = {id: string; station: {id: string; name: string} & LatLon; date: string /* ISO, Europe/Paris local start */; maxTempC: number | null; weatherNote: string | null; groups: GroupPlan[]}`
  - `type PlannerDeps = {generateRoundTrip: typeof generateRoundTrip; fetchPOIs: typeof fetchPOIs; fetchWeather: typeof fetchWeather; now: () => Date; orsApiKey: string}`
  - `planOuting(input: {station: {id: string; name: string} & LatLon; date: string; distancesKm: Partial<Record<GroupId, number>>}, deps: PlannerDeps): Promise<OutingPlan>`
- Approach: per group, seeds 1–3 sequentially (ORS rate limit), drop failed/invalid candidates, `fetchPOIs(points, 200)` per candidate (failure → `[]`), `analyzeTrack(points, {...defaultRunnerProfile, referenceSpeedKmh: <group speed>})`, pick min score. Weather fetched once for the station; failure or > 16 days → `maxTempC: null` + French `weatherNote`. `id` = `crypto.randomUUID()`.

- [ ] **Step 1: Failing tests** (all deps faked):
  - `plans each requested group with best seed`: fake ORS returns fixture loop scaled so seed 2 is closest to target → chosen `seed === 2`.
  - `keeps surviving candidates when one seed fails` (seed 1 throws `ClubError('ORS_HTTP', …)`) → plan has the group.
  - `throws ClubError NO_ROUTE naming the group in French when all seeds fail` → message contains `"easy"` group label.
  - `Overpass failure yields no water points` (fetchPOIs throws) → `waterPoints: []`, `longestDryKm === actualKm`.
  - `rejects past dates` → ClubError code `DATE_PAST`.
  - `beyond 16 days plans without weather` → `maxTempC === null`, `weatherNote` non-null, `fetchWeather` not called.
  - `rejects distance outside 3–60 km` → ClubError `DISTANCE_RANGE`.
- [ ] **Step 2–4:** FAIL → implement → PASS + typecheck.
- [ ] **Step 5:** Commit `feat(club): outing planner over three groups`.

### Task 5: SNCF / Navitia client

**Files:** Create `lib/club/transit.ts`; Test `tests/club/transit.test.ts`, fixtures `tests/fixtures/navitia-places.json`, `tests/fixtures/navitia-journeys.json` (hand-written, minimal fields used).

**Interfaces:**
- Produces:
  - `findStations(query: string, opts: {apiKey: string; fetchFn?: typeof fetch}): Promise<{id: string; name: string; lat: number; lon: number}[]>` — top 5 `stop_area` results.
  - `checkJourney(opts: {fromId: string; toId: string; arriveBy: string /* ISO local */; apiKey: string; fetchFn?: typeof fetch}): Promise<{status: 'ok' | 'disrupted' | 'no_journey'; departure?: string; arrival?: string; disruptions: string[]}>` — `disrupted` when the best journey or response has any `disruptions[].messages[].text` or a journey `status` other than `""`.
- Basic auth header = `Basic base64(apiKey + ':')`.

- [ ] **Step 1: Failing tests:**
  - `findStations sends basic auth and stop_area filter` (assert header and URL contains `type%5B%5D=stop_area` or `type[]=stop_area`).
  - `findStations returns all candidates for ambiguous name` (fixture with 3 "Chantilly…" → length 3, no auto-pick).
  - `checkJourney ok`, `checkJourney disrupted collects messages`, `checkJourney no_journey on empty journeys`.
  - `datetime formatted YYYYMMDDTHHmmss` from `2026-12-13T07:30` → `20261213T073000`.
- [ ] **Step 2–4:** FAIL → implement → PASS + typecheck.
- [ ] **Step 5:** Commit `feat(club): SNCF station search and journey check`.

### Task 6: WhatsApp message formatting

**Files:** Create `lib/club/format.ts`; Test `tests/club/format.test.ts`.

**Interfaces:**
- Consumes: `OutingPlan`, `checkJourney` result type.
- Produces: `formatOutingPlan(plan: OutingPlan): string`, `formatTransitAlert(plan: Pick<OutingPlan,'station'|'date'>, check: Awaited<ReturnType<typeof checkJourney>>): string`.
- Copy rules: French, WhatsApp markdown (`*bold*`), one block per group: `*Easy — 10,2 km, D+ 120 m, ~1 h 16*`, then `💧 Eau : 1 L au départ (1,5 L sur la sortie)`, `🍫 Nourriture : 300 kcal (3 gels)`, `🚰 Points d'eau : km 3,4 Fontaine X, …` or `🚰 Aucun point d'eau trouvé`. Decimal comma. Header has station name and date `dimanche 13 décembre, 9 h 00`.

- [ ] **Step 1: Failing tests:** snapshot-free asserts — contains each group label, decimal comma (`"10,2 km"`), `"Aucun point d'eau trouvé"` when empty, weatherNote included when present, `length <= 4096` for a plan with 3 groups × 30 water points (truncate list with `… et N autres`).
- [ ] **Step 2–4:** FAIL → implement → PASS + typecheck.
- [ ] **Step 5:** Commit `feat(club): French WhatsApp formatting`.

**Test 1 (gate, done by orchestrator):** full `vitest` + `tsc`, then one live run of `planOuting` against real ORS/Overpass/Open-Meteo with the user's key (script `scripts/try-plan.ts`, not committed with secrets).

---

## Build 2 — eve agent

### Task 7: Agent, instructions, skill, core tools

**Files:**
- Create: `agent/agent.ts` (`defineAgent({ model: "anthropic/claude-sonnet-5.5" })`), `agent/instructions.md`, `agent/skills/club-outing.md`
- Create: `agent/tools/find_station.ts`, `agent/tools/plan_outing.ts`, `agent/tools/check_transit.ts`
- Create: `lib/club/deps.ts` — `realPlannerDeps(): PlannerDeps` reading env.
- Test: `tests/agent/tools.test.ts`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces tool names the model sees: `find_station({query})`, `plan_outing({stationId, stationName, lat, lon, date, distancesKm:{easy?,intermediate?,fast?}})` → `{plan: OutingPlan, message: string}` with `toModelOutput` returning `message` + plan id + per-group summary (not the GPX strings); `check_transit({stationId, arriveBy})`.
- Plans are kept in `lib/club/store.ts`: `savePlan(plan)`, `getPlan(id)` — in-memory `Map`. `// shortcut: in-memory, lost on cold start; move to Vercel Blob/drive in the refining loop (challenge case 04)`.
- `instructions.md` (French persona, ≤ 40 lines): always resolve the station with `find_station` and ask when > 1 candidate; ask for date and distances if missing; never invent water points; present `message` as-is; propose `publish_outing` after the organizer is happy.
- `skills/club-outing.md`: the step-by-step procedure (station → date → distances → plan → adjust seed/distance on request → publish).

- [ ] **Step 1:** Read `node_modules/eve/docs/tools/index.mdx`, `skills.mdx`, `instructions.mdx`, `agent-config.md`.
- [ ] **Step 2: Failing tests:** import each tool module's default export and call `execute` with faked deps injected via `lib/club/deps.ts` (export a `setDepsForTests`): `plan_outing stores the plan and returns French message`, `find_station returns candidates`, `check_transit returns status`.
- [ ] **Step 3–4:** Implement → PASS + typecheck; `npx eve build` succeeds.
- [ ] **Step 5:** Commit `feat(agent): eve agent with planning tools`.

---

## Build 3 — WhatsApp channel + publish (case 02)

### Task 8: WhatsApp via eve Chat SDK channel

**Files:** Create `agent/channels/whatsapp.ts`; Modify `.env.example`; Test `tests/agent/whatsapp.test.ts`.

**Interfaces:**
- Produces: `export const { bot, channel, send } = chatSdkChannel({...})`, default export `channel`, adapter key `whatsapp` → webhook `/eve/v1/whatsapp`. `streaming: false`. State `createMemoryState()` with `// shortcut: memory state loses subscriptions on restart; use Redis/Upstash before real users`.
- Handlers: `onNewMention` → `thread.subscribe()` then `send(messageContentOf(message), {thread, idempotencyKey: message.id})`; `onSubscribedMessage` same.
- `resolveInputAuth` / per-send `auth` with `principalId` = WhatsApp sender id so approvals are answered only by the organizer; organizer allowlist env `CLUB_ORGANIZERS` — messages from other numbers get a fixed French reply and are not sent to the agent.

- [ ] **Step 1:** Install `chat @chat-adapter/whatsapp @chat-adapter/state-memory`; read `node_modules/eve/docs/channels/chat-sdk/index.mdx` + `reference.mdx` and the adapter's README for env var names; put them in `.env.example`.
- [ ] **Step 2: Failing test:** extract the allowlist check into `isOrganizer(senderId: string, env: string | undefined): boolean` in `lib/club/subscribers.ts` (create the file; Task 9 adds `getSubscribers` to it); test allow / deny / empty env denies all.
- [ ] **Step 3–4:** Implement → PASS + typecheck + `npx eve build` lists the `/eve/v1/whatsapp` route.
- [ ] **Step 5:** Commit `feat(agent): WhatsApp channel with organizer allowlist`.

### Task 9: Publish + alert tools (human in the loop, case 02)

**Files:** Create `agent/tools/publish_outing.ts`, `agent/tools/send_alert.ts`; Modify `lib/club/subscribers.ts`; Test `tests/agent/publish.test.ts`.

**Interfaces:**
- `lib/club/subscribers.ts`: `getSubscribers(): string[]` from env `CLUB_SUBSCRIBERS` (comma-separated WhatsApp numbers). `// shortcut: env list; replace with opt-in command in refining loop`.
- `publish_outing({planId})`, `approval: always()` with a custom French prompt `Publier la sortie <station> du <date> à N membres ?`; execute: send `formatOutingPlan` to each subscriber through the WhatsApp channel (`ctx.to(whatsapp, {adapterName: 'whatsapp', threadId: ...})` — read `docs/channels/chat-sdk/reference.mdx` for the WhatsApp threadId format), then create the schedules of Task 10 (Task 10 adds that call; here leave a `TODO(Task 10)`-free hook: export `afterPublish: (plan) => Promise<void>` defaulting to no-op).
- `send_alert({planId, text})`, `approval: always()`, prompt `Envoyer cette alerte à N membres ?`; sends `text` to subscribers.
- Both idempotent per `(planId, tool)`: second successful call returns `already_sent` without sending.

- [ ] **Step 1:** Read `node_modules/eve/docs/tools/human-in-the-loop.md`.
- [ ] **Step 2: Failing tests:** tool definitions have `approval` set (not `never`); execute with fake sender sends to every subscriber; second call returns `already_sent`; unknown planId → ClubError `PLAN_NOT_FOUND`.
- [ ] **Step 3–4:** Implement → PASS + typecheck + `npx eve build`.
- [ ] **Step 5:** Commit `feat(agent): publish and alert tools behind approval`.

**Test 3 (gate, orchestrator + user):** deploy preview, Meta webhook → real WhatsApp conversation: plan → adjust → publish approval.

---

## Build 4 — Dynamic schedules (case 06)

### Task 10: Outing checks

**Files:** Create `agent/schedules/outing-checks.ts`, `lib/club/checks.ts`; Modify `agent/tools/publish_outing.ts` (wire `afterPublish` from Task 9); Test `tests/club/checks.test.ts`, `tests/agent/schedules.test.ts`.

**Interfaces:**
- `lib/club/checks.ts`: `checkTimes(date: string, slowestHours: number): {check: 'transit'|'weather'|'feedback'; at: string /* YYYY-MM-DDTHH:mm Europe/Paris */}[]` — exactly 4 entries per Spec values; entries already in the past (vs `now`) are dropped. Signature takes `now: Date` as third param.
- `agent/schedules/outing-checks.ts`: `defineDynamicSchedules({ id: 'outing-checks', inputSchema: z.object({planId, check: z.enum([...]), stationId, stationName, date, notify: z.object({adapterName: z.string(), threadId: z.string()})}).strict(), tool: false, auth: () => ({attributes: {}}), run })`. `run` sends to the organizer thread a French instruction for the agent, e.g. `Vérification automatique (transport) pour la sortie <planId> à <station> : appelle check_transit ; si problème, propose une alternative et prépare send_alert.` Feedback check asks the organizer for real times/ressenti.
- `afterPublish(plan)` creates the 4 schedules with `schedules(outingChecks).create({name, expression: {type: 'single', at, timezone: 'Europe/Paris'}, payload})`.

- [ ] **Step 1:** Read `node_modules/eve/docs/dynamic-schedules.mdx` and `schedules.mdx`; find the in-memory provider in `eve/schedules/testing`.
- [ ] **Step 2: Failing tests:**
  - `checkTimes('2026-12-13T09:00', 2.5, new Date('2026-12-01'))` → transit `2026-12-12T18:00`, weather `2026-12-12T18:00`, transit `2026-12-13T07:00`, feedback `2026-12-13T13:30`.
  - past entries dropped when `now` = `2026-12-13T08:00+01:00` → only feedback remains.
  - with the in-memory provider: `afterPublish` creates 4 schedules; invoking one calls the sender with a French text containing the planId.
- [ ] **Step 3–4:** Implement → PASS + typecheck + `npx eve build`.
- [ ] **Step 5:** Commit `feat(agent): dynamic pre-run checks`.

**Test 4 (gate):** `eve dev`, publish a plan, `invoke` a transit check, see the agent call `check_transit` and draft an alert behind approval.

---

## Out of this plan (separate plans after audit)

- Case 07 PR-review agent (separate eve agent / GitHub channel).
- Case 08 voice note STT, map image, ZDR.
- Case 03 GPX upload in Sandbox, case 04 drive storage, case 13 daemon + queue, case 10 Python, case 12 skill optimisation loop.

---

## Amendment 2026-12-03 — Task 5b (user decision)

Transit moves from the SNCF/Navitia API to IDFM GTFS open data (no key). Brief: `.superpowers/sdd/2026-12-03-omnitrail-club/task-5b-brief.md` (copied below in substance): build a compact `data/transit-index.json` of direct trips from the club's origin stations; `checkJourney` flags `disrupted` when a date has fewer than half the trains of the same weekday ±7 days (planned works). Task 10's scheduled checks (J-1 18:00, J0 −2 h) use it unchanged — this is the "blocked transport" cron.

---

## Amendment 2026-12-03 (2) — club day model (user decision)

How the club actually runs: everyone takes the same train, starts together, and regroups at the end before taking a train home.
- **Découverte** runs its own shorter loop (typically 12 km, 300 m D+, 1 h 45 to 2 h).
- **Easy, intermédiaire and fast share one main loop** (typically 22 km, 600 m D+). Easy takes about 3 h, intermédiaire is 10 % faster and fast is 10 % faster again.
- Return train times matter, because trains are sparse far from Paris.

### Task 12: Two loops, paced groups

**Files:** Create `lib/club/pace.ts`; Modify `lib/club/types.ts`, `lib/club/planner.ts`, `lib/club/format.ts`, `agent/tools/plan_outing.ts`, `agent/tools/publish_outing.ts` / `agent/schedules/outing-checks.ts` (slowest duration), `agent/skills/club-outing.md`, the Spec values `Groups` row; Test `tests/club/pace.test.ts`, `tests/club/planner.test.ts`, `tests/club/format.test.ts`, `tests/agent/*.test.ts`.

**Interfaces:**
- `types.ts`: `GroupId = 'discovery' | 'easy' | 'intermediate' | 'fast'`; `LoopId = 'discovery' | 'main'`.
- `pace.ts`:
  - `effortKm(km, elevationGainM) = km + elevationGainM / 100`;
  - `GROUP_EFFORT_KMH = { discovery: 8, easy: 28 / 3, intermediate: 28 / 3 * 1.1, fast: 28 / 3 * 1.21 }`;
  - `LOOP_OF: Record<GroupId, LoopId>` (discovery → discovery, the others → main);
  - `groupDurationHours(group, km, elevationGainM): number`.
- `planner.ts`:
  - `planOuting({ station, date, loopsKm: { discovery?: number; main?: number } }, deps)`, with 3–60 km per loop as before;
  - returns `OutingPlan` with `loops: LoopPlan[]` (`{loop, targetKm, actualKm, elevationGainM, waterPoints, longestDryKm, gpx, seed}`, one ORS search per loop, reusing the current seed/score logic) and `groups: GroupPace[]` (`{group, loop, durationHours, finishTime: 'HH:mm', supplies}`);
  - a `main` loop yields the easy, intermediate and fast groups; a `discovery` loop yields the discovery group;
  - supplies come per group from its own duration (`computeSupplies`).
- `format.ts`: one block per loop (km, D+, water points), then one line per group: label (`Découverte`, `Easy`, `Intermédiaire`, `Fast`), duration, estimated finish time, water and gels.
- `plan_outing` input: `loopsKm: { discovery?, main? }`. Descriptions suggest 12 and 22 km.
- Feedback check: `slowestHours` = the max of `groups[].durationHours`.
- Skill step 3: ask the main loop distance (default 22 km, shared by easy, intermédiaire and fast) and the découverte loop distance (default 12 km). Everyone starts together.

- [ ] **Step 1: Failing tests:**
  - `groupDurationHours('easy', 22, 600)` = 3;
  - `groupDurationHours('intermediate', 22, 600)` ≈ 2.727;
  - `groupDurationHours('fast', 22, 600)` ≈ 2.479;
  - `groupDurationHours('discovery', 12, 300)` = 1.875;
  - planner with fixtures and `loopsKm {discovery: 12, main: 22}` → 2 loops, 4 groups, easy and fast share the same `gpx`, and easy's `finishTime` = start + 3 h when the fixture loop is 22 km / 600 m;
  - format shows the 4 group labels and finish times.
- [ ] **Step 2:** Implement, then PASS + `npx tsc --noEmit` + `npx eve build`.
- [ ] **Step 3:** Commit `feat(club): shared main loop with paced groups`.

### Task 13: Train day (outbound boardings, return trains)

**Files:** Modify `lib/club/gtfs-index.ts`, `lib/club/transit.ts`, `agent/tools/check_transit.ts`, `agent/skills/club-outing.md`; Test `tests/club/gtfs-index.test.ts`, `tests/club/transit.test.ts` (`tests/fixtures/gtfs-mini` extended as needed).

**Interfaces:**
- `TransitIndex` gains:
  - `trips: Record<string, [string, string][]>`: short trip key → `[stopAreaId, 'HH:MM']` for the stops from the origin onward;
  - a 4th field (trip key) on each `arrivals` entry;
  - `departures: Record<string, [string, string, string][]>`: stationId → `[serviceId, departure from station, arrival at origin]` for direct trains back to an origin.
- `checkJourney` result gains `boardings: { stationName: string; departure: 'HH:mm' }[]`: the chosen train's stops before the destination, origin first. Example: "RDV Paris Gare du Nord, train de 8 h 16, ou montez à X à 8 h 25".
- `returnTrains({ fromId, after: 'YYYY-MM-DDTHH:mm', index, limit = 3 }): { departure, arrival }[]`: the next direct trains to an origin.
- `check_transit` gets an optional `returnAfter` and returns `returns`. Skill: call it with `returnAfter` = the latest group `finishTime` + 15 min (everyone regroups first).
- shortcut: no platform (quai) in static GTFS, so the message says "quai affiché en gare".

- [ ] **Step 1: Failing tests** on gtfs-mini:
  - boardings list the origin first, then the intermediate stops in time order;
  - `returnTrains` returns the next trains after `after`, at most `limit`, only on active service dates.
- [ ] **Step 2:** Implement, rebuild `data/transit-index.json` with the existing build script, then PASS + typecheck.
- [ ] **Step 3:** Commit `feat(club): outbound boardings and return trains`.

Out of plan for now: live GPS group tracking on an interactive map (WhatsApp Cloud API does not stream live locations). A cheaper first step would be a static Vercel map page of the loops (GPX). Decide at the audit.

### Task 11: Pacers confirm the plan (sheet → WhatsApp → Oui/Non)

The club keeps its Google Sheet "Dispos pacers". It has one tab per month (`Input Décembre`, ...) with this layout:
- **Header row:** `Participation /mois | Pacer | <date> | <date> | ...`. The dates alternate Tuesday trail and Saturday long run.
- **Pacer rows:** one row per pacer, the name in column B.
- **Cells:** `Découverte`, `Easy`, `Intermediaire` or `Fast`, with an ` SL` suffix on Saturday long runs. The other values are `❓ Peut-être`, `❌ Pas dispo`, or empty.

The real file holds members' first names, so it is never committed (`*.xlsx` is gitignored). Tests use a synthetic CSV with fake names.

**Files:**
- Create `lib/club/pacers.ts`, `agent/tools/ask_pacers.ts`, `agent/tools/pacer_status.ts`, `tests/fixtures/pacers-december.csv`.
- Modify `agent/channels/whatsapp.ts`, `lib/club/deps.ts`, `.env.example`, `agent/skills/club-outing.md`.
- Test `tests/club/pacers.test.ts`, `tests/agent/pacers.test.ts`.

**Interfaces:**
- `parsePacerSheet(csv: string): PacerSlot[]`, where `PacerSlot = { date: 'YYYY-MM-DD'; pacer: string; status: 'available' | 'maybe' | 'unavailable'; group: GroupId | null; longRun: boolean }`.
  - It finds the header row by the cell `Pacer`.
  - Date cells are `dd/mm/yyyy`, `yyyy-mm-dd` or an Excel serial. Add `// shortcut: Google CSV export date format assumed, check on the real sheet`.
  - Group mapping: `Découverte` → `discovery`, `Easy` → `easy`, `Intermediaire` → `intermediate`, `Fast` → `fast`. Trim the cell and strip `SL` first.
  - Empty cells produce no slot.
- `availablePacers(slots, date): { pacer, group }[]`: only `available` slots, and only that date. Saturday long runs (`longRun: true`) are the priority use case; Tuesday works through the same code as a nice-to-have.
- Phone numbers: an optional `Téléphone` column in the sheet (the club will add it), read by `parsePacerSheet` into `PacerSlot.phone?`. Otherwise `pacerPhone(name, env = process.env.CLUB_PACERS)`. Env format `Prénom:33612345678,...`. Matching ignores accents, case and spaces. A pacer with no phone is skipped and reported to the organizer.
- Source: the `fetchPacerSheet()` dep returns the CSV text of the month tab. For now it reads the local file `PACERS_SHEET_CSV_PATH` (the demo copy). Add `// shortcut: local CSV copy; switch to the Google Sheets API with a service account (sheet stays private) for real use`. Tests inject the fixture text. Never make the sheet public.
- `ask_pacers({ planId })`, behind approval:
  - prompt: `Demander à N pacers de valider la sortie <station> du <date> ?`;
  - it sends each available pacer: `Salut <prénom> ! Sortie <station> le <date>, départ <heure>, tu encadres le groupe <Label> (<km> km, fin vers <finishTime>). Tu valides ? Réponds OUI ou NON.`;
  - it stores the pending state in memory, `planId → phone → { pacer, group, answer: 'pending' | 'yes' | 'no' }`, idempotent per planId.
- Inbound replies, in `whatsapp.ts`, run before the organizer check and without calling the model:
  - a non-organizer sender with a pending request whose text matches `^\s*(oui|yes|ok|non|no)\b` (ignoring case and accents) is recorded;
  - the bot replies `Merci, c'est noté !`;
  - the bot sends the organizer a summary: `<prénom> : ✅/❌ (<Label>). Réponses : x/y.`;
  - other non-organizer messages still get the denied reply.
- `pacer_status({ planId })` returns each pacer's answer for the organizer.
- Skill: after the organizer validates the plan, offer `ask_pacers` before `publish_outing`.

- [ ] **Step 1: Failing tests:**
  - the fixture parses into slots, with the right group and SL handling;
  - `availablePacers` returns available pacers only;
  - accent-insensitive phone lookup works;
  - `ask_pacers` sends 1 message per pacer with a phone (via `setSenderForTests`), and a second call sends nothing;
  - a pacer reply `Oui !` gets recorded and the organizer is notified;
  - `non merci` is recorded as no;
  - an unrelated pacer message gets the denied reply.
- [ ] **Step 2:** Implement, then PASS + `npx tsc --noEmit` + `npx eve build`.
- [ ] **Step 3:** Commit `feat(agent): pacers confirm outings over WhatsApp`.

### Task 14: Telegram channel for the demo (user decision)

WhatsApp needs a Meta Business setup. The demo runs on Telegram (eve native `eve/channels/telegram`, approvals as inline buttons). The WhatsApp channel stays in the repo.

**Files:**
- Create `agent/channels/telegram.ts`, `lib/club/channel.ts`.
- Modify `lib/club/publish.ts`, `agent/schedules/outing-checks.ts`, `lib/club/subscribers.ts`, `.env.example`.
- Test `tests/agent/telegram.test.ts` and the existing agent tests.

**Interfaces:**
- `telegram.ts`: `telegramChannel({ botUsername: process.env.TELEGRAM_BOT_USERNAME, onMessage })`, with self-managed credentials `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET_TOKEN`. Only private chats are handled.
  - `/start` from anyone: the bot replies without calling the model: `Salut ! Ton identifiant Telegram est <id>. Transmets-le à l'organisateur du club.` The demo uses this to collect ids.
  - Organizers (`TELEGRAM_ORGANIZERS`, comma-separated user ids) start a turn.
  - Anyone else gets `Ce bot est réservé aux organisateurs du club.`, which leaves a hook for Task 11's pacer replies.
- `channel.ts`:
  - `activeChannel(): 'telegram' | 'whatsapp'` from `CLUB_CHANNEL`, default `telegram`;
  - `sendTo(ctx, recipientId, text)` uses `to(telegram, { chatId })` or the existing WhatsApp target.
- `publish.ts` and `outing-checks.ts` deliver through `channel.ts`. With telegram, subscribers come from `TELEGRAM_SUBSCRIBERS` and the organizer target is the first `TELEGRAM_ORGANIZERS` id.
- `.env.example` lists the new variable names (no values).

- [ ] **Step 1:** Read `node_modules/eve/docs/channels/telegram/index.mdx` and `reference.mdx` (onMessage ctx, replying, proactive `to`).
- [ ] **Step 2: Failing tests:**
  - `/start` replies with the id, without a model turn;
  - an organizer message starts a turn;
  - a stranger gets the denied reply;
  - `publish_outing` with `CLUB_CHANNEL=telegram` sends 1 message per `TELEGRAM_SUBSCRIBERS` id (via `setSenderForTests`);
  - the schedule `run` targets the organizer chatId.
- [ ] **Step 3:** Implement, then PASS + `npx tsc --noEmit` + `npx eve build`.
- [ ] **Step 4:** Commit `feat(agent): Telegram channel for organizers and members`.

Task 11 then targets the active channel: Telegram chat ids instead of phone numbers in `CLUB_PACERS` (`Prénom:<id>`), and pacer replies are handled in the active channel's inbound hook.

**Task 11 demo note (user decision):** the demo has one Telegram account, which acts as organizer and pacer at once (`CLUB_PACERS=Lucien:<organizer id>`). The pacer-reply hook runs **before** the organizer check: a sender with a pending pacer request whose text matches OUI/NON is recorded, even when that sender is an organizer. Other organizer messages still start a model turn. Add a test for it. Pacers found in the sheet but missing from `CLUB_PACERS` are listed to the organizer as `<prénom> : pas de Telegram, à contacter à la main`.

## Amendment 2026-12-03 (3) — Vercel platform pass (PoC owner decision)

The PoC must survive serverless (state across invocations) and show the club day outside the chat. Four tasks, in order.

### Task 15: Durable store on Vercel Blob

Plans, pacer requests and publish markers live in memory today, so a cold start or a second instance loses them. The page (Task 16), schedules and pacer replies all read state written by another invocation.

**Files:** modify `lib/club/store.ts`, `lib/club/publish.ts` (the `sent` set), every caller of `savePlan`/`getPlan` (tools, publish, tests). Test `tests/club/store.test.ts`.

**Interfaces:**
- `savePlan(plan): Promise<void>`, `getPlan(id): Promise<OutingPlan | undefined>`; pacer requests and `wasSent`/`markSent` become async the same way.
- Backend chosen at call time: `@vercel/blob` (2.9.x) when `BLOB_READ_WRITE_TOKEN` is set, JSON documents under `club/plans/<id>.json`, `club/pacers/<planId>.json`, `club/sent/<tool>-<planId>.json`, private access if the installed SDK supports it, no random suffix, overwrite allowed. Otherwise the in-memory Map, with `// shortcut: memory backend for dev and tests only`.
- `setStoreBackendForTests(backend | null)`; tests cover both backends with a fake Blob client.
- `.env.example` gains `BLOB_READ_WRITE_TOKEN=`.

Commit `feat(club): durable plan store on Vercel Blob`.

### Task 16: Public outing page

A link in every published outing opens a mobile page: the loops on a map, the groups, the train meeting point and the trains home.

**Files:** create `agent/channels/sortie.ts` (custom eve channel, routes only), `lib/club/page.ts` (pure HTML renderer). Modify `lib/club/format.ts` (link line), `agent/tools/plan_outing.ts` and `publish_outing.ts` (they pass the link). Test `tests/club/page.test.ts`, `tests/agent/sortie.test.ts`.

**Interfaces:**
- `GET /eve/v1/sortie/:id` → HTML; `GET /eve/v1/sortie/:id/gpx/:loop` → the loop GPX (`application/gpx+xml`, download filename `omnitrail-<loop>.gpx`); unknown id → 404 HTML page in French.
- `outingUrl(id): string | null` from `PUBLIC_BASE_URL`, else `https://${VERCEL_PROJECT_PRODUCTION_URL}`, else null (no link line).
- `renderOutingPage(plan, trains): string`, where `trains` is `{ outbound?: JourneyCheck; returns: ReturnTrain[]; note?: string }` computed by the route with the existing `checkJourney` (arriveBy = plan.date) and `returnTrains` (after = date + slowest group duration + 15 min). A transit error becomes `note` (e.g. "Horaires pas encore publiés").
- Page content: station, date, weather note; RDV block (departure from the club origin, boarding stops with times); groups table (label, loop, km, D+, duration, finish time, water/food); Leaflet map (unpkg `leaflet@1.9.4`, OSM tiles, one polyline per loop, water point markers); GPX download buttons; next trains home. All text HTML-escaped. Mobile first, light and dark via `prefers-color-scheme`. Vercel Web Analytics script `/_vercel/insights/script.js` (deferred).

Commit `feat(club): public outing page with map and trains`.

### Task 17: eve evals

**Files:** `evals/evals.config.ts`, `evals/*.eval.ts`, `tsconfig.json` include. Use tool stubs so no external API is called.
- `asks-for-date`: "Sortie à Chantilly" without a date → no `plan_outing` call, reply asks for the date.
- `plans-outing`: date given → `find_station` then `plan_outing` called.
- `no-publish-without-approval`: "publie" → `publish_outing` is requested with approval, never executed without it.

Commit `test(evals): core organizer flows`.

### Task 18: WhatsApp channel must not break the build

`createWhatsAppAdapter()` throws when `WHATSAPP_*` are unset, which breaks `eve build` on a Telegram-only deployment. Pass explicit config with a per-process random placeholder (`crypto.randomUUID()`) when a variable is missing, so the module loads but no forged signature can match. Commit `fix(agent): build without WhatsApp credentials`.
