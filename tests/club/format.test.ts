import { describe, expect, it } from 'vitest';
import { formatOutingPlan, formatTransitAlert, formatTransitCheck } from '../../lib/club/format';
import { LOOP_OF } from '../../lib/club/pace';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import type { GroupId, LoopId } from '../../lib/club/types';

const station = {
  id: 'stop_area:SNCF:87686006',
  name: 'Paris Gare de Lyon',
  lat: 48.844305,
  lon: 2.374437,
};

function loop(id: LoopId, overrides: Partial<LoopPlan> = {}): LoopPlan {
  return {
    loop: id,
    targetKm: 10,
    actualKm: 10.2,
    elevationGainM: 120,
    waterPoints: [
      { name: 'Fontaine X', kmFromStart: 3.4 },
      { name: 'Fontaine Y', kmFromStart: 7.1 },
    ],
    longestDryKm: 4.2,
    gpx: '<gpx />',
    seed: 2,
    ...overrides,
  };
}

function group(id: GroupId, overrides: Partial<GroupPace> = {}): GroupPace {
  return {
    group: id,
    loop: LOOP_OF[id],
    durationHours: 1.26,
    finishTime: '10:16',
    supplies: {
      waterTotalMl: 1000,
      waterCarryMl: 500,
      foodKcal: 315,
      gels: 4,
      ratePerHourMl: 500,
    },
    ...overrides,
  };
}

function plan(overrides: Partial<OutingPlan> = {}): OutingPlan {
  return {
    id: 'plan-1',
    station,
    date: '2026-12-13T09:00',
    maxTempC: 18,
    weatherNote: null,
    loops: [loop('main')],
    groups: [group('easy')],
    ...overrides,
  };
}

describe('formatOutingPlan', () => {
  // eve sends Telegram text without parse_mode: any `*` shows as-is.
  it('writes plain text without asterisks', () => {
    const message = formatOutingPlan(
      plan({ loops: [loop('discovery'), loop('main')], groups: [group('easy')] }),
    );

    expect(message).not.toContain('*');
  });

  it('writes a French WhatsApp header with station and date', () => {
    const message = formatOutingPlan(plan());

    expect(message).toContain('Paris Gare de Lyon');
    expect(message).toContain('dimanche 13 décembre, 9 h 00');
  });

  it('writes one loop block and one line per paced group', () => {
    const message = formatOutingPlan(
      plan({
        loops: [loop('discovery'), loop('main')],
        groups: [group('discovery'), group('easy'), group('intermediate'), group('fast')],
      }),
    );

    expect(message).toContain('Boucle Découverte');
    expect(message).toContain('Boucle Principale');
    for (const label of ['Découverte', 'Easy', 'Intermédiaire', 'Fast']) {
      expect(message).toContain(`${label} —`);
    }
    expect(message).toContain('10,2 km');
    expect(message).toContain('D+ 120 m');
    expect(message).toContain('~1 h 16');
    expect(message).toContain('arrivée 10 h 16');
  });

  it('says the requested distance when the loop misses it by more than 10%', () => {
    const message = formatOutingPlan(
      plan({ loops: [loop('main', { targetKm: 18, actualKm: 15.8 })] }),
    );

    expect(message).toContain('Boucle Principale — 15,8 km (18 km demandés), D+ 120 m');
  });

  it('hides the requested distance when the loop is close enough', () => {
    const message = formatOutingPlan(
      plan({ loops: [loop('main', { targetKm: 22, actualKm: 22.3 })] }),
    );

    expect(message).toContain('Boucle Principale — 22,3 km, D+ 120 m');
    expect(message).not.toContain('demandés');
  });

  it('shows the trail share on the loop line', () => {
    const message = formatOutingPlan(
      plan({
        loops: [
          loop('main', {
            targetKm: 21.4,
            actualKm: 21.4,
            elevationGainM: 310,
            trailShare: 0.78,
          }),
        ],
      }),
    );

    expect(message).toContain('Boucle Principale — 21,4 km, D+ 310 m, 78 % sentiers');
  });

  it('omits the trail share for plans stored before it existed', () => {
    const message = formatOutingPlan(plan({ loops: [loop('main')] }));

    expect(message).not.toContain('% sentiers');
  });

  it('writes water, food and water points in French', () => {
    const message = formatOutingPlan(plan());

    expect(message).toContain("💧 Eau : 0,5 L au départ (1 L sur la sortie)");
    expect(message).toContain('🍫 Nourriture : 315 kcal (4 gels)');
    expect(message).toContain("🚰 Points d'eau : km 3,4 Fontaine X, km 7,1 Fontaine Y");
  });

  it('says no water point was found instead of an empty list', () => {
    const message = formatOutingPlan(plan({ loops: [loop('main', { waterPoints: [] })] }));

    expect(message).toContain("🚰 Aucun point d'eau trouvé");
  });

  it('says water data is unavailable when Overpass failed', () => {
    const message = formatOutingPlan(
      plan({
        loops: [loop('main', { waterPoints: [] })],
        waterDataUnavailable: true,
      }),
    );

    expect(message).toContain(
      "🚰 Points d'eau indisponibles (OpenStreetMap ne répond pas), prévoir de l'autonomie.",
    );
    expect(message).not.toContain("🚰 Aucun point d'eau trouvé");
  });

  it('includes the weather note when present', () => {
    const note = 'Prévisions météo indisponibles : température maximale inconnue.';
    const message = formatOutingPlan(plan({ weatherNote: note, maxTempC: null }));

    expect(message).toContain(note);
  });

  it('adds the public page link only when a URL is provided', () => {
    const message = formatOutingPlan(plan(), 'https://club.example/eve/v1/sortie/abc-123');

    expect(message).toContain('Page de la sortie : https://club.example/eve/v1/sortie/abc-123');
    expect(formatOutingPlan(plan())).not.toContain('Page de la sortie');
  });

  it('stays under the 4096-char WhatsApp limit with 4 groups and 30 water points', () => {
    const waterPoints = Array.from({ length: 30 }, (_, index) => ({
      name: `Fontaine numéro ${index + 1}`,
      kmFromStart: index * 1.3,
    }));
    const message = formatOutingPlan(
      plan({
        loops: [
          loop('discovery', { waterPoints }),
          loop('main', { waterPoints }),
        ],
        groups: [
          group('discovery', { finishTime: '10:53' }),
          group('easy'),
          group('intermediate'),
          group('fast'),
        ],
      }),
    );

    expect(message.length).toBeLessThanOrEqual(4096);
    expect(message).toContain('… et');
    expect(message).toContain('autres');
  });
});

