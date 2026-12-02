import type { MeetingSpec, Motif, Zone } from '../model/types';
import type { CanvasMode } from './ArrangerCanvas';

interface Props {
  meetings: MeetingSpec[];
  motifs: Motif[];
  bpm: number;
  zoneMode: CanvasMode;
  onUpdateMeeting: (id: string, patch: Partial<MeetingSpec>) => void;
  onPickZone: (index: 0 | 1) => void;
}

function ZoneInputs({ zone, onChange }: { zone: Zone; onChange: (z: Zone) => void }) {
  const fields: [keyof Zone, string][] = [['x0', 'X起'], ['y0', 'Y起'], ['x1', 'X止'], ['y1', 'Y止']];
  return <div className="zone-inputs">
    {fields.map(([key, label]) => <label key={key}><span>{label}</span>
      <input type="number" aria-label={`区域${label}`} min={0} max={23} value={zone[key]}
        onChange={e => onChange({ ...zone, [key]: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })} />
    </label>)}
  </div>;
}

export function MeetingPanel({ meetings, motifs, bpm, zoneMode, onUpdateMeeting, onPickZone }: Props) {
  const stepMs = 60000 / bpm / 2;
  return <section className="arranger-panel meeting-panel" aria-label="约定会合">
    <div className="section-heading"><div><h2>两次约定会合</h2><p className="hint">合法碰撞以真实细胞接触为准：含尾部邻接与重叠，不只看中心轨迹</p></div></div>
    <div className="meeting-list">
      {meetings.map((m, i) => {
        const picking = zoneMode === (i === 0 ? 'zone-1' : 'zone-2');
        return <div key={m.id} className={`meeting-card meeting-${i + 1} ${picking ? 'picking' : ''}`}>
          <div className="meeting-head">
            <span className="meeting-index">{i + 1}</span>
            <input className="meeting-name" aria-label={`会合${i + 1}名称`} value={m.name} onChange={e => onUpdateMeeting(m.id, { name: e.target.value })} />
            <button className={picking ? 'zone-pick active' : 'zone-pick'} onClick={() => onPickZone(i as 0 | 1)}>
              {picking ? '在画布拖框…' : '⌖ 框选区域'}
            </button>
          </div>
          <div className="meeting-pairs">
            <label>母题 A
              <select aria-label={`${m.name}母题A`} value={m.aId} onChange={e => onUpdateMeeting(m.id, { aId: e.target.value })}>
                <option value="">— 选择母题 —</option>
                {motifs.map(motif => <option key={motif.id} value={motif.id}>{motif.name}</option>)}
              </select>
            </label>
            <span className="pair-cross">×</span>
            <label>母题 B
              <select aria-label={`${m.name}母题B`} value={m.bId} onChange={e => onUpdateMeeting(m.id, { bId: e.target.value })}>
                <option value="">— 选择母题 —</option>
                {motifs.map(motif => <option key={motif.id} value={motif.id}>{motif.name}</option>)}
              </select>
            </label>
          </div>
          <div className="meeting-zone-row">
            <span className="field-label">期望碰撞区域（24×24 格）</span>
            <ZoneInputs zone={m.zone} onChange={zone => onUpdateMeeting(m.id, { zone })} />
          </div>
          <div className="meeting-beat-row">
            <label>目标拍点（代）
              <input type="number" aria-label={`${m.name}目标拍点代`} min={0} max={128} value={m.targetGen}
                onChange={e => onUpdateMeeting(m.id, { targetGen: Math.max(0, Math.min(128, Number(e.target.value) || 0)) })} />
            </label>
            <label>拍点容差（代）
              <input type="number" aria-label={`${m.name}拍点容差`} min={0} max={24} value={m.tolerance}
                onChange={e => onUpdateMeeting(m.id, { tolerance: Math.max(0, Math.min(24, Number(e.target.value) || 0)) })} />
            </label>
            <span className="beat-help mono">g{m.targetGen} ≈ {(m.targetGen * stepMs / 1000).toFixed(2)}s · 第 {(m.targetGen / 2).toFixed(1)} 拍</span>
          </div>
        </div>;
      })}
    </div>
  </section>;
}
