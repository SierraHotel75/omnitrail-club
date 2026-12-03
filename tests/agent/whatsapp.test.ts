import { describe, expect, it } from 'vitest';
import { isOrganizer } from '../../lib/club/subscribers';

describe('isOrganizer', () => {
  it('allows a listed organizer number', () => {
    expect(isOrganizer('33612345678', '+33 6 12 34 56 78')).toBe(true);
  });

  it('allows any number in a comma-separated list, ignoring spaces and "+"', () => {
    expect(isOrganizer('33698765432', '+33 6 12 34 56 78, +33 6 98 76 54 32')).toBe(true);
  });

  it('denies a number that is not listed', () => {
    expect(isOrganizer('33600000000', '+33 6 12 34 56 78')).toBe(false);
  });

  it('denies everyone when the allowlist is empty or missing', () => {
    expect(isOrganizer('33612345678', '')).toBe(false);
    expect(isOrganizer('33612345678', undefined)).toBe(false);
    expect(isOrganizer('33612345678', '  ,  ')).toBe(false);
  });
});
