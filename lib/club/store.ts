import type { OutingPlan } from './planner';
import type { GroupId } from './types';

// shortcut: in-memory, lost on cold start; move to Vercel Blob/drive in the refining loop (challenge case 04)
const plans = new Map<string, OutingPlan>();

export function savePlan(plan: OutingPlan): void {
  plans.set(plan.id, plan);
}

export function getPlan(id: string): OutingPlan | undefined {
  return plans.get(id);
}

export type PacerAnswer = 'pending' | 'yes' | 'no';

export type PacerRequest = {
  pacer: string;
  group: GroupId | null;
  answer: PacerAnswer;
};

// Keyed by the active channel recipient id (Telegram chat id or WhatsApp number).
export type PacerRequests = {
  date: string;
  station: string;
  requests: Record<string, PacerRequest>;
};

// shortcut: in-memory; moved to Vercel Blob in Task 15
const pacerRequests = new Map<string, PacerRequests>();

export async function savePacerRequests(
  planId: string,
  requests: PacerRequests,
): Promise<void> {
  pacerRequests.set(planId, requests);
}

export async function getPacerRequests(planId: string): Promise<PacerRequests | undefined> {
  return pacerRequests.get(planId);
}

// The most recent plan wins: a pacer answering an old request still updates the
// outing the club talked about last.
export async function findPendingRequestFor(
  senderId: string,
): Promise<({ planId: string; id: string } & PacerRequest) | undefined> {
  for (const [planId, stored] of [...pacerRequests.entries()].reverse()) {
    const entry = stored.requests[senderId];
    if (entry?.answer === 'pending') return { planId, id: senderId, ...entry };
  }
  return undefined;
}

export function resetPacerStateForTests(): void {
  pacerRequests.clear();
}
