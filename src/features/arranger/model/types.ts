import type { Instrument, Rule } from '../../../shared/types';

/** 八方向（按网格坐标，y 向下）。 */
export type Dir8 = 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW' | 'N' | 'NE';

export type Point = [number, number];

export interface CellRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 二面体变换编号：0..3 为旋转，4..7 为先镜像再旋转。 */
export type DihedralId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** 从现有网格截取的母题（保留原始细胞坐标，局部原点为截取框左上）。 */
export interface Motif {
  id: string;
  name: string;
  /** 原始活细胞相对坐标（已按活细胞包围盒归一化，min x/y = 0）。 */
  cells: Point[];
  /** 来源说明，便于在界面上核对“原母题未被替换”。 */
  source: {
    kind: 'grid-rect' | 'builtin';
    rect?: CellRect;
    gridHash?: string;
    label: string;
  };
  /** 用户指定的入射（行进）方向。 */
  requestedDir: Dir8;
  /** 允许的起步相位（周期内的相位下标）；空数组表示全部相位。 */
  allowedPhases: number[];
  /** 锁定：搜索与编辑都不得替换为其它母题。 */
  locked: boolean;
  /** 保护：除约定会合外不得与任何母题发生细胞级接触。 */
  protected: boolean;
  createdAt: string;
}

export interface Zone {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 一条约定会合：指定两对母题、期望碰撞区域与目标拍点（代）。 */
export interface MeetingSpec {
  id: string;
  name: string;
  aId: string;
  bId: string;
  zone: Zone;
  /** 目标拍点，以演化代计（每代是一个八分步，两代为一拍）。 */
  targetGen: number;
  /** 允许的拍点偏差窗口（代）。 */
  tolerance: number;
}

/** 单个母题的限定放置位置与出发代范围。 */
export interface MotifRange {
  /** 放置锚点（朝向归一化包围盒左上）的允许范围。 */
  px: [number, number];
  py: [number, number];
  /** 出发代允许范围。 */
  launch: [number, number];
}

export interface SearchRanges {
  /** 每个母题各自的位置/出发代限定范围。 */
  perMotif: Record<string, MotifRange>;
  /** 联合模拟的时间上限（绝对代）。 */
  horizon: number;
  /** 完整候选权威模拟的预算。 */
  maxCandidates: number;
  /** 搜索墙钟预算（毫秒）。 */
  timeBudgetMs: number;
}

export function defaultMotifRange(size = 24): MotifRange {
  return { px: [0, size - 4], py: [0, size - 4], launch: [0, 16] };
}

export interface PhaseTrajectory {
  period: number;
  displacement: Point;
  dir: Dir8 | null;
  /** phases[phi] = 从相位 phi 起步时，相对锚点的细胞坐标集合。 */
  phases: Point[][];
}

export interface MotifVerification {
  motifId: string;
  /** 原生图案是否在当前规则下找到平移复现。 */
  selfMoving: boolean;
  native: PhaseTrajectory;
  /** 为满足指定入射方向而选择的朝向变换。 */
  alignment: {
    transform: DihedralId;
    exact: boolean;
    requestedDir: Dir8;
    oriented: PhaseTrajectory;
  };
  message: string;
}

export interface MotifAssignment {
  motifId: string;
  px: number;
  py: number;
  launchGen: number;
  phase: number;
  transform: DihedralId;
}

export interface ContactCell {
  x: number;
  y: number;
  side: 0 | 1;
}

export interface ContactRecord {
  gen: number;
  pair: [string, string];
  episode: number;
  kind: 'overlap' | 'adjacent';
  /** 代表性接触格。 */
  x: number;
  y: number;
  cells: ContactCell[];
}

export interface ChangedNote {
  index: number;
  x: number;
  y: number;
  kind: 'birth' | 'death';
  region: number;
  instrument: Instrument;
  midi: number;
  noteName: string;
  /** 该步节奏门是否放行（放行时试听才会真正发声）。 */
  gateOpen: boolean;
  /** 是否由跨母题接触局部引入（相对孤立轨迹的差异事件）。 */
  interactionCaused: boolean;
}

export interface EncounterRecord {
  meetingId: string;
  meetingName: string;
  pair: [string, string];
  gen: number;
  zone: Zone;
  beatDeviation: number;
  contact: ContactRecord;
  changedNotes: ChangedNote[];
}

export interface UnexpectedInteraction {
  gen: number;
  pair: [string, string];
  episode: number;
  kind: 'overlap' | 'adjacent';
  x: number;
  y: number;
  reason: string;
  /** 若落在某条会合的区域/时间内但配对或场次不符。 */
  nearMeetingId?: string;
  contact: ContactRecord;
  changedNotes: ChangedNote[];
}

export interface Candidate {
  id: string;
  assignments: MotifAssignment[];
  feasible: boolean;
  missingMeetings: string[];
  encounters: EncounterRecord[];
  unexpected: UnexpectedInteraction[];
  firstUnexpected: UnexpectedInteraction | null;
  /** 两次约定会合的绝对拍点偏差之和（代）。 */
  beatDeviationTotal: number;
  beatDeviationMax: number;
  /** 意外接触片段数（额外杂音的结构性指标）。 */
  noiseEpisodes: number;
  /** 意外接触局部改变的细胞事件数。 */
  noiseEvents: number;
  /** 综合排序分：越小越好。 */
  score: number;
  /** 搜索阶段使用的内部标记。 */
  joinedFrom?: string[];
}

export type SearchState = 'found' | 'none' | 'incomplete';

export interface SearchResult {
  state: SearchState;
  candidates: Candidate[];
  evaluated: number;
  pairChecks: number;
  pairSims: number;
  budget: number;
  elapsedMs: number;
  /** 枚举空间是否已穷尽（false 表示被预算/时间截断）。 */
  exhausted: boolean;
  warnings: string[];
  generatedAt: string;
}

export interface Launch {
  motifId: string;
  atGen: number;
  /** 出发瞬间写入网格的绝对坐标细胞。 */
  cells: Point[];
}

/** 确认后交给主工作台节奏/录制的完整方案。 */
export interface ConfirmedPlan {
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  size: number;
  rule: Rule;
  bpm: number;
  motifs: Motif[];
  meetings: MeetingSpec[];
  ranges: SearchRanges;
  candidate: Candidate;
  launches: Launch[];
  horizon: number;
  /** 重新核对时由真实模拟复算的交会台账。 */
  ledger: EncounterRecord[];
  firstUnexpected: UnexpectedInteraction | null;
}

export interface ArrangerDraft {
  motifs: Motif[];
  meetings: MeetingSpec[];
  ranges: SearchRanges;
  selectedCandidateId: string | null;
  lastResult: SearchResult | null;
  updatedAt: string;
}
