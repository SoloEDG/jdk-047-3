import { useEffect, useRef, useState } from 'react';
import type { Grid } from '../../../shared/types';
import type {
  Candidate, ContactRecord, MeetingSpec, Motif, MotifVerification, Zone,
} from '../model/types';
import type { ExtractRect } from '../lib/extraction';
import { assignmentCentroidAt } from '../lib/search';
import { trajectoryCellsAt } from '../lib/verifyMotif';
import { wrapCoord } from '../lib/geometry';

export type CanvasMode = 'view' | 'extract' | 'zone-1' | 'zone-2';

interface Props {
  size: number;
  mode: CanvasMode;
  sourceGrid: Grid;
  liveGrid: Grid | null;
  motifs: Motif[];
  meetings: MeetingSpec[];
  verifications: Record<string, MotifVerification>;
  candidate: Candidate | null;
  horizon: number;
  liveGen: number | null;
  highlightContact: ContactRecord | null;
  onExtractRect: (rect: ExtractRect) => void;
  onZoneRect: (meetingId: string, zone: Zone) => void;
}

export const MOTIF_COLORS = ['#367e89', '#d77b60', '#af8d4e', '#7472a3', '#4f9d69', '#b0567a'];
const MEETING_COLORS = ['#2f7d88', '#7472a3'];
const CORAL = '#d05a45';

function motifColor(motifs: Motif[], id: string): string {
  const i = Math.max(0, motifs.findIndex(m => m.id === id));
  return MOTIF_COLORS[i % MOTIF_COLORS.length];
}

