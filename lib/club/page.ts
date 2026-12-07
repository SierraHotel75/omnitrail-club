import type { JourneyCheck, ReturnTrain } from './transit';
import type { LoopPlan, OutingPlan } from './planner';
import {
  decimal,
  duration,
  formatDay,
  formatFinishTime,
  formatTime,
  groupLabel,
  liters,
} from './format';
import { parseGpxContent } from '../omnitrail/gpxParser';
import type { GpxPoint } from '../omnitrail/types';
import type { LoopId } from './types';

export type OutingPageTrains = {
  outbound?: JourneyCheck;
  returns: ReturnTrain[];
  note?: string;
};

const LOOP_LABEL: Record<LoopId, string> = {
  discovery: 'Découverte',
  main: 'Principale',
};

const LOOP_COLOR: Record<LoopId, string> = {
  discovery: '#0ea5e9',
  main: '#e4572e',
};

// The GPX from ORS can hold thousands of points; a phone map only needs a few
// hundred of them to draw the same line.
const MAX_MAP_POINTS = 600;
const MAX_WATER_POINTS_SHOWN = 4;

// ----- URLs ----------------------------------------------------------------

// The public origin is explicit in production (PUBLIC_BASE_URL) or supplied by
// Vercel (VERCEL_PROJECT_PRODUCTION_URL, without scheme). No origin means no
// link line: local dev and tests stay quiet instead of publishing a broken URL.
export function outingUrl(id: string): string | null {
  const explicit = process.env.PUBLIC_BASE_URL?.trim();
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const base = explicit || (vercel ? `https://${vercel}` : '');
  if (!base) return null;

  return `${base.replace(/\/+$/, '')}/eve/v1/sortie/${encodeURIComponent(id)}`;
}

// ----- Time helpers --------------------------------------------------------

