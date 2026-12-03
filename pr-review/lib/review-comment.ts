export const FINDING_SEVERITIES = ['blocker', 'major', 'minor', 'nit'] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

export const REVIEW_VERDICTS = ['approve', 'request_changes', 'comment'] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];

export interface ReviewFinding {
  readonly detail: string;
  readonly file: string;
  readonly line?: number;
  readonly severity: FindingSeverity;
  readonly title: string;
}

export interface ReviewComment {
  readonly diffBytes?: number;
  readonly diffTruncated?: boolean;
  readonly findings: readonly ReviewFinding[];
  readonly summary: string;
  readonly verdict: ReviewVerdict;
}

const VERDICT_LABELS: Record<ReviewVerdict, string> = {
  approve: 'Approve',
  comment: 'Comment',
  request_changes: 'Request changes',
};

const SEVERITY_LABELS: Record<FindingSeverity, string> = {
  blocker: 'Blocker',
  major: 'Major',
  minor: 'Minor',
  nit: 'Nit',
};

function location(finding: ReviewFinding): string {
  const file = finding.file.trim().replace(/`/gu, '');
  return finding.line === undefined ? `\`${file}\`` : `\`${file}:${finding.line}\``;
}

/**
 * Renders the single PR comment: verdict, summary, then findings ordered as the
 * model gave them, each with a file:line reference.
 */
export function renderReviewComment(review: ReviewComment): string {
  const lines: string[] = [
    '## Thermo-nuclear code quality review',
    '',
    `**Verdict:** ${VERDICT_LABELS[review.verdict]}`,
    '',
    review.summary.trim(),
  ];

  if (review.findings.length === 0) {
    lines.push(
      '',
      '### Findings',
      '',
      'No structural code-quality regression found in this diff.',
    );
  } else {
    lines.push('', '### Findings', '');
    review.findings.forEach((finding, index) => {
      lines.push(
        `${index + 1}. **${location(finding)}** — _${SEVERITY_LABELS[finding.severity]}_: ${finding.title.trim()}`,
        '',
        ...finding.detail
          .trim()
          .split('\n')
          .map((line) => `   ${line}`),
        '',
      );
    });
  }

  if (review.diffTruncated === true) {
    const kilo = review.diffBytes === undefined ? '200' : String(Math.floor(review.diffBytes / 1000));
    lines.push(
      '',
      `> **The diff was truncated.** Only the first ${kilo} KB were reviewed; findings in the omitted files are not covered by this review.`,
    );
  }

  lines.push(
    '',
    '---',
    '<sub>Automated review using the `thermo-nuclear-code-quality-review` skill. Treat this as input, not as a merge gate.</sub>',
  );

  return lines.join('\n').replace(/\n{3,}/gu, '\n\n').trimEnd();
}
