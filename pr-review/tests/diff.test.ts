import { describe, expect, it } from 'vitest';
import { MAX_DIFF_BYTES, truncateDiff } from '../lib/diff';

function bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

describe('truncateDiff', () => {
  it('returns a small diff untouched', () => {
    const diff = 'diff --git a/a.ts b/a.ts\n+const a = 1;\n';
    const result = truncateDiff(diff);

    expect(result.truncated).toBe(false);
    expect(result.text).toBe(diff);
    expect(result.bytes).toBe(bytes(diff));
    expect(result.originalBytes).toBe(bytes(diff));
  });

  it('caps a huge diff at MAX_DIFF_BYTES', () => {
    const diff = 'x'.repeat(MAX_DIFF_BYTES + 5_000);
    const result = truncateDiff(diff);

    expect(result.truncated).toBe(true);
    expect(result.bytes).toBe(MAX_DIFF_BYTES);
    expect(bytes(result.text)).toBe(MAX_DIFF_BYTES);
    expect(result.originalBytes).toBe(bytes(diff));
    expect(result.text.startsWith('x'.repeat(100))).toBe(true);
  });

  it('does not split a multi-byte character', () => {
    const diff = '😀'.repeat(100);
    const result = truncateDiff(diff, 10);

    expect(result.truncated).toBe(true);
    expect(bytes(result.text)).toBeLessThanOrEqual(10);
    expect(result.text).not.toContain('\uFFFD');
    expect(diff.startsWith(result.text)).toBe(true);
  });

  it('uses an explicit cap when one is passed', () => {
    const result = truncateDiff('abcdef', 3);

    expect(result.text).toBe('abc');
    expect(result.truncated).toBe(true);
    expect(result.originalBytes).toBe(6);
  });
});