function shiftLocalTime(value: string, minutes: number): string {
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const [hours, mins] = time.split(':').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day, hours, mins + minutes));
  const pad = (part: number) => String(part).padStart(2, '0');
  return (
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}` +
    `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`
  );
}

// Trains home leave after the slowest group finishes, plus 15 minutes to reach
// the platform.
export function returnAfter(plan: Pick<OutingPlan, 'date' | 'groups'>): string {
  const slowestHours = plan.groups.reduce(
    (slowest, group) => Math.max(slowest, group.durationHours),
    0,
  );
  return shiftLocalTime(plan.date, Math.round(slowestHours * 60) + 15);
}

// ----- Escaping ------------------------------------------------------------

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// JSON inside <script> must not be able to close the tag.
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

// ----- Map data ------------------------------------------------------------

function haversineKm(a: GpxPoint, b: GpxPoint): number {
  const earthKm = 6371;
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthKm * Math.asin(Math.sqrt(h));
}

function cumulativeKm(points: GpxPoint[]): number[] {
  const distances: number[] = [];
  let total = 0;
  for (let index = 0; index < points.length; index += 1) {
    if (index > 0) total += haversineKm(points[index - 1], points[index]);
    distances.push(total);
  }
  return distances;
}

// Water points only carry a distance along the loop, so project them onto the
// track at that distance.
function pointAtKm(
  points: GpxPoint[],
  distances: number[],
  km: number,
): [number, number] | null {
  if (points.length === 0) return null;
  const target = Math.max(0, km);
  for (let index = 1; index < points.length; index += 1) {
    if (distances[index] >= target) {
      const span = distances[index] - distances[index - 1];
      const ratio = span > 0 ? (target - distances[index - 1]) / span : 0;
      const from = points[index - 1];
      const to = points[index];
      return [from.lat + (to.lat - from.lat) * ratio, from.lon + (to.lon - from.lon) * ratio];
    }
  }
  const last = points[points.length - 1];
  return [last.lat, last.lon];
}

function samplePoints(points: GpxPoint[]): [number, number][] {
  const step = Math.max(1, Math.ceil(points.length / MAX_MAP_POINTS));
  const sampled: [number, number][] = [];
  for (let index = 0; index < points.length; index += step) {
    sampled.push([points[index].lat, points[index].lon]);
  }
  const last = points[points.length - 1];
  if (sampled.length === 0 || sampled[sampled.length - 1][0] !== last.lat) {
    sampled.push([last.lat, last.lon]);
  }
  return sampled;
}

type MapLoop = {
  loop: LoopId;
  label: string;
  color: string;
  points: [number, number][];
  water: [number, number, string][];
};

function mapLoop(loop: LoopPlan): MapLoop {
  const points = parseGpxContent(loop.gpx);
  const distances = cumulativeKm(points);
  const water = loop.waterPoints
    .map((point) => {
      const position = pointAtKm(points, distances, point.kmFromStart);
      return position ? ([...position, point.name] as [number, number, string]) : null;
    })
    .filter((point): point is [number, number, string] => point !== null);

  return {
    loop: loop.loop,
    label: `Boucle ${LOOP_LABEL[loop.loop]}`,
    color: LOOP_COLOR[loop.loop],
    points: points.length > 0 ? samplePoints(points) : [],
    water,
  };
}

// ----- Page pieces ---------------------------------------------------------

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #f6f4ef;
  --surface: #ffffff;
  --text: #191b18;
  --muted: #5f6359;
  --border: #ddd8cb;
  --accent: #1d6b47;
  --accent-contrast: #ffffff;
  --accent-soft: #e3efe7;
  --warn: #8a4b00;
  --radius: 14px;
  --gutter: 16px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #11130f;
    --surface: #1b1e18;
    --text: #f2f1ea;
    --muted: #a6aa9e;
    --border: #34382e;
    --accent: #74d3a0;
    --accent-contrast: #0d120e;
    --accent-soft: #1f2c24;
    --warn: #f0b46b;
  }
}
* { box-sizing: border-box; }
html, body { max-width: 100%; overflow-x: hidden; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  -webkit-text-size-adjust: 100%;
}
main { max-width: 720px; margin: 0 auto; padding: 24px var(--gutter) 48px; }
h1 { font-size: 1.6rem; line-height: 1.2; margin: 0 0 6px; overflow-wrap: anywhere; }
h2 { font-size: 1.15rem; margin: 32px 0 10px; }
h3 { font-size: 1rem; margin: 0; }
p { margin: 8px 0; overflow-wrap: anywhere; }
a { color: var(--accent); }
.subtitle { color: var(--muted); margin: 0; }
.note { color: var(--warn); font-weight: 600; }
.warn { color: var(--warn); margin: 8px 0; padding-left: 20px; }
.stops, .trains { list-style: none; padding: 0; margin: 8px 0; }
.stops li, .trains li {
  display: flex; justify-content: space-between; gap: 12px;
  padding: 7px 0; border-bottom: 1px dashed var(--border);
}
.stops li:last-child, .trains li:last-child { border-bottom: 0; }
.stops span:first-child { overflow-wrap: anywhere; }
.muted { color: var(--muted); }
.replaced { padding: 12px 14px; border: 2px solid currentColor; border-radius: 8px; font-weight: 600; }
.table { width: 100%; border-collapse: collapse; margin-top: 4px; }
.table thead { display: none; }
.table tbody tr {
  display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px;
  padding: 12px; margin-top: 10px;
  border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
}
.table td { display: block; padding: 0; }
.table td::before {
  content: attr(data-label); display: block;
  font-size: 0.7rem; letter-spacing: 0.05em; text-transform: uppercase; color: var(--muted);
}
.table td:first-child { grid-column: 1 / -1; font-weight: 700; font-size: 1.05rem; }
.table td:first-child::before { content: none; }
.loop { padding: 14px 0; border-top: 1px solid var(--border); }
.loop:first-of-type { border-top: 0; padding-top: 0; }
.loop-head { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; justify-content: space-between; }
.button {
  display: inline-block; margin-top: 10px; padding: 10px 14px; border-radius: 10px;
  background: var(--accent); color: var(--accent-contrast); font-weight: 600; text-decoration: none;
}
#map {
  width: 100%; height: min(60vh, 420px); min-height: 280px; margin-top: 16px;
  border: 1px solid var(--border); border-radius: var(--radius); background: var(--accent-soft);
}
@media (min-width: 720px) {
  .table thead { display: table-header-group; }
  .table tbody tr { display: table-row; margin-top: 0; border: 0; border-radius: 0; background: none; }
  .table th, .table td {
    display: table-cell; padding: 8px 6px; text-align: left; vertical-align: top;
    border-bottom: 1px solid var(--border);
  }
  .table th { color: var(--muted); font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; }
  .table td::before { content: none; }
  .table td:first-child { font-size: 1rem; }
}
`;

