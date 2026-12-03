import { describe, expect, it } from 'vitest';
import { checkTimes } from '../../lib/club/checks';

describe('checkTimes', () => {
  it('schedules the four checks at the spec times in Europe/Paris wall clock', () => {
    const checks = checkTimes('2026-12-13T09:00', 2.5, new Date('2026-12-01'));

    expect(checks).toEqual([
      { check: 'transit', at: '2026-12-12T18:00' },
      { check: 'weather', at: '2026-12-12T18:00' },
      { check: 'transit', at: '2026-12-13T07:00' },
      { check: 'feedback', at: '2026-12-13T13:30' },
    ]);
  });

  it('drops checks already in the past', () => {
    const checks = checkTimes(
      '2026-12-13T09:00',
      2.5,
      new Date('2026-12-13T08:00+01:00'),
    );

    expect(checks).toEqual([{ check: 'feedback', at: '2026-12-13T13:30' }]);
  });
});
