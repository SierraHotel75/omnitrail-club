import type { OutingPlan } from './planner';

// shortcut: in-memory, lost on cold start; move to Vercel Blob/drive in the refining loop (challenge case 04)
const plans = new Map<string, OutingPlan>();

export function savePlan(plan: OutingPlan): void {
  plans.set(plan.id, plan);
}

export function getPlan(id: string): OutingPlan | undefined {
  return plans.get(id);
}
