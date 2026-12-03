import { createSign } from 'node:crypto';

/** The GitHub coordinates a run is allowed to act on. */
export interface ReviewTarget {
  readonly installationId?: number;
  readonly owner: string;
  readonly pullRequestNumber: number;
  readonly repo: string;
}

export interface ReviewAuthAttributes {
  readonly [key: string]: string | readonly string[] | undefined;
}

export class GitHubApiError extends Error {
  readonly body: string;
  readonly path: string;
  readonly status: number;

  constructor(input: { body: string; path: string; status: number }) {
    super(`GitHub API ${input.status} on ${input.path}: ${input.body.slice(0, 300)}`);
    this.name = 'GitHubApiError';
    this.body = input.body;
    this.path = input.path;
    this.status = input.status;
  }
}

function readAttribute(attributes: ReviewAuthAttributes, key: string): string | undefined {
  const value = attributes[key];
  if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  return undefined;
}

export function parseRepository(fullName: string): { owner: string; repo: string } {
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(fullName.trim());
  if (match === null) {
    throw new Error(`Invalid repository "${fullName}": expected owner/repo.`);
  }
  return { owner: match[1]!, repo: match[2]! };
}

/**
 * Reads the target from the eve GitHub channel's session auth. A run without a
 * pull request in its auth (another channel, a schedule) cannot comment.
 */
export function reviewTargetFromAuth(attributes: ReviewAuthAttributes): ReviewTarget {
  const repository = readAttribute(attributes, 'repository');
  if (repository === undefined) {
    throw new Error('This run did not come from a GitHub pull request: no repository in session auth.');
  }

  const pullRequestNumber = Number(readAttribute(attributes, 'pull_request_number'));
  if (!Number.isInteger(pullRequestNumber) || pullRequestNumber < 1) {
    throw new Error('This run did not come from a GitHub pull request: no pull request number in session auth.');
  }

  const installation = Number(readAttribute(attributes, 'installation_id'));
  const installationId =
    Number.isInteger(installation) && installation > 0 ? installation : undefined;

  return {
    ...parseRepository(repository),
    pullRequestNumber,
    ...(installationId === undefined ? {} : { installationId }),
  };
}

/**
 * The model may echo a repository or number in its input, but it can never
 * redirect the write away from the PR that triggered the run.
 */
export function assertRequestedTarget(
  target: ReviewTarget,
  requested: { pullRequestNumber?: number; repository?: string },
): void {
  const fullName = `${target.owner}/${target.repo}`;

  if (
    requested.repository !== undefined &&
    requested.repository.trim().toLowerCase() !== fullName.toLowerCase()
  ) {
    throw new Error(
      `Refusing to comment on ${requested.repository}: this run may only comment on ${fullName}#${target.pullRequestNumber}.`,
    );
  }

  if (
    requested.pullRequestNumber !== undefined &&
    requested.pullRequestNumber !== target.pullRequestNumber
  ) {
    throw new Error(
      `Refusing to comment on pull request #${requested.pullRequestNumber}: this run may only comment on ${fullName}#${target.pullRequestNumber}.`,
    );
  }
}

