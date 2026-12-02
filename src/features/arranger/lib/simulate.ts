import type { Grid, Rule, Voice, Rhythm, CellEvent } from '../../../shared/types';
import { evolve } from '../../grid/lib/evolve';
import { mapEvents } from '../../mapping/lib/mapEvents';
import type {
  Candidate, ChangedNote, ContactRecord, ContactCell, EncounterRecord,
  MeetingSpec, MotifAssignment, Point, UnexpectedInteraction,
} from '../model/types';
import { noteName, pointKey, wrapCoord } from './geometry';
import { trajectoryCellsAt } from './verifyMotif';
import type { MotifVerification } from '../model/types';

export interface LaunchSpec {
  motifId: string;
  atGen: number;
  cells: Point[];
}

export interface TimelineFrame {
  gen: number;
  /** 注入当代出发母题之后的网格（本代状态）。 */
  grid: Grid;
  /** 由本代演化到下一代产生的真实细胞事件（与主工作台 evolve 完全一致）。 */
  events: CellEvent[];
}

export interface PlanRun {
  frames: TimelineFrame[];
  contacts: ContactRecord[];
  motifOrder: string[];
}

/**
 * 与 features/grid/lib/evolve.ts 完全同构的单步演化，额外维护每个存活细胞的
 * 母题归属位掩码（仅用于接触归因；不参与死活计数，因此网格结果与官方 evolve 逐格一致）。
 */
export function advanceTagged(
  grid: Grid, tags: Uint16Array, size: number, rule: Rule,
): { grid: Grid; tags: Uint16Array; events: CellEvent[] } {
  const next = Array<number>(grid.length).fill(0);
  const nextTags = new Uint16Array(grid.length);
  const events: CellEvent[] = [];
  const wrap = rule.boundary === 'wrap';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      let count = 0;
      let claim = grid[index] === 1 ? tags[index] : 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          let nx = x + dx;
          let ny = y + dy;
          if (wrap) { nx = (nx + size) % size; ny = (ny + size) % size; }
          else if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
          const nindex = ny * size + nx;
          count += grid[nindex];
          if (grid[nindex] === 1) claim |= tags[nindex];
        }
      }
      const alive = grid[index] === 1;
      const survives = (alive ? rule.survive : rule.birth).includes(count);
      next[index] = survives ? 1 : 0;
      if (survives) nextTags[index] = claim;
      if (next[index] !== grid[index]) {
        events.push({ index, x, y, kind: next[index] ? 'birth' : 'death' });
      }
    }
  }
  return { grid: next, tags: nextTags, events };
}

function setBits(mask: number): number[] {
  const bits: number[] = [];
  let m = mask;
  while (m !== 0) {
    const low = m & -m;
    bits.push(31 - Math.clz32(low));
    m ^= low;
  }
  return bits;
}

interface RawContact {
  gen: number;
  pairKey: string;
  i: number;
  j: number;
  kind: 'overlap' | 'adjacent';
  cells: ContactCell[];
}

