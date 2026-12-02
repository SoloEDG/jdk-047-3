import type { ArrangerDraft, ConfirmedPlan } from '../model/types';

const DRAFT_KEY = 'cellular-arranger-draft-v1';
const PLANS_KEY = 'cellular-arranger-plans-v1';
const MAX_PLANS = 8;

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

function isDraft(value: unknown): value is ArrangerDraft {
  if (typeof value !== 'object' || value === null) return false;
  const d = value as Record<string, unknown>;
  return Array.isArray(d.motifs) && Array.isArray(d.meetings) && typeof d.ranges === 'object';
}

export function loadDraft(): ArrangerDraft | null {
  try {
    const draft = safeParse<ArrangerDraft>(localStorage.getItem(DRAFT_KEY));
    return draft && isDraft(draft) ? draft : null;
  } catch { return null; }
}

export function saveDraft(draft: ArrangerDraft): void {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* 隐私模式或配额不足时静默 */ }
}

export function loadPlans(): ConfirmedPlan[] {
  try {
    const plans = safeParse<ConfirmedPlan[]>(localStorage.getItem(PLANS_KEY));
    return Array.isArray(plans) ? plans.filter(p => p?.version === 1 && p.candidate) : [];
  } catch { return []; }
}

export function savePlans(plans: ConfirmedPlan[]): void {
  try { localStorage.setItem(PLANS_KEY, JSON.stringify(plans.slice(0, MAX_PLANS))); } catch { /* 同上 */ }
}

export function upsertPlan(plan: ConfirmedPlan): ConfirmedPlan[] {
  const current = loadPlans().filter(p => p.id !== plan.id);
  const next = [plan, ...current].slice(0, MAX_PLANS);
  savePlans(next);
  return next;
}

export function removePlan(id: string): ConfirmedPlan[] {
  const next = loadPlans().filter(p => p.id !== id);
  savePlans(next);
  return next;
}
