import { getDistance } from 'geolib';
import type { GpxPoint, AidStation } from './types';

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: {
    amenity?: string;
    natural?: string;
    waterway?: string;
    name?: string;
    shop?: string;
    tourism?: string;
    landuse?: string;
    opening_hours?: string;
  };
}

interface OverpassResponse {
  elements: OverpassElement[];
}

// Tag selectors shared by the bbox (fetchPOIs) and around (fetchPOIsAround) queries.
const POI_TAGS = [
  'nwr["amenity"="drinking_water"]',
  'nwr["amenity"="fountain"]',
  'nwr["natural"="spring"]',
  'nwr["waterway"="stream"]',
  'nwr["landuse"="cemetery"]',
  'nwr["amenity"="grave_yard"]',
  'nwr["shop"="convenience"]',
  'nwr["shop"="supermarket"]',
  'nwr["shop"="bakery"]',
  'nwr["tourism"="alpine_hut"]',
  'nwr["amenity"="restaurant"]',
  'nwr["amenity"="cafe"]',
  'nwr["amenity"="pub"]',
  'nwr["amenity"="fast_food"]',
];

function buildPoiQuery(filter: string): string {
  const selectors = POI_TAGS.map((tag) => `${tag}(${filter});`).join('\n        ');
  return `
      [out:json][timeout:90];
      (
        ${selectors}
      );
      out center;
    `;
}

// Maps a raw Overpass element to an AidStation. `distanceM` is the distance the
// caller measured between the station and the reference (track or center).
function toAidStation(element: OverpassElement, distanceM: number): AidStation | null {
  const elLat = element.center?.lat || element.lat;
  const elLon = element.center?.lon || element.lon;
  if (!elLat || !elLon) return null;

  const isMealOnly = element.tags?.amenity === 'restaurant' ||
                     element.tags?.amenity === 'cafe' ||
                     element.tags?.amenity === 'pub' ||
                     element.tags?.amenity === 'fast_food';

  const hasFood = element.tags?.shop === 'convenience' ||
                  element.tags?.shop === 'supermarket' ||
                  element.tags?.shop === 'bakery' ||
                  element.tags?.tourism === 'alpine_hut' ||
                  isMealOnly;

  const hasWater = element.tags?.amenity === 'drinking_water' ||
                   element.tags?.amenity === 'fountain' ||
                   element.tags?.natural === 'spring' ||
                   element.tags?.waterway === 'stream' ||
                   element.tags?.landuse === 'cemetery' ||
                   element.tags?.amenity === 'grave_yard' ||
                   element.tags?.tourism === 'alpine_hut' ||
                   hasFood;

  let typeFr = 'Point d\'eau';
  if (element.tags?.shop) {
    typeFr = 'Supérette / Magasin';
  } else if (isMealOnly) {
    typeFr = 'Restauration';
  } else if (element.tags?.tourism === 'alpine_hut') {
    typeFr = 'Refuge';
  } else if (element.tags?.waterway === 'stream') {
    typeFr = 'Cours d\'eau';
  } else if (element.tags?.landuse === 'cemetery' || element.tags?.amenity === 'grave_yard') {
    typeFr = 'Cimetière';
  } else if (element.tags?.amenity === 'drinking_water') {
    typeFr = 'Eau potable';
  } else if (element.tags?.amenity === 'fountain' || element.tags?.natural === 'spring') {
    typeFr = 'Fontaine';
  }

  return {
    id: `${element.type}/${element.id}`,
    name: element.tags?.name || typeFr,
    lat: elLat,
    lon: elLon,
    type: typeFr,
    distanceFromTrackM: distanceM,
    hasWater,
    hasFood,
    isMealOnly,
    openingHours: element.tags?.opening_hours,
  };
}

