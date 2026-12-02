import type { BandDocument, Grid, Voice, Rhythm, Rule } from '../../../shared/types';
import type { ArrangerDraft, ConfirmedPlan, Candidate, MotifVerification } from '../model/types';
import { runPlan, classifyPlanDetailed, assignmentToLaunch, type LaunchSpec } from './simulate';
import { buildLaunches } from './search';
import { verifyMotif } from './verifyMotif';
import { wrapCoord } from './geometry';
import { uid } from './extraction';

/** 由草稿与选中候选构造可持久化、可交给主工作台节奏/录制的确认方案。 */
export function buildConfirmedPlan(
  draft: ArrangerDraft,
  candidate: Candidate,
  verifications: Record<string, MotifVerification>,
  document: Pick<BandDocument, 'size' | 'rule'>,
  voices: Voice[],
  rhythm: Rhythm,
  name: string,
): ConfirmedPlan {
  const size = document.size;
  const rule: Rule = document.rule;
  const launches: LaunchSpec[] = buildLaunches(candidate, verifications);
  // 用真实联合模拟复算台账，确保落盘的每次交会都来自当前规则下的真实演化，
  // 并用当前声部/节奏归因“被交互改变的乐器事件”。
  const order = candidate.assignments.map(a => a.motifId);
  const run = runPlan(size, rule, draft.ranges.horizon, order, launches);
  const ledgerCandidate = classifyPlanDetailed(
    draft.meetings,
    new Set(draft.motifs.filter(m => m.protected).map(m => m.id)),
    candidate.assignments, run, rule, size, verifications, voices, rhythm,
  );
  return {
    version: 1,
    id: uid('plan'),
    name,
    createdAt: new Date().toISOString(),
    size,
    rule: structuredClone(rule),
    bpm: rhythm.bpm,
    motifs: structuredClone(draft.motifs),
    meetings: structuredClone(draft.meetings),
    ranges: structuredClone(draft.ranges),
    candidate: structuredClone(candidate),
    launches: launches.map(l => ({ motifId: l.motifId, atGen: l.atGen, cells: l.cells.map(p => [...p] as [number, number]) })),
    horizon: draft.ranges.horizon,
    ledger: ledgerCandidate.encounters,
    firstUnexpected: ledgerCandidate.firstUnexpected,
  };
}

/** 用当前声部/节奏重新核对已保存方案，返回带乐器事件的完整候选。 */
export function reverifyPlan(plan: ConfirmedPlan, voices: Voice[], rhythm: Rhythm): Candidate {
  const verifications: Record<string, MotifVerification> = Object.fromEntries(
    plan.motifs.map(m => [m.id, verifyMotif(m.id, m.cells, m.requestedDir, plan.rule)]),
  );
  const launches = buildLaunches(plan.candidate, verifications);
  const order = plan.candidate.assignments.map(a => a.motifId);
  const run = runPlan(plan.size, plan.rule, plan.horizon, order, launches);
  return classifyPlanDetailed(
    plan.meetings,
    new Set(plan.motifs.filter(m => m.protected).map(m => m.id)),
    plan.candidate.assignments, run, plan.rule, plan.size, verifications, voices, rhythm,
  );
}

/** 方案在第 0 代的合成网格：仅包含出发代恰为 0 的母题。 */
export function planInitialGrid(plan: ConfirmedPlan): Grid {
  const grid = Array<number>(plan.size * plan.size).fill(0);
  injectDueLaunches(grid, plan, 0, plan.rule);
  return grid;
}

/** 把指定代到期的出发母题注入网格（与编曲台时间线同一套边界规则）。 */
export function injectDueLaunches(grid: Grid, plan: ConfirmedPlan, gen: number, rule: Rule): Grid {
  let next = grid;
  for (const launch of plan.launches) {
    if (launch.atGen !== gen) continue;
    if (next === grid) next = [...grid];
    for (const [x, y] of launch.cells) {
      const wx = wrapCoord(x, plan.size, rule.boundary);
      const wy = wrapCoord(y, plan.size, rule.boundary);
      if (wx === null || wy === null) continue;
      next[wy * plan.size + wx] = 1;
    }
  }
  return next;
}

/** 供 App 工作台逐代驱动：返回注入当代出发后的输入网格。 */
export function arrangementInputAtGen(plan: ConfirmedPlan, currentGrid: Grid, generation: number, rule: Rule): Grid {
  return injectDueLaunches(currentGrid, plan, generation, rule);
}

export { assignmentToLaunch };
