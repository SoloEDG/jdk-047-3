import type { Grid } from '../../../shared/types';
import type { Point } from '../model/types';

export interface ExtractRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * 从现有网格的矩形截取区域中提取母题：收集所有存活细胞，
 * 按活细胞包围盒归一化到 (0,0)，保留原始形态（不做任何旋转或替换）。
 */
export function extractMotifFromGrid(grid: Grid, size: number, rect: ExtractRect): { cells: Point[]; count: number } {
  const x0 = Math.max(0, Math.min(rect.x0, rect.x1));
  const x1 = Math.min(size - 1, Math.max(rect.x0, rect.x1));
  const y0 = Math.max(0, Math.min(rect.y0, rect.y1));
  const y1 = Math.min(size - 1, Math.max(rect.y0, rect.y1));
  const raw: Point[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (grid[y * size + x] === 1) raw.push([x, y]);
    }
  }
  if (raw.length === 0) return { cells: [], count: 0 };
  const minX = Math.min(...raw.map(p => p[0]));
  const minY = Math.min(...raw.map(p => p[1]));
  const cells = raw.map(([x, y]) => [x - minX, y - minY] as Point)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  return { cells, count: raw.length };
}

/** 标准滑翔机形态（与 features/grid/model/patterns.ts 中的 glider 一致）。 */
export const CANONICAL_GLIDER: Point[] = [
  [1, 0], [2, 1], [0, 2], [1, 2], [2, 2],
];

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