describe('formatTransitCheck', () => {
  it('writes the outbound train, the boarding stops and the return trains', () => {
    const message = formatTransitCheck(
      {
        status: 'ok',
        departure: '2026-12-13T06:30',
        arrival: '2026-12-13T07:35',
        disruptions: [],
        boardings: [
          { stationName: 'Paris Gare du Nord', departure: '06:30:00' },
          { stationName: 'Gare A', departure: '06:50:00' },
        ],
      },
      [
        { departure: '2026-12-13T17:00', arrival: '2026-12-13T17:35' },
        { departure: '2026-12-13T17:40', arrival: '2026-12-13T18:15' },
      ],
    );

    expect(message).toContain('🚆 Aller : arrivée 7 h 35 (départ 6 h 30)');
    expect(message).toContain('Montées possibles (quai affiché en gare) :');
    expect(message).toContain('• Paris Gare du Nord — 6 h 30');
    expect(message).toContain('• Gare A — 6 h 50');
    expect(message).toContain('🔁 Retour : 17 h 00 → 17 h 35, 17 h 40 → 18 h 15');
    expect(message).not.toContain('**');
  });

  it('says no direct train arrives in time for no_journey', () => {
    const message = formatTransitCheck({
      status: 'no_journey',
      disruptions: [],
      boardings: [],
    });

    expect(message).toBe("🚆 Aucun train direct n'arrive à temps pour cette sortie.");
  });

  it('says no direct return train when the list is empty', () => {
    const message = formatTransitCheck(
      {
        status: 'ok',
        departure: '2026-12-13T06:30',
        arrival: '2026-12-13T07:35',
        disruptions: [],
        boardings: [],
      },
      [],
    );

    expect(message).toContain("🔁 Retour : aucun train direct après l'heure demandée");
  });
});

describe('formatTransitAlert', () => {
  const target = { station, date: '2026-12-13T09:00' };

  it('confirms a clean journey with departure and arrival times', () => {
    const message = formatTransitAlert(target, {
      status: 'ok',
      departure: '2026-12-13T06:30',
      arrival: '2026-12-13T07:35',
      disruptions: [],
      boardings: [],
    });

    expect(message).toContain('✅');
    expect(message).toContain('Paris Gare de Lyon');
    expect(message).toContain('dimanche 13 décembre');
    expect(message).toContain('6 h 30');
    expect(message).toContain('7 h 35');
  });

  it('lists disruption messages', () => {
    const message = formatTransitAlert(target, {
      status: 'disrupted',
      departure: '2026-12-13T06:30',
      arrival: '2026-12-13T07:35',
      disruptions: ['Travaux entre Paris et Creil.'],
      boardings: [],
    });

    expect(message).toContain('⚠️');
    expect(message).toContain('Travaux entre Paris et Creil.');
  });

  it('says no train was found for no_journey', () => {
    const message = formatTransitAlert(target, {
      status: 'no_journey',
      disruptions: [],
      boardings: [],
    });

    expect(message).toContain('❌');
    expect(message).toContain('Aucun train');
    expect(message).toContain('Paris Gare de Lyon');
  });
});
