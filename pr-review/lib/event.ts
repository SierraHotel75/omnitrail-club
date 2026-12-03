/**
 * Which `pull_request` webhook deliveries start a review.
 *
 * Kept separate from the channel so the filter is unit-testable without a
 * webhook, a GitHub App or a model.
 */
export type ReviewDecision = 'review' | 'skip' | 'ignore';

export interface PullRequestEventLike {
  readonly action: string;
  readonly raw: {
    readonly pull_request?: unknown;
  };
}

export const REVIEW_ACTIONS = ['opened', 'ready_for_review'] as const;

function isDraftPullRequest(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    'draft' in raw &&
    (raw as { draft?: unknown }).draft === true
  );
}

export function reviewDecision(event: PullRequestEventLike): ReviewDecision {
  if (!REVIEW_ACTIONS.includes(event.action as (typeof REVIEW_ACTIONS)[number])) {
    return 'ignore';
  }

  // Draft PRs are skipped on `opened`. GitHub sends `ready_for_review` when the
  // author marks the PR ready, and that delivery reviews it.
  if (isDraftPullRequest(event.raw.pull_request)) {
    return 'skip';
  }

  return 'review';
}