const MAP_SCRIPT = `
(function () {
  var source = document.getElementById("loop-data");
  if (!source || !window.L) return;
  var loops = JSON.parse(source.textContent);
  var map = L.map("map", { scrollWheelZoom: false });
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(map);
  var bounds = [];
  // OpenStreetMap names are untrusted: Leaflet renders a string popup as HTML.
  function text(value) {
    var node = document.createElement("span");
    node.textContent = value;
    return node;
  }
  loops.forEach(function (loop) {
    if (loop.points.length > 0) {
      L.polyline(loop.points, { color: loop.color, weight: 4, opacity: 0.85 })
        .bindPopup(loop.label)
        .addTo(map);
      bounds = bounds.concat(loop.points);
    }
    loop.water.forEach(function (point) {
      L.circleMarker([point[0], point[1]], {
        radius: 5, color: "#1d4ed8", fillColor: "#3b82f6", fillOpacity: 0.9
      }).bindPopup(text("Point d'eau : " + point[2])).addTo(map);
    });
  });
  if (bounds.length > 0) map.fitBounds(bounds, { padding: [16, 16] });
  else map.setView([CENTER_LAT, CENTER_LON], 13);
})();
`;

function waterSummary(loop: LoopPlan, unavailable: boolean): string {
  if (loop.waterPoints.length === 0) {
    return unavailable
      ? "Points d'eau indisponibles (OpenStreetMap ne répond pas), prévoir de l'autonomie."
      : "Aucun point d'eau trouvé sur cette boucle.";
  }

  const shown = loop.waterPoints
    .slice(0, MAX_WATER_POINTS_SHOWN)
    .map((point) => `km ${decimal(point.kmFromStart)} ${point.name}`);
  const hidden = loop.waterPoints.length - shown.length;
  return `Points d'eau : ${shown.join(', ')}${hidden > 0 ? `, … et ${hidden} autres` : ''}`;
}

function renderGroups(plan: OutingPlan): string {
  if (plan.groups.length === 0) return '';

  const rows = plan.groups
    .map((group) => {
      const loop = plan.loops.find((candidate) => candidate.loop === group.loop);
      const distance = loop ? `${decimal(loop.actualKm)} km` : '—';
      const elevation = loop ? `D+ ${Math.round(loop.elevationGainM)} m` : '—';
      const food =
        group.supplies.foodKcal === 0
          ? 'aucune'
          : `${group.supplies.foodKcal} kcal (${group.supplies.gels} gel${group.supplies.gels > 1 ? 's' : ''})`;

      const cell = (label: string, value: string, className = '') =>
        `<td data-label="${escapeHtml(label)}"${className ? ` class="${className}"` : ''}>${escapeHtml(value)}</td>`;

      return `<tr>
${cell('Groupe', groupLabel(group.group))}
${cell('Boucle', LOOP_LABEL[group.loop])}
${cell('Distance', distance)}
${cell('Dénivelé', elevation)}
${cell('Durée', duration(group.durationHours))}
${cell('Arrivée', formatFinishTime(group.finishTime))}
${cell('Eau', `${liters(group.supplies.waterCarryMl)} au départ`)}
${cell('Nourriture', food)}
</tr>`;
    })
    .join('\n');

  return `<section aria-labelledby="groups-title">
<h2 id="groups-title">Groupes</h2>
<table class="table">
<thead>
<tr><th>Groupe</th><th>Boucle</th><th>Distance</th><th>Dénivelé</th><th>Durée</th><th>Arrivée</th><th>Eau</th><th>Nourriture</th></tr>
</thead>
<tbody>
${rows}
</tbody>
</table>
</section>`;
}

function renderWeather(plan: OutingPlan): string {
  const parts: string[] = [];
  if (plan.maxTempC !== null) {
    parts.push(`<p>Météo : jusqu'à ${escapeHtml(String(Math.round(plan.maxTempC)))} °C.</p>`);
  } else {
    parts.push('<p class="muted">Météo indisponible.</p>');
  }
  if (plan.weatherNote) parts.push(`<p class="note">⚠️ ${escapeHtml(plan.weatherNote)}</p>`);
  return parts.join('\n');
}

function renderOutbound(trains: OutingPageTrains): string {
  const outbound = trains.outbound;
  if (!outbound) return '';

  const lines: string[] = [];
  if (outbound.departure && outbound.arrival) {
    lines.push(
      `<p>Train direct : départ ${escapeHtml(formatTime(outbound.departure))} → arrivée ${escapeHtml(formatTime(outbound.arrival))}.</p>`,
    );
  } else if (outbound.status === 'no_journey') {
    lines.push("<p class=\"note\">Aucun train direct trouvé pour l'aller.</p>");
  }

  if (outbound.boardings.length > 0) {
    const stops = outbound.boardings
      .map(
        (boarding) =>
          `<li><span>${escapeHtml(boarding.stationName)}</span><span>${escapeHtml(formatFinishTime(boarding.departure))}</span></li>`,
      )
      .join('\n');
    lines.push('<p class="muted">Montées possibles :</p>');
    lines.push(`<ul class="stops">\n${stops}\n</ul>`);
  }

  if (outbound.disruptions.length > 0) {
    const items = outbound.disruptions.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n');
    lines.push(`<ul class="warn">\n${items}\n</ul>`);
  }

  return lines.join('\n');
}

