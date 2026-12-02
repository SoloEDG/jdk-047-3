import type { DihedralId, Dir8, Point } from '../model/types';

/** 八方向单位向量（y 向下，与网格坐标一致）。 */
export const DIR_VECTORS: Record<Dir8, Point> = {
  E: [1, 0],
  SE: [1, 1],
  S: [0, 1],
  SW: [-1, 1],
  W: [-1, 0],
  NW: [-1, -1],
  N: [0, -1],
  NE: [1, -1],
};

export const DIR_LABELS: Record<Dir8, string> = {
  E: '向东 →',
  SE: '向东南 ↘',
  S: '向南 ↓',
  SW: '向西南 ↙',
  W: '向西 ←',
  NW: '向西北 ↖',
  N: '向北 ↑',
  NE: '向东北 ↗',
};

export const DIR_ORDER: Dir8[] = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];

/** 由位移向量推断八方向；非轴向/非对角的滑移返回 null。 */
export function dirOfVector(dx: number, dy: number): Dir8 | null {
  if (dx === 0 && dy === 0) return null;
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  for (const dir of DIR_ORDER) {
    const [vx, vy] = DIR_VECTORS[dir];
    // 允许位移是单位方向的整数倍（如每周期 (2,0)）。
    if (vx === 0) {
      if (dx === 0 && sy === vy && Math.abs(dy) > 0) return dir;
    } else if (vy === 0) {
      if (dy === 0 && sx === vx && Math.abs(dx) > 0) return dir;
    } else if (sx === vx && sy === vy && Math.abs(dx) === Math.abs(dy)) {
      return dir;
    }
  }
  return null;
}

/** 方向之间的角距离（0..4，以八分之一圆为单位）。 */
export function dirDistance(a: Dir8, b: Dir8): number {
  const ia = DIR_ORDER.indexOf(a);
  const ib = DIR_ORDER.indexOf(b);
  const d = Math.abs(ia - ib) % 8;
  return Math.min(d, 8 - d);
}

/**
 * 二面体变换（网格坐标系，y 向下）。
 * 0:恒等 1:顺时针90° 2:180° 3:逆时针90°
 * 4:左右镜像 5:镜像后顺90 6:镜像后180 7:镜像后逆90
 * 规则只依赖邻居计数，所有二面体变换都保持演化等价。
 */
export function transformPoint(p: Point, id: DihedralId): Point {
  const [x, y] = p;
  switch (id) {
    case 0: return [x, y];
    case 1: return [y, -x];
    case 2: return [-x, -y];
    case 3: return [-y, x];
    case 4: return [-x, y];
    case 5: return [y, x];
    case 6: return [x, -y];
    case 7: return [-y, -x];
  }
}

export function transformPoints(cells: Point[], id: DihedralId): Point[] {
  return cells.map(p => transformPoint(p, id));
}

/** 平移细胞集合，并用包围盒最小坐标归一化到 (0,0) 起。 */
export function normalizeCells(cells: Point[]): Point[] {
  if (cells.length === 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  for (const [x, y] of cells) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  return cells.map(([x, y]) => [x - minX, y - minY] as Point)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** 对一个位移向量施加同一变换（线性部分）。 */
export function transformVector(v: Point, id: DihedralId): Point {
  return transformPoint(v, id);
}

/** 选择能把原生滑移方向对齐到请求方向的变换；找不到精确对齐时返回角距最小者。 */
export function alignTransform(nativeDisplacement: Point, requested: Dir8): {
  transform: DihedralId;
  exact: boolean;
  orientedDisplacement: Point;
  orientedDir: Dir8 | null;
} {
  let best: { id: DihedralId; dist: number; exact: boolean; v: Point; dir: Dir8 | null } | null = null;
  for (let id = 0 as DihedralId; id <= 7; id = (id + 1) as DihedralId) {
    const v = transformVector(nativeDisplacement, id);
    const dir = dirOfVector(v[0], v[1]);
    const dist = dir ? dirDistance(dir, requested) : 99;
    const exact = dir === requested;
    if (!best || dist < best.dist || (dist === best.dist && exact && !best.exact)) {
      best = { id, dist, exact, v, dir };
    }
    if (exact) break;
  }
  const chosen = best!;
  return { transform: chosen.id, exact: chosen.exact, orientedDisplacement: chosen.v, orientedDir: chosen.dir };
}

export function pointKey(x: number, y: number, size: number): number {
  return y * size + x;
}

/** 边界感知的坐标取模/裁剪，与 evolve 的边界规则一致。 */
export function wrapCoord(v: number, size: number, boundary: 'wrap' | 'wall'): number | null {
  if (boundary === 'wrap') return ((v % size) + size) % size;
  return v >= 0 && v < size ? v : null;
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}