async function executeOverpassQuery(
  query: string, 
  onProgress?: (message: string, type: 'info' | 'error' | 'success') => void
): Promise<Response> {
  const reqInit = (signal: AbortSignal) => ({
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'OmniTrail - Web/1.0 - https://github.com/omni-trail',
      'Accept': 'application/json'
    },
    body: 'data=' + encodeURIComponent(query),
    signal
  });

  const servers = [
    { name: 'Serveur OSM Principal (LZ4)', url: 'https://lz4.overpass-api.de/api/interpreter' },
    { name: 'Serveur OSM Secondaire', url: 'https://overpass-api.de/api/interpreter' },
    { name: 'Serveur OSM Kumi Systems', url: 'https://overpass.kumi.systems/api/interpreter' }
  ];

  let lastError: any = null;

  for (const server of servers) {
    const controller = new AbortController();
    const timeoutMs = 15000; // 15 s: Overpass routinely needs more than a few seconds
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    
    onProgress?.(`Overpass : essai de connexion sur ${server.name}...`, 'info');
    try {
      const response = await fetch(server.url, reqInit(controller.signal));
      clearTimeout(timeoutId);
      if (response.ok) {
        onProgress?.(`Overpass : Réponse reçue avec succès depuis ${server.name}.`, 'success');
        return response;
      } else {
        onProgress?.(`Overpass : ${server.name} a retourné une erreur (Status: ${response.status}).`, 'error');
        lastError = new Error(`Status: ${response.status}`);
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      const isTimeout = err.name === 'AbortError';
      const errMsg = isTimeout ? `Délai d'attente dépassé (timeout ${timeoutMs / 1000}s)` : (err.message || err);
      onProgress?.(`Overpass : Échec sur ${server.name} (${errMsg}).`, 'error');
      lastError = err;
    }
  }

  throw lastError || new Error('Overpass servers unreachable');
}

/**
 * Fetches Points of Interest (water, shops, huts) within the bounding box
 * of the provided GPX track, and filters them to only those close to the track.
 */
export async function fetchPOIs(
  points: GpxPoint[], 
  maxDistanceMeters = 1000,
  onProgress?: (message: string, type: 'info' | 'error' | 'success') => void
): Promise<AidStation[]> {
  if (points.length === 0) return [];
  
  // We chunk the points array into chunks of 1500 points to avoid massive bounding boxes
  const CHUNK_SIZE = 1500;
  const allStations = new Map<string, AidStation>();
  const totalChunks = Math.ceil(points.length / CHUNK_SIZE);

  onProgress?.(`Recherche OSM : découpage du tracé en ${totalChunks} tronçon(s) pour requêtes spatiales Overpass...`, 'info');

  for (let i = 0; i < points.length; i += CHUNK_SIZE) {
    const chunk = points.slice(i, i + CHUNK_SIZE);
    const chunkIndex = Math.floor(i / CHUNK_SIZE) + 1;
    
    // 1. Build Bounding Box for the chunk
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;

    for (const p of chunk) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }

    const bbox = `${minLat},${minLon},${maxLat},${maxLon}`;
    onProgress?.(`[Tronçon ${chunkIndex}/${totalChunks}] Envoi de la requête Overpass (BBox: ${minLat.toFixed(4)}, ${minLon.toFixed(4)} ➔ ${maxLat.toFixed(4)}, ${maxLon.toFixed(4)})...`, 'info');

    // 2. Build Overpass QL Query
    const query = buildPoiQuery(bbox);

    let response: Response;
    try {
      response = await executeOverpassQuery(query);
    } catch (err: any) {
      onProgress?.(`[Tronçon ${chunkIndex}/${totalChunks}] ⚠️ Le serveur OSM Overpass a rejeté la requête ou expiré : ${err.message || err}`, 'error');
      continue;
    }

    const data = (await response.json()) as OverpassResponse;
    onProgress?.(`[Tronçon ${chunkIndex}/${totalChunks}] Réception de ${data.elements.length} éléments bruts depuis OSM. Filtrage par distance...`, 'info');

    let addedInThisChunk = 0;
    for (const element of data.elements) {
      const id = `${element.type}/${element.id}`;
      if (allStations.has(id)) continue;

      const elLat = element.center?.lat || element.lat;
      const elLon = element.center?.lon || element.lon;
      if (!elLat || !elLon) continue;

      let minDistance = Infinity;
      for (const p of chunk) {
        const d = getDistance(
          { latitude: p.lat, longitude: p.lon },
          { latitude: elLat, longitude: elLon }
        );
        if (d < minDistance) minDistance = d;
      }

      if (minDistance <= maxDistanceMeters) {
        const station = toAidStation(element, minDistance);
        if (!station) continue;
        allStations.set(id, station);
        addedInThisChunk++;
      }
    }

    onProgress?.(`[Tronçon ${chunkIndex}/${totalChunks}] Filtrage terminé : ${addedInThisChunk} point(s) retenu(s) à moins de ${maxDistanceMeters}m de la trace.`, 'success');

    // Add a polite delay between chunks to avoid rate limiting
    if (i + CHUNK_SIZE < points.length) {
      onProgress?.(`[Tronçon ${chunkIndex}/${totalChunks}] Temporisation de 1,2s pour préserver les serveurs OSM...`, 'info');
      await new Promise(r => setTimeout(r, 1200));
    }
  }

  // Convert map to array and sort by distance from track
  const result = Array.from(allStations.values());
  result.sort((a, b) => (a.distanceFromTrackM || 0) - (b.distanceFromTrackM || 0));
  return result;
}

