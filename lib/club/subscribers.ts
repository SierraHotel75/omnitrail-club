// WhatsApp sender ids arrive without "+" or spaces; normalize both sides so a
// human-written allowlist like "+33 6 12 34 56 78" still matches.
function normalizePhone(value: string): string {
  return value.replace(/[\s+]/g, '');
}

export function isOrganizer(senderId: string, env: string | undefined): boolean {
  if (!env) return false;
  const sender = normalizePhone(senderId);
  if (!sender) return false;
  return env
    .split(',')
    .map(normalizePhone)
    .some((allowed) => allowed !== '' && allowed === sender);
}
