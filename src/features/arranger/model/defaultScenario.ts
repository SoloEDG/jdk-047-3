import type { ArrangerDraft, MeetingSpec, Motif, SearchRanges } from './types';
import { CANONICAL_GLIDER } from '../lib/extraction';

/**
 * 内置示例剧本「双会护三」：
 * 从默认花园网格中心 (9,9) 截取的标准滑翔机作为原母题（锁定、不替换），
 * 用当前规则的各向同性把同一母题朝向对齐到四个入射方向；
 * 约定两次细胞级会合（上廊 SE×SW、下廊 NE×NW），
 * 第三个母题「护弦」锁定并受保护，除第二次约定会合外不得有任何接触。
 *
 * 位置/出发代范围刻意收窄到构造解邻域，使默认搜索可以完整枚举并给出 found；
 * 用户在界面放宽范围或相位后，预算截断会如实显示「搜索未完」。
 */
export function createDefaultMotifs(now = new Date().toISOString()): Motif[] {
  const base = {
    cells: CANONICAL_GLIDER.map(p => [...p] as [number, number]),
    source: {
      kind: 'builtin' as const,
      rect: { x0: 9, y0: 9, x1: 11, y1: 11 },
      label: '截取自主工作台花园网格中心 (9,9) 的滑翔机',
    },
    locked: true,
    createdAt: now,
  };
  return [
    { ...base, id: 'motif-qing', name: '青翎 · 母题一', requestedDir: 'SE', allowedPhases: [0], protected: false },
    { ...base, id: 'motif-dan', name: '丹翎 · 母题二', requestedDir: 'SW', allowedPhases: [0], protected: false },
    { ...base, id: 'motif-hu', name: '护弦 · 母题三（锁定保护）', requestedDir: 'NE', allowedPhases: [0], protected: true },
    { ...base, id: 'motif-xuan', name: '玄翎 · 母题四', requestedDir: 'NW', allowedPhases: [0], protected: false },
  ];
}

export function createDefaultMeetings(): MeetingSpec[] {
  return [
    {
      id: 'meeting-upper',
      name: '第一次会合 · 上廊',
      aId: 'motif-qing',
      bId: 'motif-dan',
      zone: { x0: 8, y0: 2, x1: 13, y1: 7 },
      targetGen: 8,
      tolerance: 1,
    },
    {
      id: 'meeting-lower',
      name: '第二次会合 · 下廊',
      aId: 'motif-hu',
      bId: 'motif-xuan',
      zone: { x0: 8, y0: 12, x1: 14, y1: 17 },
      targetGen: 26,
      tolerance: 1,
    },
  ];
}

export function createDefaultRanges(): SearchRanges {
  return {
    perMotif: {
      'motif-qing': { px: [5, 6], py: [2, 3], launch: [0, 0] },
      'motif-dan': { px: [13, 14], py: [2, 3], launch: [0, 0] },
      'motif-hu': { px: [5, 6], py: [16, 17], launch: [17, 18] },
      'motif-xuan': { px: [12, 13], py: [16, 17], launch: [17, 18] },
    },
    horizon: 64,
    maxCandidates: 2000,
    timeBudgetMs: 15000,
  };
}

export function createDefaultDraft(): ArrangerDraft {
  return {
    motifs: createDefaultMotifs(),
    meetings: createDefaultMeetings(),
    ranges: createDefaultRanges(),
    selectedCandidateId: null,
    lastResult: null,
    updatedAt: new Date().toISOString(),
  };
}

/** 清空后的空白剧本（用户自行截取母题时使用）。 */
export function createEmptyDraft(): ArrangerDraft {
  return {
    motifs: [],
    meetings: [
      { id: 'meeting-1', name: '约定会合一', aId: '', bId: '', zone: { x0: 8, y0: 8, x1: 15, y1: 15 }, targetGen: 16, tolerance: 4 },
      { id: 'meeting-2', name: '约定会合二', aId: '', bId: '', zone: { x0: 8, y0: 8, x1: 15, y1: 15 }, targetGen: 32, tolerance: 4 },
    ],
    ranges: { perMotif: {}, horizon: 64, maxCandidates: 1200, timeBudgetMs: 10000 },
    selectedCandidateId: null,
    lastResult: null,
    updatedAt: new Date().toISOString(),
  };
}
