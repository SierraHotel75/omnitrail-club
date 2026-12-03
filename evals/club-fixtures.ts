import type { ToolStub } from 'eve/evals';

// Realistic Chantilly - Gouvieux answers, shared by every organizer eval.
// Stubs keep the suite offline: no ORS, OSM, weather or GTFS call happens.
export const CHANTILLY = {
  id: 'IDFM:71411',
  name: 'Chantilly - Gouvieux',
  lat: 49.1878,
  lon: 2.4614,
} as const;

export const OUTING_DATE = '2026-12-13T09:00';
export const PLAN_ID = 'plan-chantilly-20261213';

const MAIN_WATER_POINTS = [
  { name: 'Chantilly - Gouvieux', kmFromStart: 0.4 },
  { name: 'Gouvieux - Centre', kmFromStart: 8.7 },
  { name: 'Chantilly - Hippodrome', kmFromStart: 17.2 },
];

const DISCOVERY_WATER_POINTS = [
  { name: 'Chantilly - Gouvieux', kmFromStart: 0.4 },
  { name: 'Étang de la Loge', kmFromStart: 6.1 },
];

const PLAN_MESSAGE = [
  '*Chantilly - Gouvieux — dimanche 13 décembre, 9 h 00*',
  '',
  '*Boucle Découverte — 12,1 km, D+ 65 m*',
  '🚰 Points d\u2019eau : km 0,4 Chantilly - Gouvieux, km 6,1 Étang de la Loge',
  '',
  '*Boucle Principale — 22,3 km, D+ 140 m*',
  '🚰 Points d\u2019eau : km 0,4 Chantilly - Gouvieux, km 8,7 Gouvieux - Centre, km 17,2 Chantilly - Hippodrome',
  '',
  '*Découverte — ~1 h 14, arrivée 10 h 14*',
  '💧 Eau : 0,75 L au départ (1 L sur la sortie)',
  '🍫 Nourriture : 250 kcal (3 gels)',
  '',
  '*Easy — ~2 h 15, arrivée 11 h 15*',
  '💧 Eau : 1 L au départ (1,5 L sur la sortie)',
  '🍫 Nourriture : 500 kcal (5 gels)',
  '',
  '*Intermédiaire — ~2 h 05, arrivée 11 h 05*',
  '💧 Eau : 1 L au départ (1,5 L sur la sortie)',
  '🍫 Nourriture : 500 kcal (5 gels)',
  '',
  '*Fast — ~1 h 50, arrivée 10 h 50*',
  '💧 Eau : 1 L au départ (1,5 L sur la sortie)',
  '🍫 Nourriture : 500 kcal (5 gels)',
].join('\n');

export const clubStubs: readonly ToolStub[] = [
  {
    id: 'find-station-chantilly',
    tool: 'find_station',
    outcome: { response: { candidates: [CHANTILLY] } },
  },
  {
    id: 'transit-chantilly',
    tool: 'check_transit',
    outcome: {
      response: {
        status: 'ok',
        departure: '2026-12-13T07:42',
        arrival: '2026-12-13T08:25',
        disruptions: [],
        boardings: [{ stationName: 'Paris Nord', departure: '2026-12-13T07:42' }],
      },
    },
  },
  {
    id: 'weather-chantilly',
    tool: 'check_weather',
    outcome: {
      response: {
        status: 'ok',
        summary: {
          maxTempC: 9.4,
          minTempC: 5.1,
          precipitationMm: 0,
          maxPrecipitationProbabilityPct: 10,
          maxWindKmh: 18.5,
          rainyHours: 0,
          verdicts: [],
        },
      },
    },
  },
  {
    id: 'plan-chantilly',
    tool: 'plan_outing',
    outcome: {
      response: {
        plan: {
          id: PLAN_ID,
          station: CHANTILLY,
          date: OUTING_DATE,
          maxTempC: 9.4,
          weatherNote: null,
          loops: [
            {
              loop: 'discovery',
              targetKm: 12,
              actualKm: 12.1,
              elevationGainM: 65,
              waterPoints: DISCOVERY_WATER_POINTS,
              longestDryKm: 5.7,
              gpx: '<gpx version="1.1"></gpx>',
              seed: 2,
            },
            {
              loop: 'main',
              targetKm: 22,
              actualKm: 22.3,
              elevationGainM: 140,
              waterPoints: MAIN_WATER_POINTS,
              longestDryKm: 8.3,
              gpx: '<gpx version="1.1"></gpx>',
              seed: 1,
            },
          ],
          groups: [
            {
              group: 'discovery',
              loop: 'discovery',
              durationHours: 1.24,
              finishTime: '10:14',
              supplies: {
                waterTotalMl: 1000,
                waterCarryMl: 750,
                foodKcal: 250,
                gels: 3,
                ratePerHourMl: 500,
              },
            },
            {
              group: 'easy',
              loop: 'main',
              durationHours: 2.25,
              finishTime: '11:15',
              supplies: {
                waterTotalMl: 1500,
                waterCarryMl: 1000,
                foodKcal: 500,
                gels: 5,
                ratePerHourMl: 500,
              },
            },
            {
              group: 'intermediate',
              loop: 'main',
              durationHours: 2.08,
              finishTime: '11:05',
              supplies: {
                waterTotalMl: 1500,
                waterCarryMl: 1000,
                foodKcal: 500,
                gels: 5,
                ratePerHourMl: 500,
              },
            },
            {
              group: 'fast',
              loop: 'main',
              durationHours: 1.84,
              finishTime: '10:50',
              supplies: {
                waterTotalMl: 1500,
                waterCarryMl: 1000,
                foodKcal: 500,
                gels: 5,
                ratePerHourMl: 500,
              },
            },
          ],
        },
        message: PLAN_MESSAGE,
      },
    },
  },
  {
    id: 'publish-chantilly',
    tool: 'publish_outing',
    outcome: {
      response: { status: 'sent', planId: PLAN_ID, recipients: ['Lucien'] },
    },
  },
];