/** 在某一代状态上扫描不同母题归属细胞之间的重叠/八邻接接触。 */
function scanContacts(gen: number, grid: Grid, tags: Uint16Array, size: number, boundary: Rule['boundary']): RawContact[] {
  const found = new Map<string, RawContact>();
  const push = (i: number, j: number, kind: RawContact['kind'], a: ContactCell, b: ContactCell) => {
    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    const key = `${gen}|${lo}|${hi}`;
    let raw = found.get(key);
    if (!raw) {
      raw = { gen, pairKey: `${lo}|${hi}`, i: lo, j: hi, kind, cells: [] };
      found.set(key, raw);
    }
    const exists = raw.cells.some(c => c.x === a.x && c.y === a.y && c.side === a.side);
    if (!exists && raw.cells.length < 16) raw.cells.push(a);
    const exists2 = raw.cells.some(c => c.x === b.x && c.y === b.y && c.side === b.side);
    if (!exists2 && raw.cells.length < 16) raw.cells.push(b);
    if (kind === 'overlap') raw.kind = 'overlap';
  };
  const wrap = boundary === 'wrap';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      if (grid[index] !== 1) continue;
      const mask = tags[index];
      if (mask === 0) continue;
      // 同格重叠：一个细胞携带多个母题归属。
      const bits = setBits(mask);
      for (let p = 0; p < bits.length; p++) {
        for (let q = p + 1; q < bits.length; q++) {
          push(bits[p], bits[q], 'overlap', { x, y, side: 0 }, { x, y, side: 1 });
        }
      }
      // 八邻接接触（尾部残留提前触碰等），内联边界处理以降低搜索开销。
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          let nx = x + dx;
          let ny = y + dy;
          if (wrap) { nx = (nx + size) % size; ny = (ny + size) % size; }
          else if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
          const nindex = ny * size + nx;
          if (grid[nindex] !== 1) continue;
          const nmask = tags[nindex];
          if (nmask === 0) continue;
          const nbits = setBits(nmask);
          for (const i of bits) {
            for (const b of nbits) {
              if (i === b) continue;
              push(i, b, 'adjacent', { x, y, side: 0 }, { x: nx, y: ny, side: 1 });
            }
          }
        }
      }
    }
  }
  return [...found.values()];
}

/**
 * 运行一个完整方案的联合时间线：按出发代注入母题，使用与主工作台同构的
 * 演化推进，并逐代做真实细胞级接触检测（而非中心轨迹相交）。
 */
export function runPlan(
  size: number, rule: Rule, horizon: number,
  motifOrder: string[], launches: LaunchSpec[],
): PlanRun {
  let grid: Grid = Array<number>(size * size).fill(0);
  let tags: Uint16Array = new Uint16Array(size * size);
  const frames: TimelineFrame[] = [];
  const rawByPair = new Map<string, RawContact[]>();
  const bitOf = new Map(motifOrder.map((id, i) => [id, i]));
  for (const launch of launches) {
    if (!bitOf.has(launch.motifId)) throw new Error(`未知母题 ${launch.motifId}`);
  }
  const bound = rule.boundary;
  for (let gen = 0; gen < horizon; gen++) {
    for (const launch of launches) {
      if (launch.atGen !== gen) continue;
      const bit = bitOf.get(launch.motifId)!;
      for (const [x, y] of launch.cells) {
        const wx = wrapCoord(x, size, bound);
        const wy = wrapCoord(y, size, bound);
        if (wx === null || wy === null) continue;
        const index = wy * size + wx;
        grid[index] = 1;
        tags[index] |= 1 << bit;
      }
    }
    const rawContacts = scanContacts(gen, grid, tags, size, bound);
    for (const raw of rawContacts) {
      const key = raw.pairKey;
      const list = rawByPair.get(key) ?? [];
      list.push(raw);
      rawByPair.set(key, list);
    }
    const stepped = advanceTagged(grid, tags, size, rule);
    frames.push({ gen, grid: [...grid], events: stepped.events });
    grid = stepped.grid;
    tags = stepped.tags;
  }
  // 把逐代接触压缩为“片段”（同一对母题连续代的接触归为一个 episode）。
  const contacts: ContactRecord[] = [];
  for (const [pairKey, raws] of rawByPair) {
    const [bi, bj] = pairKey.split('|').map(Number);
    const pair: [string, string] = [motifOrder[bi] ?? `m${bi}`, motifOrder[bj] ?? `m${bj}`];
    let episode = -1;
    let lastGen = -999;
    for (const raw of raws.sort((a, b) => a.gen - b.gen)) {
      if (raw.gen !== lastGen + 1) episode++;
      lastGen = raw.gen;
      const rep = raw.cells[0] ?? { x: 0, y: 0 };
      contacts.push({
        gen: raw.gen, pair, episode, kind: raw.kind,
        x: rep.x, y: rep.y, cells: raw.cells,
      });
    }
  }
  contacts.sort((a, b) => a.gen - b.gen || a.pair[0].localeCompare(b.pair[0]));
  return { frames, contacts, motifOrder };
}