/**
 * Fetches Points of Interest (water, shops, huts) in one Overpass query within
 * `radiusMeters` of a center point. The plan filters by distance to the track
 * itself, so `distanceFromTrackM` here is the distance to the center.
 */
export async function fetchPOIsAround(
  center: { lat: number; lon: number },
  radiusMeters: number,
  onProgress?: (message: string, type: 'info' | 'error' | 'success') => void,
): Promise<AidStation[]> {
  const filter = `around:${radiusMeters},${center.lat},${center.lon}`;
  onProgress?.(
    `Recherche OSM : requête Overpass autour du point (${center.lat.toFixed(4)}, ${center.lon.toFixed(4)}) dans un rayon de ${radiusMeters} m...`,
    'info',
  );

  let response: Response;
  try {
    response = await executeOverpassQuery(buildPoiQuery(filter), onProgress);
  } catch (err: any) {
    onProgress?.(`⚠️ Échec de la recherche de points d'eau Overpass : ${err.message || err}`, 'error');
    throw err;
  }

  const data = (await response.json()) as OverpassResponse;
  const stations = new Map<string, AidStation>();

  for (const element of data.elements) {
    const elLat = element.center?.lat || element.lat;
    const elLon = element.center?.lon || element.lon;
    if (!elLat || !elLon) continue;

    const dist = getDistance(
      { latitude: center.lat, longitude: center.lon },
      { latitude: elLat, longitude: elLon },
    );
    const station = toAidStation(element, dist);
    if (!station) continue;
    stations.set(station.id, station);
  }

  onProgress?.(
    `Analyse OSM : ${stations.size} point(s) trouvé(s) dans un rayon de ${radiusMeters} m.`,
    'success',
  );
  const result = Array.from(stations.values());
  return result.sort((a, b) => (a.distanceFromTrackM || 0) - (b.distanceFromTrackM || 0));
}

/**
 * Fetches campsites and alpine huts around a specific GPS coordinate.
 */
export async function fetchCampsites(
  lat: number, 
  lon: number, 
  radiusMeters = 3000,
  onProgress?: (message: string, type: 'info' | 'error' | 'success') => void
): Promise<AidStation[]> {
  const query = `
    [out:json][timeout:90];
    (
      nwr["tourism"="camp_site"](around:${radiusMeters},${lat},${lon});
      nwr["tourism"="alpine_hut"](around:${radiusMeters},${lat},${lon});
      nwr["tourism"="chalet"](around:${radiusMeters},${lat},${lon});
    );
    out center;
  `;

  let response: Response;
  try {
    response = await executeOverpassQuery(query, onProgress);
  } catch (err: any) {
    onProgress?.(`⚠️ Échec Overpass d'hébergements : ${err.message || err}. Bivouac sauvage par défaut.`, 'error');
    return [];
  }

  const data = (await response.json()) as OverpassResponse;
  const stations: AidStation[] = [];

  for (const element of data.elements) {
    const elLat = element.center?.lat || element.lat;
    const elLon = element.center?.lon || element.lon;
    if (!elLat || !elLon) continue;

    const dist = getDistance(
      { latitude: lat, longitude: lon },
      { latitude: elLat, longitude: elLon }
    );

    let typeFr = 'Campement';
    if (element.tags?.tourism === 'alpine_hut' || element.tags?.tourism === 'chalet') {
      typeFr = 'Refuge / Chalet';
    } else if (element.tags?.tourism === 'camp_site') {
      typeFr = 'Camping';
    }

    stations.push({
      id: `${element.type}/${element.id}`,
      name: element.tags?.name || typeFr,
      lat: elLat,
      lon: elLon,
      type: typeFr,
      distanceFromTrackM: dist,
      hasWater: true,
      hasFood: false,
      isMealOnly: false,
      openingHours: element.tags?.opening_hours,
    });
  }

  onProgress?.(`Analyse OSM : ${stations.length} hébergement(s) trouvé(s) dans un rayon de ${radiusMeters}m.`, 'success');
  return stations.sort((a, b) => (a.distanceFromTrackM || 0) - (b.distanceFromTrackM || 0));
}

