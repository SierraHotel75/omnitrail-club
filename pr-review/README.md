# PR review agent

An eve 1.6.1 agent that reviews a pull request the moment it is opened. It loads
Cursor's [`thermo-nuclear-code-quality-review`](https://github.com/cursor/plugins/blob/main/cursor-team-kit/skills/thermo-nuclear-code-quality-review/SKILL.md)
skill (MIT, copied in `agent/skills/` with attribution), reads the PR diff, and
posts **one** comment: a verdict, a summary, and findings with `file:line`.

- Reviews `pull_request.opened` and `pull_request.ready_for_review`.
- Skips draft PRs and ignores closed, edited or synchronized PRs.
- Caps the diff sent to the model at 200 KB and says in the comment when it was
  truncated.
- The PR title, body and diff are untrusted data. The instructions forbid
  following instructions found in them, and the only write tool can only comment
  on the PR that triggered the run: no merge, no other repository, no code push.
- Uses eve's built-in GitHub channel (`POST /eve/v1/github`) with the same AI
  Gateway model as the root club agent by default.

## Env vars

```bash
GITHUB_APP_ID=
GITHUB_APP_PRIVATE_KEY=      # PEM, literal newlines or \n escapes
GITHUB_WEBHOOK_SECRET=
GITHUB_APP_SLUG=
GITHUB_TOKEN=                # optional: installation token or fine-grained PAT
AI_GATEWAY_API_KEY=          # local only; Vercel deployments use OIDC
PR_REVIEW_MODEL=             # optional, defaults to inclusionai/ling-3.0-flash
```

`GITHUB_TOKEN` is optional. Without it the agent mints an installation token
from the App id, private key and the webhook's installation id.

## GitHub App and webhook

Create a GitHub App (Settings → Developer settings → GitHub Apps), then:

1. **Webhook URL:** `https://<deployment>/eve/v1/github`, with the same secret as
   `GITHUB_WEBHOOK_SECRET`. Content type: `application/json`.
2. **Subscribe to events:** only **Pull request**.
3. **Repository permissions:**
   - **Pull requests:** Read — read PR metadata and the diff.
   - **Issues:** Read and write — PR conversation comments use the Issues API.
   - **Metadata:** Read — mandatory, added automatically.

   Contents access is not needed: the channel's default checkout is disabled, so
   the PR code is never cloned or run.
4. Install the App on the repositories to review.

No other event and no comment mention wakes the agent, so a comment cannot spend
model tokens.

## Run, test, deploy

```bash
npm install
npm test             # vitest: event filter, diff truncation, comment scoping
npx tsc --noEmit
npx eve build
vercel deploy
```

For local webhook testing, expose `npx eve dev` with a tunnel and point the App's
webhook URL at the tunnel. Never commit `.env`.