export function ArrangerCanvas(props: Props) {
  const { size, mode, meetings } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { size, mode, sourceGrid, liveGrid, motifs, meetings, verifications, candidate, highlightContact, horizon } = props;
    const W = canvas.width;
    const step = W / size;
    const px = (x: number) => x * step;
    const py = (y: number) => y * step;
    ctx.clearRect(0, 0, W, W);
    ctx.fillStyle = '#f4f5f6';
    ctx.fillRect(0, 0, W, W);

    const drawCell = (x: number, y: number, color: string, inset = 2.4, radius = 4) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(px(x) + inset, py(y) + inset, step - inset * 2, step - inset * 2, radius);
      ctx.fill();
    };

    // 底层网格
    if (mode === 'extract') {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (sourceGrid[y * size + x] === 1) {
          const region = (y >= size / 2 ? 2 : 0) + (x >= size / 2 ? 1 : 0);
          drawCell(x, y, MOTIF_COLORS[region], 2.2, 3);
        } else {
          ctx.fillStyle = '#e7e9eb';
          ctx.beginPath();
          ctx.roundRect(px(x) + 1.8, py(y) + 1.8, step - 3.6, step - 3.6, 2);
          ctx.fill();
        }
      }
    } else if (liveGrid) {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (liveGrid[y * size + x] === 1) {
          const region = (y >= size / 2 ? 2 : 0) + (x >= size / 2 ? 1 : 0);
          drawCell(x, y, MOTIF_COLORS[region], 2.4, 4);
        }
      }
      ctx.strokeStyle = '#dfe4e9';
      ctx.lineWidth = 1;
      for (let i = 0; i <= size; i++) {
        ctx.beginPath(); ctx.moveTo(i * step, 0); ctx.lineTo(i * step, W); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * step); ctx.lineTo(W, i * step); ctx.stroke();
      }
    } else {
      // 四象限淡色底 + 网格线
      ctx.fillStyle = 'rgba(54,126,137,0.05)'; ctx.fillRect(0, 0, W / 2, W / 2);
      ctx.fillStyle = 'rgba(215,123,96,0.05)'; ctx.fillRect(W / 2, 0, W / 2, W / 2);
      ctx.fillStyle = 'rgba(116,114,163,0.05)'; ctx.fillRect(0, W / 2, W / 2, W / 2);
      ctx.fillStyle = 'rgba(175,141,78,0.06)'; ctx.fillRect(W / 2, W / 2, W / 2, W / 2);
      ctx.strokeStyle = '#e2e7ec';
      ctx.lineWidth = 1;
      for (let i = 0; i <= size; i++) {
        ctx.beginPath(); ctx.moveTo(i * step + 0.5, 0); ctx.lineTo(i * step + 0.5, W); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * step + 0.5); ctx.lineTo(W, i * step + 0.5); ctx.stroke();
      }
    }

    // 象限分界
    ctx.strokeStyle = '#bcc4ce';
    ctx.setLineDash([4, 6]);
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, W); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, W / 2); ctx.lineTo(W, W / 2); ctx.stroke();
    ctx.setLineDash([]);

    // 期望碰撞区域
    meetings.forEach((m, i) => {
      const color = MEETING_COLORS[i % MEETING_COLORS.length];
      const z = m.zone;
      const x = px(z.x0);
      const y = py(z.y0);
      const w = (z.x1 - z.x0 + 1) * step;
      const h = (z.y1 - z.y0 + 1) * step;
      ctx.fillStyle = `${color}1f`;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      ctx.setLineDash([]);
      const label = `${i + 1} · ${m.name}  拍点 g${m.targetGen}±${m.tolerance}`;
      ctx.font = '600 12px "Source Sans 3", sans-serif';
      const tw = ctx.measureText(label).width;
      const ly = Math.max(14, y - 6);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, ly - 13, tw + 14, 19, 4);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 7, ly + 1);
    });

    if (candidate && mode !== 'extract') {
      // 设计视图：绘制按实测周期推演的轨迹与出发相位母题；
      // 试听时 liveGrid 是真实联合演化，静态轨迹/出发块让位给实时细胞。
      if (!liveGrid) {
        for (const a of candidate.assignments) {
          const verif = verifications[a.motifId];
          const color = motifColor(motifs, a.motifId);
          if (verif?.selfMoving) {
            const points: { X: number; Y: number; cx: number; cy: number }[] = [];
            for (let g = a.launchGen; g <= Math.min(horizon, a.launchGen + 28); g++) {
              const c = assignmentCentroidAt(a, verif, g);
              if (!c) continue;
              const cx = ((c[0] % size) + size) % size;
              const cy = ((c[1] % size) + size) % size;
              points.push({ X: px(cx) + step / 2, Y: py(cy) + step / 2, cx, cy });
            }
            ctx.strokeStyle = `${color}aa`;
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 5]);
            ctx.beginPath();
            for (let i = 0; i < points.length; i++) {
              const p = points[i];
              const prev = points[i - 1];
              const wrapJump = prev && (Math.abs(p.cx - prev.cx) > size / 2 || Math.abs(p.cy - prev.cy) > size / 2);
              if (!prev || wrapJump) ctx.moveTo(p.X, p.Y); else ctx.lineTo(p.X, p.Y);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            // 出发相位细胞
            const rel = trajectoryCellsAt(verif.alignment.oriented, a.phase, 0);
            for (const [lx, ly] of rel) {
              const wx = wrapCoord(lx + a.px, size, 'wrap');
              const wy = wrapCoord(ly + a.py, size, 'wrap');
              if (wx === null || wy === null) continue;
              drawCell(wx, wy, color, 1.6, 3);
            }
            ctx.font = '600 10px "IBM Plex Mono", monospace';
            ctx.fillStyle = color;
            ctx.fillText(`d${a.launchGen}·p${a.phase}`, px(a.px) + 2, py(a.py) - 4);
          }
        }
      }
      // 真实交会标记
      candidate.encounters.forEach((enc, i) => {
        const color = MEETING_COLORS[meetings.findIndex(m => m.id === enc.meetingId) % MEETING_COLORS.length] ?? MEETING_COLORS[i];
        const zp = enc.contact.cells.find(c => c.x >= enc.zone.x0 && c.x <= enc.zone.x1 && c.y >= enc.zone.y0 && c.y <= enc.zone.y1)
          ?? { x: enc.contact.x, y: enc.contact.y };
        const X = px(zp.x) + step / 2;
        const Y = py(zp.y) + step / 2;
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(X, Y, step * 0.62, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(X, Y, 3.4, 0, Math.PI * 2); ctx.fill();
        ctx.font = '700 11px "IBM Plex Mono", monospace';
        ctx.fillStyle = color;
        ctx.fillText(`会${i + 1}@g${enc.gen}`, X + 8, Y - 8);
      });
      // 第一次意外交互高亮
      if (highlightContact) {
        const cells = highlightContact.cells;
        const xs = cells.map(c => c.x);
        const ys = cells.map(c => c.y);
        const x0 = Math.min(...xs); const y0 = Math.min(...ys);
        const x1 = Math.max(...xs); const y1 = Math.max(...ys);
        ctx.fillStyle = 'rgba(208,90,69,0.16)';
        ctx.strokeStyle = CORAL;
        ctx.lineWidth = 3;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.roundRect(px(x0) - 3, py(y0) - 3, (x1 - x0 + 1) * step + 6, (y1 - y0 + 1) * step + 6, 6);
        ctx.fill(); ctx.stroke();
        ctx.setLineDash([]);
        const label = `首次意外 @g${highlightContact.gen}`;
        ctx.font = '700 12px "Source Sans 3", sans-serif';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = CORAL;
        ctx.beginPath();
        ctx.roundRect(px(x0) - 3, Math.max(2, py(y0) - 24), tw + 14, 20, 4);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(label, px(x0) + 4, Math.max(16, py(y0) - 10));
      }
    }

    // 拖拽框选
    if (drag) {
      const x = px(Math.min(drag.x0, drag.x1));
      const y = py(Math.min(drag.y0, drag.y1));
      const w = (Math.abs(drag.x1 - drag.x0) + 1) * step;
      const h = (Math.abs(drag.y1 - drag.y0) + 1) * step;
      const extract = mode === 'extract';
      ctx.fillStyle = extract ? 'rgba(54,126,137,0.16)' : 'rgba(116,114,163,0.16)';
      ctx.strokeStyle = extract ? '#2f7d88' : '#7472a3';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      ctx.setLineDash([]);
    }
  }, [props, drag]);

  function locate(event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const canvas = canvasRef.current!;
    const box = canvas.getBoundingClientRect();
    const x = Math.min(size - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * size)));
    const y = Math.min(size - 1, Math.max(0, Math.floor((event.clientY - box.top) / box.height * size)));
    return { x, y };
  }

  return <canvas
    ref={canvasRef}
    width={624}
    height={624}
    className={`arranger-canvas mode-${mode}`}
    role="img"
    aria-label={mode === 'extract' ? '在当前网格上拖框截取母题' : mode.startsWith('zone') ? '拖框指定期望碰撞区域' : '滑翔体碰撞编排画布'}
    onPointerDown={event => {
      if (mode === 'view' || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const p = locate(event);
      dragStart.current = p;
      setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    }}
    onPointerMove={event => {
      if (!dragStart.current) return;
      const p = locate(event);
      const s = dragStart.current;
      setDrag({ x0: s.x, y0: s.y, x1: p.x, y1: p.y });
    }}
    onPointerUp={event => {
      const start = dragStart.current;
      const current = drag;
      dragStart.current = null;
      setDrag(null);
      if (!start || !current) return;
      const rect = { x0: Math.min(start.x, current.x1), y0: Math.min(start.y, current.y1), x1: Math.max(start.x, current.x1), y1: Math.max(start.y, current.y1) };
      if (mode === 'extract') {
        props.onExtractRect(rect);
      } else if (mode === 'zone-1' || mode === 'zone-2') {
        const meetingId = meetings[mode === 'zone-1' ? 0 : 1]?.id;
        if (meetingId) props.onZoneRect(meetingId, { x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1 });
      }
      void event;
    }}
    onPointerCancel={() => { dragStart.current = null; setDrag(null); }}
  />;
}