export function pointInZone(x: number, y: number, zone: { x0: number; y0: number; x1: number; y1: number }): boolean {
  return x >= zone.x0 && x <= zone.x1 && y >= zone.y0 && y <= zone.y1;
}

export function zoneExpanded(zone: MeetingSpec['zone'], pad: number) {
  return { x0: zone.x0 - pad, y0: zone.y0 - pad, x1: zone.x1 + pad, y1: zone.y1 + pad };
}

function contactInZone(contact: ContactRecord, zone: MeetingSpec['zone']): boolean {
  if (pointInZone(contact.x, contact.y, zone)) return true;
  return contact.cells.some(c => pointInZone(c.x, c.y, zone));
}

function pairMatches(contact: ContactRecord, aId: string, bId: string): boolean {
  const [p, q] = contact.pair;
  return (p === aId && q === bId) || (p === bId && q === aId);
}

export interface ClassificationInput {
  meetings: MeetingSpec[];
  protectedIds: Set<string>;
  assignments: MotifAssignment[];
  run: PlanRun;
  /** 搜索阶段的轻量模式：不计算乐器事件明细。 */
  annotate?: boolean;
  voices?: Voice[];
  rhythm?: Rhythm;
  rule: Rule;
  size: number;
  verifications: Record<string, MotifVerification>;
}

/** 由方案参数构造每次出发的绝对坐标细胞。 */
export function assignmentToLaunch(assignment: MotifAssignment, verif: MotifVerification): LaunchSpec {
  const oriented = verif.alignment.oriented;
  const rel = trajectoryCellsAt(oriented, assignment.phase, 0);
  return {
    motifId: assignment.motifId,
    atGen: assignment.launchGen,
    cells: rel.map(([x, y]) => [x + assignment.px, y + assignment.py] as Point),
  };
}

function nearestInteractionNotes(
  gen: number, contact: ContactRecord, run: PlanRun,
  voices: Voice[] | undefined, rhythm: Rhythm | undefined, size: number,
  isolatedEventKeys: Set<string> | null,
): ChangedNote[] {
  const frame = run.frames[gen];
  if (!frame || !voices || !rhythm) return [];
  const notes = mapEvents(frame.events, voices, size);
  const nearby = new Set<number>();
  for (const c of contact.cells) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = c.x + dx;
      const ny = c.y + dy;
      if (nx >= 0 && nx < size && ny >= 0 && ny < size) nearby.add(pointKey(nx, ny, size));
    }
  }
  return notes
    .filter(note => nearby.has(note.index))
    .map(note => {
      const key = `${note.index}:${note.kind}`;
      const interactionCaused = isolatedEventKeys ? !isolatedEventKeys.has(key) : true;
      return {
        index: note.index, x: note.index % size, y: Math.floor(note.index / size),
        kind: note.kind, region: note.region, instrument: note.instrument, midi: note.midi,
        noteName: noteName(note.midi), gateOpen: rhythm.gates[note.region][gen % 16], interactionCaused,
      };
    })
    .filter(n => !isolatedEventKeys || n.interactionCaused);
}

/** 计算每个母题单独演化时的事件键并集，用于精确归因“被交互改变的乐器事件”。 */
export function isolatedEventKeys(
  size: number, rule: Rule, horizon: number,
  motifOrder: string[], launches: LaunchSpec[], verifications: Record<string, MotifVerification>,
  assignments: MotifAssignment[],
): Set<string> {
  const keys = new Set<string>();
  for (const assignment of assignments) {
    const verif = verifications[assignment.motifId];
    if (!verif) continue;
    const launch = assignmentToLaunch(assignment, verif);
    const solo = runPlan(size, rule, horizon, [assignment.motifId], [launch]);
    for (const frame of solo.frames) for (const ev of frame.events) keys.add(`${ev.index}:${ev.kind}`);
  }
  void motifOrder;
  void launches;
  return keys;
}

