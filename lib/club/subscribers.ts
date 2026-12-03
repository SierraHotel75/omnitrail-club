// WhatsApp sender ids arrive without "+" or spaces; normalize both sides so a
// human-written allowlist like "+33 6 12 34 56 78" still matches.
function normalizePhone(value: string): string {
  return value.replace(/[\s+]/g, '');
}

// shortcut: env list; replace with opt-in command in refining loop
export function getSubscribers(env: string | undefined = process.env.CLUB_SUBSCRIBERS): string[] {
  if (!env) return [];
  return env
    .split(',')
    .map(normalizePhone)
    .filter((number) => number !== '');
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