function renderReturns(trains: OutingPageTrains): string {
  if (trains.note) return `<p class="note">${escapeHtml(trains.note)}</p>`;

  if (trains.returns.length === 0) {
    return '<p class="muted">Aucun train retour trouvé après la fin de la sortie.</p>';
  }

  const items = trains.returns
    .map(
      (train) =>
        `<li><span>Départ ${escapeHtml(formatTime(train.departure))}</span><span>Arrivée ${escapeHtml(formatTime(train.arrival))}</span></li>`,
    )
    .join('\n');
  return `<ul class="trains">\n${items}\n</ul>`;
}

function renderLoops(plan: OutingPlan): string {
  return plan.loops
    .map((loop) => {
      // The page URL has no trailing slash, so the relative link must repeat the id.
      const download = `${encodeURIComponent(plan.id)}/gpx/${encodeURIComponent(loop.loop)}`;
      const trails =
        loop.trailShare === undefined ? '' : ` · ${Math.round(loop.trailShare * 100)} % sentiers`;
      return `<div class="loop">
<div class="loop-head">
<h3>Boucle ${escapeHtml(LOOP_LABEL[loop.loop])}</h3>
<span class="muted">${escapeHtml(decimal(loop.actualKm))} km · D+ ${escapeHtml(String(Math.round(loop.elevationGainM)))} m${escapeHtml(trails)}</span>
</div>
<p class="muted">${escapeHtml(waterSummary(loop, plan.waterDataUnavailable === true))}</p>
<a class="button" href="${download}" download="omnitrail-${escapeHtml(loop.loop)}.gpx">Télécharger le GPX</a>
</div>`;
    })
    .join('\n');
}

export function renderOutingPage(
  plan: OutingPlan,
  trains: OutingPageTrains,
  replacedBy?: string,
): string {
  const title = `${plan.station.name} — ${formatDay(plan.date)}`;
  const mapData = scriptJson(plan.loops.map(mapLoop));
  const mapScript = MAP_SCRIPT.replace('CENTER_LAT, CENTER_LON', `${plan.station.lat}, ${plan.station.lon}`);

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · OmniTrail Club</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>${STYLE}</style>
<script defer src="/_vercel/insights/script.js"></script>
</head>
<body>
<main>
${replacedBy ? `<p class="replaced" role="alert">Cette sortie a été modifiée. <a href="/eve/v1/sortie/${encodeURIComponent(replacedBy)}">Voir la version à jour</a></p>` : ''}
<header>
<h1>${escapeHtml(plan.station.name)}</h1>
<p class="subtitle">${escapeHtml(formatDay(plan.date))} · départ ${escapeHtml(formatTime(plan.date))}</p>
</header>

<section aria-labelledby="weather-title">
<h2 id="weather-title">Météo</h2>
${renderWeather(plan)}
</section>

<section aria-labelledby="meeting-title">
<h2 id="meeting-title">Rendez-vous</h2>
<p>Rendez-vous à <strong>${escapeHtml(plan.station.name)}</strong> à ${escapeHtml(formatTime(plan.date))}.</p>
${renderOutbound(trains)}
</section>

${renderGroups(plan)}

<section aria-labelledby="loops-title">
<h2 id="loops-title">Boucles</h2>
${renderLoops(plan)}
<div id="map" role="region" aria-label="Carte des boucles"></div>
</section>

<section aria-labelledby="returns-title">
<h2 id="returns-title">Trains retour</h2>
${renderReturns(trains)}
</section>
</main>
<script type="application/json" id="loop-data">${mapData}</script>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>${mapScript}</script>
</body>
</html>`;
}

export function renderNotFoundPage(
  message = 'Ce lien ne correspond à aucune sortie du club.',
): string {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sortie introuvable · OmniTrail Club</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header>
<h1>Sortie introuvable</h1>
<p class="subtitle">${escapeHtml(message)}</p>
</header>
<p>Demande le bon lien à l'organisateur de la sortie.</p>
<p><a href="/">Retour à l'accueil</a></p>
</main>
</body>
</html>`;
}
