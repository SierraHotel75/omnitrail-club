import { describe, expect, it } from 'vitest';
import { todayInstruction } from '../../agent/instructions/today';

describe('todayInstruction', () => {
  it('gives the model the Paris date so "dimanche 13 décembre" lands in the right year', () => {
    // 23:30 UTC on 3 December is already 4 December in Paris.
    const text = todayInstruction(new Date('2026-12-03T23:30:00Z'));

    expect(text).toContain('vendredi 4 décembre 2026');
    expect(text).toContain('2026-12-04');
  });
});
