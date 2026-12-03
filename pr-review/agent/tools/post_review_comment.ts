import { defineTool } from 'eve/tools';
import { z } from 'zod';
import {
  assertRequestedTarget,
  createPullRequestComment,
  resolveGitHubToken,
  reviewTargetFromAuth,
  type GitHubTokenEnv,
  type ReviewTarget,
} from '../../lib/github';
import {
  FINDING_SEVERITIES,
  REVIEW_VERDICTS,
  renderReviewComment,
} from '../../lib/review-comment';

const MAX_COMMENT_CHARS = 60_000;

export interface PostReviewDeps {
  apiBaseUrl?: string;
  env?: GitHubTokenEnv;
  fetchImpl?: typeof fetch;
  postComment?: (input: {
    body: string;
    target: ReviewTarget;
    token: string;
  }) => Promise<{ id: number; url?: string }>;
  token?: string;
}

export function createPostReviewCommentTool(deps: PostReviewDeps = {}) {
  return defineTool({
    description:
      'Post the single review comment on the pull request that triggered this run. This is the only write this agent can make: it refuses any other repository or pull request number, and it never merges, approves, pushes, edits files or comments elsewhere.',
    inputSchema: z.object({
      summary: z
        .string()
        .min(1)
        .max(4_000)
        .describe('Two to five sentences: what the change does and the overall structural verdict.'),
      verdict: z
        .enum(REVIEW_VERDICTS)
        .describe('approve when the bar is met, request_changes for structural blockers, comment otherwise.'),
      findings: z
        .array(
          z.object({
            severity: z.enum(FINDING_SEVERITIES),
            file: z.string().min(1).max(500).describe('Repository-relative path.'),
            line: z
              .number()
              .int()
              .positive()
              .optional()
              .describe('Line in the new file, from the diff hunk header.'),
            title: z.string().min(1).max(300).describe('One-line statement of the problem.'),
            detail: z
              .string()
              .min(1)
              .max(4_000)
              .describe('Why it hurts maintainability and the concrete remedy.'),
          }),
        )
        .max(30)
        .describe('High-conviction findings only, ordered by severity.'),
      diffTruncated: z
        .boolean()
        .optional()
        .describe('True when read_pull_request_diff reported a truncated diff.'),
      diffBytes: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('Bytes actually reviewed, when read_pull_request_diff reported a truncation.'),
      repository: z
        .string()
        .optional()
        .describe('Optional safety echo. If set, it must equal the triggering repository.'),
      pullRequestNumber: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Optional safety echo. If set, it must equal the triggering pull request.'),
    }),
    endsTurn: true,
    async execute(input, ctx) {
      const target = reviewTargetFromAuth(ctx.session.auth.current?.attributes ?? {});
      assertRequestedTarget(target, {
        pullRequestNumber: input.pullRequestNumber,
        repository: input.repository,
      });

      const body = renderReviewComment({
        diffBytes: input.diffBytes,
        diffTruncated: input.diffTruncated,
        findings: input.findings,
        summary: input.summary,
        verdict: input.verdict,
      });
      if (body.length > MAX_COMMENT_CHARS) {
        throw new Error(
          `The review is ${body.length} characters; GitHub comments are limited to 65,536. Shorten the summary or the findings.`,
        );
      }

      const token =
        deps.token ??
        (await resolveGitHubToken({
          apiBaseUrl: deps.apiBaseUrl,
          env: deps.env,
          fetchImpl: deps.fetchImpl,
          installationId: target.installationId,
        }));

      const posted =
        deps.postComment === undefined
          ? await createPullRequestComment({
              apiBaseUrl: deps.apiBaseUrl,
              body,
              fetchImpl: deps.fetchImpl,
              target,
              token,
            })
          : await deps.postComment({ body, target, token });

      return {
        findingCount: input.findings.length,
        pullRequestNumber: target.pullRequestNumber,
        repository: `${target.owner}/${target.repo}`,
        url: posted.url,
        verdict: input.verdict,
      };
    },
    toModelOutput(output) {
      const where = `${output.repository}#${output.pullRequestNumber}`;
      return {
        type: 'text',
        value:
          `${output.url === undefined ? `Posted one review comment on ${where}` : `Posted one review comment on ${where}: ${output.url}`} ` +
          `(${output.findingCount} finding${output.findingCount === 1 ? '' : 's'}, verdict: ${output.verdict}). Do not post another comment.`,
      };
    },
  });
}

export default createPostReviewCommentTool();
