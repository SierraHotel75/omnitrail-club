import { defineAgent } from 'eve';

export default defineAgent({
  // The review only needs the diff and the comment tools. No shell, no file
  // writes, no web fetch: a prompt injected in a PR cannot reach the codebase.
  defaultTools: false,
  // Same AI Gateway model as the root club agent.
  model: process.env.PR_REVIEW_MODEL ?? 'inclusionai/ling-3.0-flash',
});
