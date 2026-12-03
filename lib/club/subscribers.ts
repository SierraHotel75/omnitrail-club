import { activeChannel, type ClubChannel } from './channel';

// WhatsApp sender ids arrive without "+" or spaces; normalize both sides so a
// human-written allowlist like "+33 6 12 34 56 78" still matches. Telegram ids
// are bare numbers, which this leaves untouched.
function normalizePhone(value: string): string {
  return value.replace(/[\s+]/g, '');
}

function parseList(env: string | undefined): string[] {
  if (!env) return [];
  return env
    .split(',')
    .map(normalizePhone)
    .filter((value) => value !== '');
}

function subscriberEnv(channel: ClubChannel = activeChannel()): string | undefined {
  return channel === 'telegram' ? process.env.TELEGRAM_SUBSCRIBERS : process.env.CLUB_SUBSCRIBERS;
}

function organizerEnv(channel: ClubChannel = activeChannel()): string | undefined {
  return channel === 'telegram' ? process.env.TELEGRAM_ORGANIZERS : process.env.CLUB_ORGANIZERS;
}

// shortcut: env list; replace with opt-in command in refining loop
export function getSubscribers(env: string | undefined = subscriberEnv()): string[] {
  return parseList(env);
}

export function getOrganizers(env: string | undefined = organizerEnv()): string[] {
  return parseList(env);
}

// The publish tool has no access to the current thread, so the first organizer
// id is the conversation that receives proactive schedule messages.
export function organizerId(channel: ClubChannel = activeChannel()): string | null {
  return getOrganizers(organizerEnv(channel))[0] ?? null;
}

export function isOrganizer(senderId: string, env: string | undefined): boolean {
  if (!env) return false;
  const sender = normalizePhone(senderId);
  if (!sender) return false;
  return parseList(env).some((allowed) => allowed === sender);
}
