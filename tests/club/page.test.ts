import { afterEach, describe, expect, it } from 'vitest';
import {
  escapeHtml,
  outingUrl,
  renderOutingPage,
  returnAfter,
} from '../../lib/club/page';
import { LOOP_OF } from '../../lib/club/pace';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import type { GroupId } from '../../lib/club/types';

const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OmniTrail">
  <trk><trkseg>
    <trkpt lat="49.170000" lon="2.470000"><ele>50.00</ele></trkpt>
    <trkpt lat="49.175000" lon="2.475000"><ele>55.00</ele></trkpt>
    <trkpt lat="49.170000" lon="2.480000"><ele>52.00</ele></trkpt>
  </trkseg></trk>
</gpx>`;

function loop(): LoopPlan {
  return {
    loop: 'main',
    targetKm: 10,
    actualKm: 10.2,
    elevationGainM: 120,
    trailShare: 0.78,
    waterPoints: [{ name: 'Fontaine <X>', kmFromStart: 3.4 }],
    longestDryKm: 4.2,
    gpx,
    seed: 2,
  };
}

function group(id: GroupId): GroupPace {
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
  };
}

function plan(overrides: Partial<OutingPlan> = {}): OutingPlan {
  return {
    id: 'plan-1',
    station: {
      id: 'stop_area:SNCF:87686006',
      name: 'Chantilly <script>alert("x")</script>',
      lat: 49.17,
      lon: 2.47,
    },
    date: '2026-12-13T09:00',
    maxTempC: 18,
    weatherNote: null,
    loops: [loop()],
    groups: [group('easy')],
    ...overrides,
  };
}

afterEach(() => {
  delete process.env.PUBLIC_BASE_URL;
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
});

describe('outingUrl', () => {
  it('uses PUBLIC_BASE_URL first and trims trailing slashes', () => {
    process.env.PUBLIC_BASE_URL = 'https://club.example/';
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'preview.vercel.app';

    expect(outingUrl('abc-123')).toBe('https://club.example/eve/v1/sortie/abc-123');
  });

  it('falls back to the Vercel production URL with https', () => {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'club.vercel.app';

    expect(outingUrl('abc-123')).toBe('https://club.vercel.app/eve/v1/sortie/abc-123');
  });

  it('returns null when no public origin is configured', () => {
    expect(outingUrl('abc-123')).toBeNull();
  });
});

describe('returnAfter', () => {
  it('adds the slowest group duration plus 15 minutes to the start', () => {
    expect(returnAfter(plan())).toBe('2026-12-13T10:31');
  });
});

describe('escapeHtml', () => {
  it('escapes every HTML-significant character', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});

describe('renderOutingPage', () => {
  it('escapes interpolated strings instead of injecting markup', () => {
    const html = renderOutingPage(plan({ weatherNote: '<b>orage</b>' }), {
      returns: [],
    });

    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).not.toContain('<b>orage</b>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;orage&lt;/b&gt;');
  });

  it('shows OpenStreetMap water point names on the map as text, never as HTML', () => {
    const attack = '<img src=x onerror=alert(1)>';
    const withWater = { ...loop(), waterPoints: [{ name: attack, kmFromStart: 0.1 }] };
    const html = renderOutingPage(plan({ loops: [withWater] }), { returns: [] });
    const data = html.match(/id="loop-data">([\s\S]*?)<\/script>/)![1];
    const script = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)![1];

    const popups: unknown[] = [];
    const layer = {
      bindPopup(content: unknown) {
        popups.push(content);
        return layer;
      },
      addTo: () => layer,
    };
    const L = {
      map: () => ({ fitBounds() {}, setView() {} }),
      tileLayer: () => layer,
      polyline: () => layer,
      circleMarker: () => layer,
    };
    const document = {
      getElementById: () => ({ textContent: data }),
      createElement: () => ({ textContent: '' }),
    };
    new Function('window', 'L', 'document', script)({ L }, L, document);

    expect(popups).toContainEqual({ textContent: `Point d'eau : ${attack}` });
    expect(popups.filter((content) => typeof content === 'string' && content.includes(attack))).toEqual([]);
  });

  it('renders groups, loops, GPX links, map and analytics', () => {
    const html = renderOutingPage(plan(), {
      outbound: {
        status: 'ok',
        departure: '2026-12-13T06:30',
        arrival: '2026-12-13T07:10',
        disruptions: [],
        boardings: [{ stationName: 'Paris Gare du Nord', departure: '06:35' }],
      },
      returns: [
        { departure: '2026-12-13T16:05', arrival: '2026-12-13T16:45' },
        { departure: '2026-12-13T16:35', arrival: '2026-12-13T17:15' },
      ],
    });

    expect(html).toContain('Easy');
    expect(html).toContain('10,2 km');
    expect(html).toContain('D+ 120 m · 78 % sentiers');
    expect(html).toContain('~1 h 16');
    expect(html).toContain('Boucle Principale');
    expect(html).toContain('href="plan-1/gpx/main"');
    expect(html).toContain('Télécharger le GPX');
    expect(html).toContain('leaflet@1.9.4/dist/leaflet.js');
    expect(html).toContain('id="map"');
    expect(html).toContain('/_vercel/insights/script.js');
    expect(html).toContain('Paris Gare du Nord');
    expect(html).toContain('6 h 35');
    expect(html).toContain('16 h 05');
    expect(html).toContain('17 h 15');
  });

  it('omits the trail share for plans stored before it existed', () => {
    const { trailShare: _stored, ...storedLoop } = loop();
    const html = renderOutingPage(plan({ loops: [storedLoop] }), { returns: [] });

    expect(html).not.toContain('% sentiers');
  });

  it('shows the transit note when trains are unavailable', () => {
    const html = renderOutingPage(plan(), {
      returns: [],
      note: 'Horaires pas encore publiés.',
    });

    expect(html).toContain('Horaires pas encore publiés.');
  });
});
