import type { Rule } from '../../../shared/types';
import { evolve } from '../../grid/lib/evolve';
import type { MotifVerification, PhaseTrajectory, Point } from '../model/types';
import { alignTransform, dirOfVector, normalizeCells, transformPoints, transformVector } from './geometry';

const PROBE_SIZE = 96;
const PROBE_MARGIN = 30;
const MAX_PERIOD = 120;

function coordsOf(grid: number[], size: number): Point[] {
  const out: Point[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y * size + x] === 1) out.push([x, y]);
    }
  }
  return out;
}

function sameTranslatedSet(a: Point[], b: Point[], dx: number, dy: number): boolean {
  if (a.length !== b.length) return false;
  const want = new Set(a.map(([x, y]) => `${x + dx},${y + dy}`));
  if (want.size !== b.length) return false;
  for (const [x, y] of b) if (!want.has(`${x},${y}`)) return false;
  return true;
}

/**
 * 在当前规则下独立模拟母题，验证它是否为自行移动的周期平移体，
 * 测出真实周期 P 与每周期位移，并记录 P 个起步相位的细胞坐标。
 */
export function verifyPhaseTrajectory(cells: Point[], rule: Rule): PhaseTrajectory & { ok: boolean; reason?: string } {
  const normalized = normalizeCells(cells);
  if (normalized.length === 0) return { period: 0, displacement: [0, 0], dir: null, phases: [], ok: false, reason: '截取区域内没有存活细胞' };
  const grid = Array<number>(PROBE_SIZE * PROBE_SIZE).fill(0);
  for (const [x, y] of normalized) grid[(PROBE_MARGIN + y) * PROBE_SIZE + PROBE_MARGIN + x] = 1;
  const origin: Point = [PROBE_MARGIN, PROBE_MARGIN];
  const initial = coordsOf(grid, PROBE_SIZE).map(([x, y]) => [x - origin[0], y - origin[1]] as Point);
  let current = grid;
  const phaseCoords: Point[][] = [initial.map(p => [...p] as Point)];
  for (let t = 1; t <= MAX_PERIOD; t++) {
    const output = evolve(current, PROBE_SIZE, { ...rule, boundary: 'wall' });
    current = output.grid;
    const coords = coordsOf(current, PROBE_SIZE).map(([x, y]) => [x - origin[0], y - origin[1]] as Point);
    if (coords.length === 0) {
      return { period: 0, displacement: [0, 0], dir: null, phases: phaseCoords, ok: false, reason: `第 ${t} 代母题消亡，不是可持续移动的母题` };
    }
    // 检测 S_t 是否为 S_0 的平移复现（即一个完整周期结束）。
    let found: Point | null = null;
    if (initial.length > 0) {
      const [ax, ay] = initial[0];
      for (const [qx, qy] of coords) {
        const dx = qx - ax;
        const dy = qy - ay;
        if (sameTranslatedSet(initial, coords, dx, dy)) { found = [dx, dy]; break; }
      }
    }
    if (found) {
      const [dx, dy] = found;
      const phases = phaseCoords.slice(0, t);
      return { period: t, displacement: [dx, dy], dir: dirOfVector(dx, dy), phases, ok: true };
    }
    if (t < MAX_PERIOD) phaseCoords.push(coords);
  }
  return { period: 0, displacement: [0, 0], dir: null, phases: phaseCoords, ok: false, reason: `${MAX_PERIOD} 代内未出现平移复现，可能是振荡体或规则下不稳定` };
}

/** 验证单个母题并按用户指定方向给出朝向对齐方案。 */
export function verifyMotif(motifId: string, cells: Point[], requestedDir: MotifVerification['alignment']['requestedDir'], rule: Rule): MotifVerification {
  const native = verifyPhaseTrajectory(cells, rule);
  if (!native.ok || native.period === 0) {
    return {
      motifId,
      selfMoving: false,
      native: { period: native.period, displacement: native.displacement, dir: native.dir, phases: native.phases },
      alignment: {
        transform: 0, exact: false, requestedDir,
        oriented: { period: 0, displacement: [0, 0], dir: null, phases: [] },
      },
      message: native.reason ?? '未能验证母题位移与周期',
    };
  }
  const alignment = alignTransform(native.displacement, requestedDir);
  // 用同一二面体变换重采样全部相位，并按朝向之后的相位 0 包围盒归一化锚点。
  const transformedPhases = native.phases.map(phase => transformPoints(phase, alignment.transform));
  const minX = Math.min(...transformedPhases[0].map(p => p[0]));
  const minY = Math.min(...transformedPhases[0].map(p => p[1]));
  const orientedPhases = transformedPhases.map(phase =>
    phase.map(([x, y]) => [x - minX, y - minY] as Point).sort((a, b) => a[1] - b[1] || a[0] - b[0]),
  );
  const orientedDisplacement = transformVector(native.displacement, alignment.transform);
  const oriented: PhaseTrajectory = {
    period: native.period,
    displacement: orientedDisplacement,
    dir: alignment.orientedDir,
    phases: orientedPhases,
  };
  const nativeDirText = native.dir ? directionText(native.dir) : `位移(${native.displacement[0]},${native.displacement[1]})`;
  const alignText = alignment.exact
    ? `与指定方向 ${directionText(requestedDir)} 精确一致`
    : `当前规则下该母题只能朝向 ${oriented.dir ? directionText(oriented.dir) : `位移(${orientedDisplacement[0]},${orientedDisplacement[1]})`}，已取最近朝向`;
  return {
    motifId,
    selfMoving: true,
    native: { period: native.period, displacement: native.displacement, dir: native.dir, phases: native.phases },
    alignment: { transform: alignment.transform, exact: alignment.exact, requestedDir, oriented },
    message: `实测周期 ${native.period} 代 · 每周期位移 (${native.displacement[0]}, ${native.displacement[1]}) · 原生${nativeDirText}；朝向对齐：${alignText}`,
  };
}

function directionText(dir: string): string {
  const map: Record<string, string> = {
    E: '向东', SE: '向东南', S: '向南', SW: '向西南', W: '向西', NW: '向西北', N: '向北', NE: '向东北',
  };
  return map[dir] ?? dir;
}

/**
 * 给定朝向相位轨迹、起步相位 phi0 与起步后相对步数 k，
 * 返回相对锚点的细胞坐标（含周期平移）。
 */
export function trajectoryCellsAt(traj: PhaseTrajectory, phase0: number, k: number): Point[] {
  const P = traj.period;
  if (P === 0) return [];
  const t = phase0 + k;
  const q = Math.floor(t / P);
  const r = ((t % P) + P) % P;
  const base = traj.phases[r] ?? [];
  const [vx, vy] = traj.displacement;
  return base.map(([x, y]) => [x + q * vx, y + q * vy] as Point);
}
