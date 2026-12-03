import { fetchWeather, type HourlyWeather } from '../omnitrail/weatherClient';
import { WEATHER_HORIZON_DAYS, parisWallClockMs, parseLocalStart } from './planner';

// Rain, wind and temperature limits used to build the French verdicts.
export const RAIN_MM_THRESHOLD = 1;
export const STRONG_WIND_KMH_THRESHOLD = 40;
export const HEAT_C_THRESHOLD = 25;
export const FROST_C_THRESHOLD = 0;
export const DEFAULT_DURATION_HOURS = 2;

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const WEATHER_UNAVAILABLE_NOTE = 'Prévisions météo indisponibles pour cette sortie.';

export type WeatherWindow = {
  startMs: number;
  endMs: number;
};

export type WeatherSummary = {
  maxTempC: number;
  minTempC: number;
  precipitationMm: number;
  maxPrecipitationProbabilityPct: number | null;
  maxWindKmh: number | null;
  rainyHours: number;
  verdicts: string[];
};

export type WeatherCheck =
  | { status: 'ok'; summary: WeatherSummary }
  | { status: 'unavailable'; note: string };

export type WeatherDeps = {
  fetchWeather: typeof fetchWeather;
  now: () => Date;
};

const round1 = (value: number) => Math.round(value * 10) / 10;
const format1 = (value: number) => String(round1(value));

// Pure aggregation over the hourly forecast, limited to the outing window.
export function summarizeWeather(
  hourly: HourlyWeather[],
  window: WeatherWindow,
): WeatherSummary | null {
  const hours = hourly.filter((hour) => {
    const ms = hour.timestampSec * 1000;
    return ms >= window.startMs && ms < window.endMs;
  });
  if (hours.length === 0) return null;

  const temperatures = hours.map((hour) => round1(hour.temperatureC));
  const maxTempC = Math.max(...temperatures);
  const minTempC = Math.min(...temperatures);
  const precipitationMm = round1(
    hours.reduce((total, hour) => total + (hour.precipitationMm ?? 0), 0),
  );
  const rainyHours = hours.filter(
    (hour) => hour.isRaining || (hour.precipitationMm ?? 0) > 0,
  ).length;

  const probabilities = hours
    .map((hour) => hour.precipitationProbabilityPct)
    .filter((value): value is number => value !== undefined);
  const maxPrecipitationProbabilityPct =
    probabilities.length > 0 ? Math.round(Math.max(...probabilities)) : null;

  const winds = hours
    .map((hour) => hour.windSpeedKmh)
    .filter((value): value is number => value !== undefined);
  const maxWindKmh = winds.length > 0 ? round1(Math.max(...winds)) : null;

  const verdicts: string[] = [];
  if (precipitationMm >= RAIN_MM_THRESHOLD) {
    verdicts.push(`Pluie prévue (${format1(precipitationMm)} mm)`);
  } else if (rainyHours > 0) {
    verdicts.push('Pluie prévue');
  }
  if (maxWindKmh !== null && maxWindKmh >= STRONG_WIND_KMH_THRESHOLD) {
    verdicts.push(`Vent fort (${format1(maxWindKmh)} km/h)`);
  }
  if (maxTempC > HEAT_C_THRESHOLD) {
    verdicts.push(`Chaleur (>${HEAT_C_THRESHOLD} °C)`);
  }
  if (minTempC < FROST_C_THRESHOLD) {
    verdicts.push(`Gel (<${FROST_C_THRESHOLD} °C)`);
  }

  return {
    maxTempC,
    minTempC,
    precipitationMm,
    maxPrecipitationProbabilityPct,
    maxWindKmh,
    rainyHours,
    verdicts,
  };
}

export async function checkWeather(
  input: { lat: number; lon: number; date: string; durationHours?: number },
  deps: WeatherDeps,
): Promise<WeatherCheck> {
  const durationHours = input.durationHours ?? DEFAULT_DURATION_HOURS;
  const startMs = parseLocalStart(input.date);
  const nowMs = parisWallClockMs(deps.now());

  if (startMs < nowMs) {
    return {
      status: 'unavailable',
      note: 'La date demandée est déjà passée : aucune prévision à vérifier.',
    };
  }

  const horizonDays = Math.floor(startMs / MS_PER_DAY) - Math.floor(nowMs / MS_PER_DAY);
  if (horizonDays > WEATHER_HORIZON_DAYS) {
    return {
      status: 'unavailable',
      note: `Prévisions indisponibles au-delà de ${WEATHER_HORIZON_DAYS} jours : revérifie plus près de la sortie.`,
    };
  }

  // fetchWeather works a whole day at a time; cover the whole window.
  const days = Math.max(1, Math.ceil(durationHours / 24));
  let hourly: HourlyWeather[] = [];
  try {
    hourly = await deps.fetchWeather(input.lat, input.lon, new Date(startMs), days);
  } catch {
    return { status: 'unavailable', note: WEATHER_UNAVAILABLE_NOTE };
  }

  const summary = summarizeWeather(hourly, {
    startMs,
    endMs: startMs + durationHours * MS_PER_HOUR,
  });
  if (!summary) return { status: 'unavailable', note: WEATHER_UNAVAILABLE_NOTE };

  return { status: 'ok', summary };
}