/** 对一次完整联合运行做会合/意外分类并评分。 */
export function classifyCandidate(input: ClassificationInput): Candidate {
  const { meetings, protectedIds, run } = input;
  const contacts = run.contacts;
  const encounters: EncounterRecord[] = [];
  const missingMeetings: string[] = [];
  const sanctionedMoments = new Set<ContactRecord>();

  for (const meeting of meetings) {
    const windowLo = meeting.targetGen - meeting.tolerance;
    const windowHi = meeting.targetGen + meeting.tolerance;
    const candidates = contacts.filter(c =>
      pairMatches(c, meeting.aId, meeting.bId) &&
      c.gen >= windowLo && c.gen <= windowHi && contactInZone(c, meeting.zone));
    if (candidates.length === 0) {
      missingMeetings.push(meeting.id);
      continue;
    }
    candidates.sort((a, b) =>
      Math.abs(a.gen - meeting.targetGen) - Math.abs(b.gen - meeting.targetGen) ||
      (a.kind === 'overlap' ? -1 : 1) - (b.kind === 'overlap' ? -1 : 1) || a.gen - b.gen);
    const chosen = candidates[0];
    // 同一片段内的其它时刻也算该约定会合的一部分。
    for (const c of contacts) {
      if (pairMatches(c, meeting.aId, meeting.bId) && c.episode === chosen.episode && c.pair[0] === chosen.pair[0]) {
        sanctionedMoments.add(c);
      }
    }
    const isolated = input.annotate && input.voices && input.rhythm
      ? isolatedEventKeys(input.size, input.rule, run.frames.length, run.motifOrder, [], input.verifications, input.assignments)
      : null;
    const changedNotes = input.annotate && input.voices && input.rhythm
      ? nearestInteractionNotes(chosen.gen, chosen, run, input.voices, input.rhythm, input.size, isolated)
      : [];
    encounters.push({
      meetingId: meeting.id, meetingName: meeting.name, pair: chosen.pair,
      gen: chosen.gen, zone: meeting.zone, beatDeviation: chosen.gen - meeting.targetGen,
      contact: chosen, changedNotes,
    });
  }

  // 未被任何约定会合认领的接触片段 → 意外交互（按片段去重，取最早时刻）。
  const episodeKeys = new Set<string>();
  const unexpected: UnexpectedInteraction[] = [];
  for (const c of contacts) {
    if (sanctionedMoments.has(c)) continue;
    const ekey = `${c.pair[0]}|${c.pair[1]}|${c.episode}`;
    if (episodeKeys.has(ekey)) continue;
    episodeKeys.add(ekey);
    const episodeMoments = contacts.filter(x =>
      x.pair[0] === c.pair[0] && x.pair[1] === c.pair[1] && x.episode === c.episode);
    const first = episodeMoments.sort((a, b) => a.gen - b.gen)[0];
    const involvesProtected = c.pair.some(id => protectedIds.has(id));
    let nearMeetingId: string | undefined;
    let reason: string;
    const near = meetings.find(m => pairMatches(first, m.aId, m.bId));
    if (near) nearMeetingId = near.id;
    if (involvesProtected) {
      const protectedName = c.pair.find(id => protectedIds.has(id))!;
      const other = c.pair.find(id => !protectedIds.has(id)) ?? c.pair[0];
      reason = `受保护母题「${protectedName}」在第 ${first.gen} 代与「${other}」发生${first.kind === 'overlap' ? '细胞重叠' : '八邻尾部'}接触，保护约束被破坏`
        + (near ? `（且不属于「${near.name}」落在区域与拍点窗口内的有效会合）` : '（该配对没有任何约定会合）');
    } else if (near) {
      const inZone = contactInZone(first, near.zone);
      const inWindow = first.gen >= near.targetGen - near.tolerance && first.gen <= near.targetGen + near.tolerance;
      if (inZone && !inWindow) reason = `与「${near.name}」同一对母题，但接触发生在约定拍点窗口外（第 ${first.gen} 代，目标第 ${near.targetGen} 代），可能是提前触碰或残留延续`;
      else if (inWindow && !inZone) reason = `与「${near.name}」同一对母题，但接触位置偏离期望碰撞区域`;
      else reason = `与「${near.name}」的约定会合出现了额外的提前/残留接触片段（不能只把中心轨迹相交当作合法碰撞）`;
    } else {
      reason = `第 ${first.gen} 代「${first.pair[0]}」与「${first.pair[1]}」在两次约定之外发生${first.kind === 'overlap' ? '重叠' : '尾部邻接'}接触`;
    }
    const isolated = input.annotate && input.voices && input.rhythm
      ? isolatedEventKeys(input.size, input.rule, run.frames.length, run.motifOrder, [], input.verifications, input.assignments)
      : null;
    const changedNotes = input.annotate && input.voices && input.rhythm
      ? nearestInteractionNotes(first.gen, first, run, input.voices, input.rhythm, input.size, isolated)
      : [];
    unexpected.push({ gen: first.gen, pair: first.pair, episode: first.episode, kind: first.kind, x: first.x, y: first.y, reason, nearMeetingId, contact: first, changedNotes });
  }
  unexpected.sort((a, b) => a.gen - b.gen);
  const firstUnexpected = unexpected[0] ?? null;

  // 保护约束：受保护母题不得参与任何未被约定认领的接触。
  const protectionViolation = unexpected.some(u => u.pair.some(id => protectedIds.has(id)));
  const meetingsOk = missingMeetings.length === 0;
  const feasible = meetingsOk && !protectionViolation;

  const beatDeviationTotal = encounters.reduce((sum, e) => sum + Math.abs(e.beatDeviation), 0);
  const beatDeviationMax = encounters.reduce((m, e) => Math.max(m, Math.abs(e.beatDeviation)), 0);
  const noiseEpisodes = unexpected.length;
  let noiseEvents = 0;
  for (const u of unexpected) {
    const frame = run.frames[u.gen];
    if (!frame) continue;
    const near = new Set<number>();
    for (const c of u.contact.cells) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = c.x + dx;
        const ny = c.y + dy;
        if (nx >= 0 && nx < input.size && ny >= 0 && ny < input.size) near.add(pointKey(nx, ny, input.size));
      }
    }
    noiseEvents += frame.events.filter(ev => near.has(ev.index)).length;
  }
  const score = beatDeviationTotal * 100 + noiseEpisodes * 60 + noiseEvents * 2 + (protectionViolation ? 100000 : 0);

  return {
    id: '',
    assignments: input.assignments,
    feasible,
    missingMeetings,
    encounters,
    unexpected,
    firstUnexpected,
    beatDeviationTotal,
    beatDeviationMax,
    noiseEpisodes,
    noiseEvents,
    score,
  };
}

/** 供试听/确认使用：带乐器事件归因的完整分类。 */
export function classifyPlanDetailed(
  meetings: MeetingSpec[], protectedIds: Set<string>, assignments: MotifAssignment[],
  run: PlanRun, rule: Rule, size: number, verifications: Record<string, MotifVerification>,
  voices: Voice[], rhythm: Rhythm,
): Candidate {
  const candidate = classifyCandidate({
    meetings, protectedIds, assignments, run, annotate: true,
    voices, rhythm, rule, size, verifications,
  });
  candidate.id = 'detailed';
  return candidate;
}

/** 用主工作台的 evolve 直接复算一帧（供“重新打开核对”与录制校验共用）。 */
export function verifyFrameHash(grid: Grid, size: number, rule: Rule, expectedHash: string): boolean {
  const output = evolve(grid, size, rule);
  let hash = 2166136261;
  for (const value of output.grid) {
    hash ^= value;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0') === expectedHash;
}
