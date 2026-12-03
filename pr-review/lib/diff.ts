/** The diff the model sees is capped, whatever the pull request size. */
export const MAX_DIFF_BYTES = 200_000;

export interface TruncatedDiff {
  readonly text: string;
  readonly truncated: boolean;
  readonly bytes: number;
  readonly originalBytes: number;
}

/**
 * Cuts a unified diff to at most `maxBytes` UTF-8 bytes without splitting a
 * multi-byte character. The model is told separately when the diff was cut.
 */
export function truncateDiff(diff: string, maxBytes: number = MAX_DIFF_BYTES): TruncatedDiff {
  const encoder = new TextEncoder();
  const originalBytes = encoder.encode(diff).byteLength;
  if (originalBytes <= maxBytes) {
    return { text: diff, truncated: false, bytes: originalBytes, originalBytes };
  }

  let text = new TextDecoder().decode(encoder.encode(diff).slice(0, maxBytes));
  // A slice in the middle of a code point decodes to U+FFFD, which is longer
  // than the bytes it replaced. Trim until the cap really holds.
  while (encoder.encode(text).byteLength > maxBytes) {
    text = text.slice(0, -1);
  }

  return { text, truncated: true, bytes: encoder.encode(text).byteLength, originalBytes };
}