/**
 * Fetches food options (restaurants, shops, bakeries) around a specific GPS coordinate.
 */
export async function fetchFoodAround(
  lat: number, 
  lon: number, 
  radiusMeters = 2000,
  onProgress?: (message: string, type: 'info' | 'error' | 'success') => void
): Promise<AidStation[]> {
  const query = `
    [out:json][timeout:25];
    (
      nwr["shop"="convenience"](around:${radiusMeters},${lat},${lon});
      nwr["shop"="supermarket"](around:${radiusMeters},${lat},${lon});
      nwr["shop"="bakery"](around:${radiusMeters},${lat},${lon});
      nwr["amenity"="restaurant"](around:${radiusMeters},${lat},${lon});
      nwr["amenity"="cafe"](around:${radiusMeters},${lat},${lon});
      nwr["amenity"="pub"](around:${radiusMeters},${lat},${lon});
      nwr["amenity"="fast_food"](around:${radiusMeters},${lat},${lon});
    );
    out center;
  `;

  let response: Response;
  try {
    response = await executeOverpassQuery(query, onProgress);
  } catch (err) {
    onProgress?.(`⚠️ Échec de la recherche de restauration Overpass : utilisation des réserves.`, 'error');
    return [];
  }

  const data = (await response.json()) as OverpassResponse;
  const stations: AidStation[] = [];

  for (const element of data.elements) {
    const elLat = element.center?.lat || element.lat;
    const elLon = element.center?.lon || element.lon;
    if (!elLat || !elLon) continue;

    const dist = getDistance(
      { latitude: lat, longitude: lon },
      { latitude: elLat, longitude: elLon }
    );

    let typeFr = 'Supérette / Magasin';
    if (element.tags?.amenity) typeFr = 'Restauration';

    stations.push({
      id: `${element.type}/${element.id}`,
      name: element.tags?.name || typeFr,
      lat: elLat,
      lon: elLon,
      type: typeFr,
      distanceFromTrackM: dist,
      hasWater: true,
      hasFood: true,
      isMealOnly: !!element.tags?.amenity,
      openingHours: element.tags?.opening_hours,
    });
  }

  onProgress?.(`Analyse OSM : ${stations.length} commerce(s)/restauration(s) trouvé(s) dans un rayon de ${radiusMeters}m.`, 'success');
  return stations.sort((a, b) => (a.distanceFromTrackM || 0) - (b.distanceFromTrackM || 0));
}

export async function fetchRadar(minLat: number, minLon: number, maxLat: number, maxLon: number): Promise<AidStation[]> {
  const bbox = `${minLat},${minLon},${maxLat},${maxLon}`;
  const query = `
    [out:json][timeout:90];
    (
      nwr["tourism"="camp_site"](${bbox});
      nwr["tourism"="alpine_hut"](${bbox});
      nwr["tourism"="hotel"](${bbox});
      nwr["shop"="supermarket"](${bbox});
      nwr["shop"="convenience"](${bbox});
      nwr["shop"="bakery"](${bbox});
      nwr["amenity"="restaurant"](${bbox});
      nwr["amenity"="drinking_water"](${bbox});
    );
    out center;
  `;

  const response = await executeOverpassQuery(query);

  const data = (await response.json()) as OverpassResponse;
  return data.elements.map(el => {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat === undefined || lon === undefined) return null;

    let type: AidStation['type'] = 'WATER';
    if (el.tags?.shop || el.tags?.amenity === 'restaurant') type = 'FOOD';
    if (el.tags?.tourism) type = 'OTHER';

    const station: AidStation = {
      id: `${el.type}/${el.id}`,
      lat, lon,
      type,
      name: el.tags?.name || 'Inconnu',
      openingHours: el.tags?.opening_hours,
      distanceFromTrackM: 0,
      hasWater: type === 'WATER',
      hasFood: type === 'FOOD',
      isMealOnly: false,
    };
    return station;
  }).filter((x): x is AidStation => x !== null);
}
