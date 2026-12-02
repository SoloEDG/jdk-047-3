import type { Rule } from '../../../shared/types';
import type {
  Candidate, MeetingSpec, Motif, MotifAssignment, MotifRange,
  MotifVerification, SearchResult, SearchRanges,
} from '../model/types';
import { defaultMotifRange } from '../model/types';
import { trajectoryCellsAt } from './verifyMotif';
import {
  classifyCandidate, runPlan, assignmentToLaunch,
  type LaunchSpec,
} from './simulate';
import { pointKey, wrapCoord } from './geometry';

export interface SearchOptions {
  size: number;
  motifs: Motif[];
  verifications: Record<string, MotifVerification>;
  meetings: MeetingSpec[];
  ranges: SearchRanges;
  rule: Rule;
  onProgress?: (info: { pairChecks: number; evaluated: number; phase: string }) => void;
}

export interface MotifOption {
  assignment: MotifAssignment;
  /** sets[gen] = 该方案在绝对代 gen 的存活细胞 board 索引集合（快速接触预检用）。 */
  sets: (Set<number> | null)[];
  key: string;
}

function optionKey(a: MotifAssignment): string {
  return `${a.motifId}@${a.px},${a.py},d${a.launchGen},p${a.phase},o${a.transform}`;
}

export function buildOptions(
  motif: Motif, verif: MotifVerification, range: MotifRange,
  horizon: number, size: number, boundary: Rule['boundary'],
): MotifOption[] {
  if (!verif.selfMoving) return [];
  const traj = verif.alignment.oriented;
  const phases = motif.allowedPhases.length > 0
    ? motif.allowedPhases.filter(p => Number.isInteger(p) && p >= 0 && p < traj.period)
    : Array.from({ length: traj.period }, (_, i) => i);
  const options: MotifOption[] = [];
  const [px0, px1] = [Math.min(range.px[0], range.px[1]), Math.max(range.px[0], range.px[1])];
  const [py0, py1] = [Math.min(range.py[0], range.py[1]), Math.max(range.py[0], range.py[1])];
  const [d0, d1] = [Math.min(range.launch[0], range.launch[1]), Math.max(range.launch[0], range.launch[1])];
  for (let launchGen = d0; launchGen <= d1; launchGen++) {
    for (let py = py0; py <= py1; py++) {
      for (let px = px0; px <= px1; px++) {
        for (const phase of phases) {
          const assignment: MotifAssignment = {
            motifId: motif.id, px, py, launchGen, phase, transform: verif.alignment.transform,
          };
          const sets: (Set<number> | null)[] = new Array(horizon + 1).fill(null);
          for (let gen = launchGen; gen <= horizon; gen++) {
            const k = gen - launchGen;
            const cells = trajectoryCellsAt(traj, phase, k);
            const indices = new Set<number>();
            for (const [lx, ly] of cells) {
              const wx = wrapCoord(lx + px, size, boundary);
              const wy = wrapCoord(ly + py, size, boundary);
              if (wx === null || wy === null) continue;
              indices.add(pointKey(wx, wy, size));
            }
            sets[gen] = indices;
          }
          options.push({ assignment, sets, key: optionKey(assignment) });
        }
      }
    }
  }
  return options;
}

function inZone(x: number, y: number, zone: MeetingSpec['zone']): boolean {
  return x >= zone.x0 && x <= zone.x1 && y >= zone.y0 && y <= zone.y1;
}

const CONTACT_OFFSETS: [number, number][] = [
  [0, 0], [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1],
];

interface PairHit {
  assignments: MotifAssignment[];
  contactGen: number;
}

interface Budget {
  start: number;
  pairChecks: number;
  pairHits: number;
  completeSims: number;
  truncated: boolean;
}

function timeUp(budget: Budget, timeBudgetMs: number): boolean {
  return Date.now() - budget.start > timeBudgetMs;
}

