import { defineEvalConfig } from 'eve/evals';

// Deterministic suite: tool stubs replace every external call and the
// assertions grade tool calls and reply text, so no judge or reporter is needed.
export default defineEvalConfig({
  // The demo model is capped at 5 requests/minute: run evals one at a time.
  maxConcurrency: 1,
});
