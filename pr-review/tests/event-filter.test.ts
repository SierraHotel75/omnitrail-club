import { describe, expect, it } from 'vitest';
import { reviewDecision } from '../lib/event';

function event(action: string, pullRequest?: unknown) {
  return {
    action,
    raw: pullRequest === undefined ? {} : { pull_request: pullRequest },
  };
}

describe('reviewDecision', () => {
  it('reviews a pull request opened ready for review', () => {
    expect(reviewDecision(event('opened', { draft: false }))).toBe('review');
  });

  it('reviews a pull request marked ready for review', () => {
    expect(reviewDecision(event('ready_for_review', { draft: false }))).toBe('review');
  });

  it('skips a draft pull request', () => {
    expect(reviewDecision(event('opened', { draft: true }))).toBe('skip');
  });

  it('skips a draft even on ready_for_review', () => {
    expect(reviewDecision(event('ready_for_review', { draft: true }))).toBe('skip');
  });

  it('ignores a closed pull request', () => {
    expect(reviewDecision(event('closed', { draft: false }))).toBe('ignore');
  });

  it('ignores synchronize, reopened and every other action', () => {
    for (const action of ['synchronize', 'reopened', 'labeled', 'edited', 'converted_to_draft']) {
      expect(reviewDecision(event(action, { draft: false }))).toBe('ignore');
    }
  });

  it('reviews when the webhook payload has no draft field', () => {
    expect(reviewDecision(event('opened'))).toBe('review');
  });
});
