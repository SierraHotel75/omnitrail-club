// The omni-trail core is imported verbatim from the omni-trail project, where
// `response.json()` resolves to `any` (DOM lib). Node's fetch typings resolve
// it to `unknown`, so we restore the legacy behaviour for these copied modules
// instead of editing them. New code should validate payloads before use.
declare global {
  interface Response {
    // shortcut: response.json() is untyped for the copied omni-trail modules, type each payload when those modules are refactored.
    json(): Promise<any>;
  }
}

export {};
