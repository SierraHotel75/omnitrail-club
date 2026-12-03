import { describe, expect, it, vi } from 'vitest';
import type { HourlyWeather } from '../../lib/omnitrail/weatherClient';
import { checkWeather, summarizeWeather } from '../../lib/club/weather';

const NOW = new Date('2026-12-03T08:00:00Z'); // 09:00 in Europe/Paris

function ts(iso: string): number {
  return Math.floor(new Date(`${iso}Z`).getTime() / 1000);
}

function window(startIso: string, endIso: string) {
  return {
    startMs: new Date(`${startIso}Z`).getTime(),
    endMs: new Date(`${endIso}Z`).getTime(),
  };
}

describe('summarizeWeather', () => {
  it('aggregates only the hours inside the outing window', () => {
    const hourly: HourlyWeather[] = [
      { timestampSec: ts('2026-12-13T08:00:00'), temperatureC: 30, isRaining: false },
      {
        timestampSec: ts('2026-12-13T09:00:00'),
        temperatureC: 10,
        isRaining: false,
        precipitationMm: 0,
        precipitationProbabilityPct: 10,
        windSpeedKmh: 5,
      },
      {
        timestampSec: ts('2026-12-13T10:00:00'),
        temperatureC: 18,
        isRaining: true,
        precipitationMm: 4,
        precipitationProbabilityPct: 80,
        windSpeedKmh: 45,
      },
      { timestampSec: ts('2026-12-13T11:00:00'), temperatureC: 30, isRaining: false },
    ];

    const summary = summarizeWeather(
      hourly,
      window('2026-12-13T09:00:00', '2026-12-13T11:00:00'),
    );

    expect(summary).toEqual({
      maxTempC: 18,
      minTempC: 10,
      precipitationMm: 4,
      maxPrecipitationProbabilityPct: 80,
      maxWindKmh: 45,
      rainyHours: 1,
      verdicts: ['Pluie prévue (4 mm)', 'Vent fort (45 km/h)'],
    });
  });

  it('adds heat and frost verdicts with the documented thresholds', () => {
    const hourly: HourlyWeather[] = [
      { timestampSec: ts('2026-12-13T09:00:00'), temperatureC: 28, isRaining: false },
      { timestampSec: ts('2026-12-13T10:00:00'), temperatureC: -2, isRaining: false },
    ];

    const summary = summarizeWeather(
      hourly,
      window('2026-12-13T09:00:00', '2026-12-13T11:00:00'),
    );

    expect(summary?.verdicts).toEqual(['Chaleur (>25 °C)', 'Gel (<0 °C)']);
  });

  it('returns null when no hour falls inside the window', () => {
    const hourly: HourlyWeather[] = [
      { timestampSec: ts('2026-12-13T08:00:00'), temperatureC: 12, isRaining: false },
    ];

    expect(
      summarizeWeather(hourly, window('2026-12-13T09:00:00', '2026-12-13T11:00:00')),
    ).toBeNull();
  });

  it('tolerates hourly data without precipitation or wind fields', () => {
    const hourly: HourlyWeather[] = [
      { timestampSec: ts('2026-12-13T09:00:00'), temperatureC: 12, isRaining: true },
    ];

    const summary = summarizeWeather(
      hourly,
      window('2026-12-13T09:00:00', '2026-12-13T11:00:00'),
    );

    expect(summary).toMatchObject({
      precipitationMm: 0,
      maxPrecipitationProbabilityPct: null,
      maxWindKmh: null,
      rainyHours: 1,
      verdicts: ['Pluie prévue'],
    });
  });
});

describe('checkWeather', () => {
  function deps(hourly: HourlyWeather[] = []) {
    return {
      fetchWeather: vi.fn(async () => hourly),
      now: () => NOW,
    };
  }

  it('returns a French note for a date already in the past', async () => {
    const weatherDeps = deps();

    const result = await checkWeather(
      { lat: 48.84, lon: 2.37, date: '2026-12-02T09:00' },
      weatherDeps,
    );

    expect(result.status).toBe('unavailable');
    if (result.status === 'unavailable') expect(result.note).toContain('passée');
    expect(weatherDeps.fetchWeather).not.toHaveBeenCalled();
  });

  it('returns a French note beyond the forecast horizon', async () => {
    const weatherDeps = deps();

    const result = await checkWeather(
      { lat: 48.84, lon: 2.37, date: '2026-12-18T09:00' },
      weatherDeps,
    );

    expect(result.status).toBe('unavailable');
    if (result.status === 'unavailable') expect(result.note).toContain('14');
    expect(weatherDeps.fetchWeather).not.toHaveBeenCalled();
  });

  it('fetches one day and summarizes the outing window', async () => {
    const weatherDeps = deps([
      {
        timestampSec: ts('2026-12-05T09:00:00'),
        temperatureC: 9,
        isRaining: false,
        precipitationMm: 0,
        precipitationProbabilityPct: 5,
        windSpeedKmh: 12,
      },
      {
        timestampSec: ts('2026-12-05T10:00:00'),
        temperatureC: 11,
        isRaining: true,
        precipitationMm: 2,
        precipitationProbabilityPct: 70,
        windSpeedKmh: 20,
      },
    ]);

    const result = await checkWeather(
      { lat: 48.84, lon: 2.37, date: '2026-12-05T09:00' },
      weatherDeps,
    );

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.summary.maxTempC).toBe(11);
      expect(result.summary.verdicts).toEqual(['Pluie prévue (2 mm)']);
    }
    expect(weatherDeps.fetchWeather).toHaveBeenCalledWith(
      48.84,
      2.37,
      new Date(Date.UTC(2026, 11, 5, 9, 0)),
      1,
    );
  });

  it('widens the window and the requested days with durationHours', async () => {
    const weatherDeps = deps([
      { timestampSec: ts('2026-12-05T12:00:00'), temperatureC: 20, isRaining: false },
    ]);

    const result = await checkWeather(
      { lat: 48.84, lon: 2.37, date: '2026-12-05T09:00', durationHours: 30 },
      weatherDeps,
    );

    expect(result.status).toBe('ok');
    expect(weatherDeps.fetchWeather).toHaveBeenCalledWith(
      48.84,
      2.37,
      new Date(Date.UTC(2026, 11, 5, 9, 0)),
      2,
    );
  });

  it('returns a French note when the weather API gives nothing', async () => {
    const result = await checkWeather(
      { lat: 48.84, lon: 2.37, date: '2026-12-05T09:00' },
      deps(),
    );

    expect(result.status).toBe('unavailable');
    if (result.status === 'unavailable') expect(result.note).toContain('indisponibles');
  });
});
