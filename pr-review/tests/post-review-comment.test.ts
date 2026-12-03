import { describe, expect, it } from 'vitest';
import { createPostReviewCommentTool } from '../agent/tools/post_review_comment';
import type { ReviewTarget } from '../lib/github';

interface Posted {
  body: string;
  target: ReviewTarget;
  token: string;
}

const TRIGGER = {
  repository: 'acme/web',
  pull_request_number: '7',
  installation_id: '42',
};

function context(attributes: Record<string, string> = TRIGGER) {
  return {
    session: { auth: { current: { attributes } } },
  } as never;
}

const BASE_INPUT = {
  summary: 'The change works but adds a second dispatch path.',
  verdict: 'request_changes' as const,
  findings: [
    {
      severity: 'major' as const,
      file: 'src/a.ts',
      line: 42,
      title: 'A second special-case branch duplicates the existing dispatcher',
      detail: 'Move the case into the existing dispatcher so the new branch disappears.',
    },
  ],
};

function toolWithPost() {
  const posted: Posted[] = [];
  const tool = createPostReviewCommentTool({
    token: 'test-token',
    postComment: async (input) => {
      posted.push(input);
      return { id: 1, url: 'https://github.com/acme/web/pull/7#issuecomment-1' };
    },
  });
  return { posted, tool };
}

describe('post_review_comment', () => {
  it('posts exactly one comment on the triggering pull request', async () => {
    const { posted, tool } = toolWithPost();

    const output = (await tool.execute(BASE_INPUT, context())) as { findingCount: number };

    expect(posted).toHaveLength(1);
    expect(posted[0]?.target).toMatchObject({
      owner: 'acme',
      repo: 'web',
      pullRequestNumber: 7,
    });
    expect(posted[0]?.token).toBe('test-token');
    expect(posted[0]?.body).toContain('## Thermo-nuclear code quality review');
    expect(posted[0]?.body).toContain('**Verdict:** Request changes');
    expect(posted[0]?.body).toContain('`src/a.ts:42`');
    expect(output.findingCount).toBe(1);
  });

  it('refuses another repository', async () => {
    const { posted, tool } = toolWithPost();

    await expect(
      tool.execute({ ...BASE_INPUT, repository: 'evil/other' }, context()),
    ).rejects.toThrow(/may only comment on acme\/web#7/);
    expect(posted).toHaveLength(0);
  });

  it('refuses another pull request number', async () => {
    const { posted, tool } = toolWithPost();

    await expect(
      tool.execute({ ...BASE_INPUT, pullRequestNumber: 8 }, context()),
    ).rejects.toThrow(/may only comment on acme\/web#7/);
    expect(posted).toHaveLength(0);
  });

  it('accepts a matching repository and number echo', async () => {
    const { posted, tool } = toolWithPost();

    await tool.execute(
      { ...BASE_INPUT, repository: 'ACME/web', pullRequestNumber: 7 },
      context(),
    );

    expect(posted).toHaveLength(1);
  });

  it('refuses a run without a pull request in its auth', async () => {
    const { posted, tool } = toolWithPost();

    await expect(tool.execute(BASE_INPUT, context({}))).rejects.toThrow(
      /did not come from a GitHub pull request/,
    );
    expect(posted).toHaveLength(0);
  });

  it('says so in the comment when the diff was truncated', async () => {
    const { posted, tool } = toolWithPost();

    await tool.execute(
      { ...BASE_INPUT, diffTruncated: true, diffBytes: 200_000 },
      context(),
    );

    expect(posted[0]?.body).toContain('**The diff was truncated.**');
    expect(posted[0]?.body).toContain('200 KB');
  });

  it('renders an approval without findings', async () => {
    const { posted, tool } = toolWithPost();

    await tool.execute(
      { summary: 'No structural regression.', verdict: 'approve', findings: [] },
      context(),
    );

    expect(posted[0]?.body).toContain('**Verdict:** Approve');
    expect(posted[0]?.body).toContain('No structural code-quality regression');
  });
});
