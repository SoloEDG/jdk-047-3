export { ArrangerView } from './ui/ArrangerView';
export { runSearch, buildLaunches, buildOptions } from './lib/search';
export { verifyMotif } from './lib/verifyMotif';
export { extractMotifFromGrid, CANONICAL_GLIDER, uid } from './lib/extraction';
export { createDefaultDraft, createEmptyDraft } from './model/defaultScenario';
export { loadDraft, saveDraft, loadPlans, upsertPlan, removePlan } from './lib/store';
export { buildConfirmedPlan, reverifyPlan, planInitialGrid, arrangementInputAtGen } from './lib/plan';
export type {
  Motif, MeetingSpec, Zone, SearchRanges, MotifRange, Candidate, SearchResult,
  ConfirmedPlan, ArrangerDraft, MotifVerification, MotifAssignment,
  EncounterRecord, UnexpectedInteraction, ChangedNote, Dir8, ContactRecord,
} from './model/types';
export { DIR_ORDER, DIR_LABELS, DIR_VECTORS } from './lib/geometry';