async function yieldToUi(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

const MAX_PAIR_HITS = 5000;
const MAX_JOIN_COMBOS = 8000;

/**
 * 用“时空倒排索引”枚举一条会合的全部几何接触对：
 * 对 B 的每个细胞，把其八邻域锚点登记到 (代, 锚点格) 桶；A 的细胞直接查桶。
 * 几何阶段只负责生成候选；合法碰撞由后续全母题联合真实模拟裁定。
 */
async function enumeratePairHits(
  meeting: MeetingSpec,
  optsA: MotifOption[], optsB: MotifOption[],
  ranges: SearchRanges, rule: Rule, size: number, budget: Budget,
  onProgress?: SearchOptions['onProgress'],
): Promise<{ hits: PairHit[]; exhausted: boolean }> {
  const lo = Math.max(0, meeting.targetGen - meeting.tolerance);
  const hi = Math.min(ranges.horizon, meeting.targetGen + meeting.tolerance);
  // byGen[gen] -> Map<anchorIndex, Entry[]>
  const byGen = new Map<number, Map<number, { ob: number; b: number }[]>>();
  for (let obIdx = 0; obIdx < optsB.length; obIdx++) {
    const ob = optsB[obIdx];
    for (let gen = lo; gen <= hi; gen++) {
      const setB = ob.sets[gen];
      if (!setB) continue;
      for (const b of setB) {
        const bx = b % size;
        const by = Math.floor(b / size);
        for (const [dx, dy] of CONTACT_OFFSETS) {
          let ax = bx + dx;
          let ay = by + dy;
          if (rule.boundary === 'wrap') {
            ax = (ax + size) % size;
            ay = (ay + size) % size;
          } else if (ax < 0 || ax >= size || ay < 0 || ay >= size) continue;
          const aIndex = pointKey(ax, ay, size);
          let genMap = byGen.get(gen);
          if (!genMap) { genMap = new Map(); byGen.set(gen, genMap); }
          let bucket = genMap.get(aIndex);
          if (!bucket) { bucket = []; genMap.set(aIndex, bucket); }
          bucket.push({ ob: obIdx, b });
        }
      }
    }
  }

  const hits: PairHit[] = [];
  const seenPairs = new Set<string>();
  for (let oaIdx = 0; oaIdx < optsA.length; oaIdx++) {
    const oa = optsA[oaIdx];
    for (let gen = lo; gen <= hi; gen++) {
      const setA = oa.sets[gen];
      const genMap = byGen.get(gen);
      if (!setA || !genMap) continue;
      for (const a of setA) {
        const ax = a % size;
        const ay = Math.floor(a / size);
        const bucket = genMap.get(a);
        if (!bucket) continue;
        for (const entry of bucket) {
          const ob = optsB[entry.ob];
          const pairKey = `${oa.key}||${ob.key}`;
          if (seenPairs.has(pairKey)) continue;
          const bx = entry.b % size;
          const by = Math.floor(entry.b / size);
          if (!inZone(ax, ay, meeting.zone) && !inZone(bx, by, meeting.zone)) continue;
          seenPairs.add(pairKey);
          budget.pairChecks++;
          budget.pairHits++;
          hits.push({ assignments: [oa.assignment, ob.assignment], contactGen: gen });
          if (hits.length >= MAX_PAIR_HITS) {
            budget.truncated = true;
            return { hits, exhausted: false };
          }
        }
      }
    }
    if (oaIdx % 96 === 0) {
      onProgress?.({ pairChecks: budget.pairChecks, evaluated: budget.completeSims, phase: `生成会合「${meeting.name}」候选` });
      await yieldToUi();
      if (timeUp(budget, ranges.timeBudgetMs)) { budget.truncated = true; return { hits, exhausted: false }; }
    }
  }
  return { hits, exhausted: !budget.truncated };
}

function mergeAssignments(combo: MotifAssignment[], incoming: MotifAssignment[]): MotifAssignment[] | null {
  const map = new Map<string, MotifAssignment>();
  for (const a of combo) map.set(a.motifId, a);
  for (const a of incoming) {
    const existing = map.get(a.motifId);
    if (existing && optionKey(existing) !== optionKey(a)) return null;
    map.set(a.motifId, a);
  }
  return [...map.values()];
}

function comboSignature(combo: MotifAssignment[]): string {
  return combo.map(optionKey).sort().join('|');
}

/**
 * 联合搜索流程：
 * 1. 分别枚举两条约定会合的母题放置/出发/相位，用时空索引筛出区域+拍点窗口内的接触对；
 * 2. 按共享母题把两条会合连接成完整方案（共享母题的参数必须完全一致）；
 * 3. 对每个完整候选运行全母题联合真实演化与细胞级接触扫描，
 *    裁定两次会合、保护母题与额外杂音，按拍点偏差/杂音排序；
 * 4. 枚举穷尽 → found/none；预算或墙钟截断 → incomplete（仍返回已得候选）。
 */
export async function runSearch(options: SearchOptions): Promise<SearchResult> {
  const { size, motifs, verifications, meetings, ranges, rule } = options;
  const budget: Budget = { start: Date.now(), pairChecks: 0, pairHits: 0, completeSims: 0, truncated: false };
  const warnings: string[] = [];

  for (const meeting of meetings) {
    if (!motifs.some(m => m.id === meeting.aId || m.id === meeting.bId)) {
      warnings.push(`会合「${meeting.name}」引用了不存在的母题`);
    }
    if (!verifications[meeting.aId]?.selfMoving || !verifications[meeting.bId]?.selfMoving) {
      warnings.push(`会合「${meeting.name}」含未通过位移/周期验证的母题，最终仍以真实联合模拟为准`);
    }
  }

  const optionsByMotif = new Map<string, MotifOption[]>();
  for (const motif of motifs) {
    const range = ranges.perMotif[motif.id] ?? defaultMotifRange(size);
    optionsByMotif.set(motif.id, buildOptions(motif, verifications[motif.id], range, ranges.horizon, size, rule.boundary));
  }

  // 1) 每条会合各自生成几何接触命中。
  const hitLists: PairHit[][] = [];
  let pairExhausted = true;
  for (const meeting of meetings) {
    const optsA = optionsByMotif.get(meeting.aId) ?? [];
    const optsB = optionsByMotif.get(meeting.bId) ?? [];
    const result = await enumeratePairHits(meeting, optsA, optsB, ranges, rule, size, budget, options.onProgress);
    hitLists.push(result.hits);
    if (!result.exhausted) pairExhausted = false;
  }

  // 2) 连接两条会合的命中。
  let combos: MotifAssignment[][] = [[]];
  for (const hits of hitLists) {
    const next: MotifAssignment[][] = [];
    const seen = new Set<string>();
    for (const combo of combos) {
      for (const hit of hits) {
        const merged = mergeAssignments(combo, hit.assignments);
        if (!merged) continue;
        const sig = comboSignature(merged);
        if (seen.has(sig)) continue;
        seen.add(sig);
        next.push(merged);
        if (next.length >= MAX_JOIN_COMBOS) { budget.truncated = true; break; }
      }
      if (next.length >= MAX_JOIN_COMBOS) break;
    }
    combos = next;
    if (combos.length === 0) break;
  }

  // 3) 未参与会合的母题（如单独保护的第三个母题）加入选项。
  const involved = new Set(meetings.flatMap(m => [m.aId, m.bId]));
  const freeMotifs = motifs.filter(m => !involved.has(m.id));
  for (const free of freeMotifs) {
    const opts = optionsByMotif.get(free.id) ?? [];
    const next: MotifAssignment[][] = [];
    const seen = new Set<string>();
    outer: for (const combo of combos) {
      for (const opt of opts) {
        const merged = [...combo, opt.assignment];
        const sig = comboSignature(merged);
        if (seen.has(sig)) continue;
        seen.add(sig);
        next.push(merged);
        if (next.length >= MAX_JOIN_COMBOS) { budget.truncated = true; break outer; }
      }
    }
    combos = next;
  }

  // 4) 全母题权威模拟 + 分类排序。
  const protectedIds = new Set(motifs.filter(m => m.protected).map(m => m.id));
  const candidates: Candidate[] = [];
  const seenCandidates = new Set<string>();
  let completeExhausted = true;
  let sinceYield = 0;
  for (const combo of combos) {
    if (budget.completeSims >= ranges.maxCandidates || timeUp(budget, ranges.timeBudgetMs)) {
      budget.truncated = true;
      completeExhausted = false;
      break;
    }
    const sig = comboSignature(combo);
    if (seenCandidates.has(sig)) continue;
    seenCandidates.add(sig);
    budget.completeSims++;
    sinceYield++;
    const order = combo.map(a => a.motifId);
    const launches = combo.map(a => assignmentToLaunch(a, verifications[a.motifId]));
    const run = runPlan(size, rule, ranges.horizon, order, launches);
    const candidate = classifyCandidate({
      meetings, protectedIds, assignments: combo, run, rule, size, verifications,
    });
    if (candidate.feasible) candidates.push(candidate);
    if (sinceYield % 16 === 0) {
      options.onProgress?.({ pairChecks: budget.pairChecks, evaluated: budget.completeSims, phase: '联合校验完整候选' });
      await yieldToUi();
      if (timeUp(budget, ranges.timeBudgetMs)) { budget.truncated = true; completeExhausted = false; break; }
    }
  }

  candidates.sort((a, b) => a.score - b.score || a.beatDeviationTotal - b.beatDeviationTotal);
  const ranked = candidates.slice(0, 40).map((c, i) => ({ ...c, id: `cand-${i + 1}` }));

  const exhausted = pairExhausted && completeExhausted && !budget.truncated;
  let state: SearchResult['state'];
  if (!exhausted) state = 'incomplete';
  else if (ranked.length > 0) state = 'found';
  else state = 'none';

  if (state === 'none') {
    meetings.forEach((meeting, index) => {
      if (hitLists[index].length === 0) {
        warnings.push(`会合「${meeting.name}」在限定位置/时间/相位内，时空索引未发现区域与拍点窗口内的细胞接触`);
      } else {
        warnings.push(`会合「${meeting.name}」有几何接触，但全母题真实联合模拟未同时满足全部约束（可能被更早的尾部接触或保护约束否决）`);
      }
    });
  }
  if (state === 'incomplete') {
    warnings.push(`搜索受预算/时间限制未穷尽（几何接触对 ${budget.pairChecks}、连接组合 ${combos.length}、完整权威模拟 ${budget.completeSims} 个）；以下为已找到的候选，不代表空间内确无其它解`);
  }

  return {
    state,
    candidates: ranked,
    evaluated: budget.completeSims,
    pairChecks: budget.pairChecks,
    pairSims: budget.pairHits,
    budget: ranges.maxCandidates,
    elapsedMs: Date.now() - budget.start,
    exhausted,
    warnings,
    generatedAt: new Date().toISOString(),
  };
}

/** 由选中候选构造确认方案所需的出发列表（绝对坐标）。 */
export function buildLaunches(candidate: Candidate, verifications: Record<string, MotifVerification>): LaunchSpec[] {
  return candidate.assignments.map(a => assignmentToLaunch(a, verifications[a.motifId]));
}

/** 供画布绘制轨迹用：某分配在绝对代的代表点（细胞质心）。 */
export function assignmentCentroidAt(
  assignment: MotifAssignment, verif: MotifVerification, gen: number,
): [number, number] | null {
  if (gen < assignment.launchGen) return null;
  const cells = trajectoryCellsAt(verif.alignment.oriented, assignment.phase, gen - assignment.launchGen);
  if (cells.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of cells) { sx += x + assignment.px; sy += y + assignment.py; }
  return [sx / cells.length, sy / cells.length];
}