export interface GitHubTokenEnv {
  readonly GITHUB_APP_ID?: string;
  readonly GITHUB_APP_PRIVATE_KEY?: string;
  readonly GITHUB_TOKEN?: string;
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function normalizePrivateKey(privateKey: string): string {
  return privateKey.replace(/\\n/gu, '\n');
}

export function createAppJwt(input: {
  appId: string;
  now?: number;
  privateKey: string;
}): string {
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
  const header = base64UrlJson({ alg: 'RS256', typ: 'JWT' });
  const payload = base64UrlJson({
    exp: nowSeconds + 540,
    iat: nowSeconds - 60,
    iss: input.appId,
  });
  const signingInput = `${header}.${payload}`;
  const signature = createSign('RSA-SHA256')
    .update(signingInput)
    .sign(normalizePrivateKey(input.privateKey), 'base64url');
  return `${signingInput}.${signature}`;
}

interface CachedToken {
  readonly expiresAtMs: number;
  readonly token: string;
}

const tokenCache = new Map<string, CachedToken>();

function parseExpiryMs(value: unknown): number {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now() + 3_600_000;
}

/** A pre-minted token (`GITHUB_TOKEN`) wins; otherwise mint one for the installation. */
export async function resolveGitHubToken(input: {
  apiBaseUrl?: string;
  env?: GitHubTokenEnv;
  fetchImpl?: typeof fetch;
  installationId?: number;
  now?: number;
}): Promise<string> {
  const env = input.env ?? process.env;

  if (env.GITHUB_TOKEN !== undefined && env.GITHUB_TOKEN.trim().length > 0) {
    return env.GITHUB_TOKEN.trim();
  }

  const appId = env.GITHUB_APP_ID?.trim();
  const privateKey = env.GITHUB_APP_PRIVATE_KEY;
  if (!appId || !privateKey) {
    throw new Error('Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY, or GITHUB_TOKEN, to post the review.');
  }
  if (input.installationId === undefined) {
    throw new Error('Cannot mint a GitHub token: the webhook carried no installation id.');
  }

  const apiBaseUrl = (input.apiBaseUrl ?? 'https://api.github.com').replace(/\/+$/u, '');
  const cacheKey = `${apiBaseUrl}:${appId}:${input.installationId}:${privateKey.length}`;
  const cached = tokenCache.get(cacheKey);
  if (cached !== undefined && Date.now() < cached.expiresAtMs - 60_000) {
    return cached.token;
  }

  const jwt = createAppJwt({ appId, now: input.now, privateKey });
  const response = await (input.fetchImpl ?? fetch)(
    `${apiBaseUrl}/app/installations/${input.installationId}/access_tokens`,
    {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${jwt}`,
        'user-agent': 'pr-review-agent',
        'x-github-api-version': '2022-11-28',
      },
    },
  );

  const text = await response.text();
  if (!response.ok) {
    throw new GitHubApiError({
      body: text,
      path: `/app/installations/${input.installationId}/access_tokens`,
      status: response.status,
    });
  }

  const parsed = JSON.parse(text) as { expires_at?: unknown; token?: unknown };
  if (typeof parsed.token !== 'string' || parsed.token.length === 0) {
    throw new Error('GitHub returned an installation token response without a token.');
  }

  tokenCache.set(cacheKey, {
    expiresAtMs: parseExpiryMs(parsed.expires_at),
    token: parsed.token,
  });
  return parsed.token;
}

interface RequestInput {
  accept?: string;
  apiBaseUrl?: string;
  body?: unknown;
  fetchImpl?: typeof fetch;
  method: 'GET' | 'POST';
  path: string;
  token: string;
}

async function githubRequest(input: RequestInput): Promise<string> {
  const base = (input.apiBaseUrl ?? 'https://api.github.com').replace(/\/+$/u, '');
  const response = await (input.fetchImpl ?? fetch)(`${base}${input.path}`, {
    method: input.method,
    headers: {
      accept: input.accept ?? 'application/vnd.github+json',
      authorization: `Bearer ${input.token}`,
      'content-type': 'application/json',
      'user-agent': 'pr-review-agent',
      'x-github-api-version': '2022-11-28',
    },
    ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new GitHubApiError({ body: text, path: input.path, status: response.status });
  }
  return text;
}

interface PullRequestFile {
  readonly filename: string;
  readonly patch?: string;
  readonly status?: string;
}

async function listPullRequestFiles(input: {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  maxFiles: number;
  target: ReviewTarget;
  token: string;
}): Promise<readonly PullRequestFile[]> {
  const files: PullRequestFile[] = [];
  const { owner, repo } = input.target;

  for (let page = 1; files.length < input.maxFiles; page += 1) {
    const text = await githubRequest({
      apiBaseUrl: input.apiBaseUrl,
      fetchImpl: input.fetchImpl,
      method: 'GET',
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${input.target.pullRequestNumber}/files?per_page=100&page=${page}`,
      token: input.token,
    });
    const batch = JSON.parse(text) as readonly PullRequestFile[];
    if (batch.length === 0) break;
    files.push(...batch);
  }

  return files.slice(0, input.maxFiles);
}

function renderFileDiffs(files: readonly PullRequestFile[]): string {
  return files
    .map((file) => {
      const header = `diff --git a/${file.filename} b/${file.filename}`;
      if (file.patch === undefined) {
        return `${header}\n# No textual patch (${file.status ?? 'changed'}).`;
      }
      return `${header}\n${file.patch}`;
    })
    .join('\n');
}

/**
 * Loads the PR's unified diff. GitHub caps the `.diff` media type (300 files,
 * 20,000 lines), so a refused diff falls back to per-file patches.
 */
export async function fetchPullRequestDiff(input: {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  target: ReviewTarget;
  token: string;
}): Promise<string> {
  const { owner, repo } = input.target;
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${input.target.pullRequestNumber}`;

  try {
    return await githubRequest({
      accept: 'application/vnd.github.v3.diff',
      apiBaseUrl: input.apiBaseUrl,
      fetchImpl: input.fetchImpl,
      method: 'GET',
      path,
      token: input.token,
    });
  } catch (error) {
    if (!(error instanceof GitHubApiError) || (error.status !== 406 && error.status !== 422)) {
      throw error;
    }
  }

  const files = await listPullRequestFiles({
    apiBaseUrl: input.apiBaseUrl,
    fetchImpl: input.fetchImpl,
    maxFiles: 300,
    target: input.target,
    token: input.token,
  });
  return renderFileDiffs(files);
}

export async function createPullRequestComment(input: {
  apiBaseUrl?: string;
  body: string;
  fetchImpl?: typeof fetch;
  target: ReviewTarget;
  token: string;
}): Promise<{ id: number; url?: string }> {
  const { owner, repo } = input.target;
  const text = await githubRequest({
    apiBaseUrl: input.apiBaseUrl,
    body: { body: input.body },
    fetchImpl: input.fetchImpl,
    method: 'POST',
    path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${input.target.pullRequestNumber}/comments`,
    token: input.token,
  });

  const parsed = JSON.parse(text) as { html_url?: unknown; id?: unknown };
  return {
    id: typeof parsed.id === 'number' ? parsed.id : 0,
    ...(typeof parsed.html_url === 'string' ? { url: parsed.html_url } : {}),
  };
}
