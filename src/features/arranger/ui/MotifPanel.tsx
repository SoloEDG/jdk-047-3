import type { Motif, MotifRange, MotifVerification, SearchRanges, Dir8 } from '../model/types';
import { DIR_ORDER, DIR_LABELS } from '../lib/geometry';
import { MOTIF_COLORS } from './ArrangerCanvas';

interface Props {
  motifs: Motif[];
  verifications: Record<string, MotifVerification>;
  ranges: SearchRanges;
  meetingRefs: Record<string, number>;
  extractFeedback: string | null;
  onEnterExtract: () => void;
  onUpdateMotif: (id: string, patch: Partial<Motif>) => void;
  onUpdateRange: (id: string, patch: Partial<MotifRange>) => void;
  onRemoveMotif: (id: string) => void;
}

function PairInput({ label, value, onPair, max }: {
  label: string; value: [number, number]; max: number;
  onPair: (next: [number, number]) => void;
}) {
  const set = (index: 0 | 1, raw: string) => {
    const n = Math.max(0, Math.min(max, Number(raw) || 0));
    const next: [number, number] = [...value];
    next[index] = n;
    if (next[0] > next[1]) { if (index === 0) next[1] = next[0]; else next[0] = next[1]; }
    onPair(next);
  };
  return <label className="range-pair"><span>{label}</span>
    <input type="number" aria-label={`${label}下限`} min={0} max={max} value={value[0]} onChange={e => set(0, e.target.value)} />
    <i>–</i>
    <input type="number" aria-label={`${label}上限`} min={0} max={max} value={value[1]} onChange={e => set(1, e.target.value)} />
  </label>;
}

function MotifCard({ motif, index, verif, range, referenced, onUpdate, onRange, onRemove }: {
  motif: Motif; index: number; verif?: MotifVerification; range?: MotifRange; referenced: number;
  onUpdate: Props['onUpdateMotif']; onRange: Props['onUpdateRange']; onRemove: Props['onRemoveMotif'];
}) {
  const color = MOTIF_COLORS[index % MOTIF_COLORS.length];
  const period = verif?.native.period ?? 0;
  const activePhases = motif.allowedPhases.length === 0 && period > 0
    ? Array.from({ length: period }, (_, i) => i)
    : motif.allowedPhases;
  const canRemove = !motif.locked && referenced === 0;
  return <div className="motif-card" style={{ ['--motif-color' as string]: color }}>
    <div className="motif-head">
      <i className="motif-swatch" style={{ background: color }} />
      <input className="motif-name-input" aria-label="母题名称" value={motif.name} onChange={e => onUpdate(motif.id, { name: e.target.value })} />
      {motif.locked && <span className="lock-badge" title="锁定母题不得替换或移除">🔒 锁定</span>}
      {motif.protected && <span className="protect-badge" title="除约定会合外不得发生细胞级接触">🛡 保护</span>}
      <button className="icon-button" aria-label={`移除母题 ${motif.name}`} disabled={!canRemove}
        title={motif.locked ? '锁定母题不可移除' : referenced > 0 ? '仍被会合引用，请先改派会合' : '移除母题'}
        onClick={() => onRemove(motif.id)}>×</button>
    </div>
    <div className={`verify-line ${verif?.selfMoving ? 'ok' : 'bad'}`}>
      {verif?.selfMoving ? <>
        <strong>实测周期 {verif.native.period} 代</strong>
        <span>位移 ({verif.native.displacement[0]}, {verif.native.displacement[1]}/周期)</span>
        <span>原生 {verif.native.dir ? DIR_LABELS[verif.native.dir as Dir8].split(' ')[0] : '—'}</span>
        <span className={verif.alignment.exact ? 'align-exact' : 'align-near'}>
          朝向{verif.alignment.exact ? '精确' : '最近'}→{verif.alignment.oriented.dir ? DIR_LABELS[verif.alignment.oriented.dir as Dir8].split(' ')[0] : '—'}
        </span>
      </> : <strong>⚠ {verif?.message ?? '验证失败'}</strong>}
    </div>
    <p className="verify-message">{verif?.message}</p>
    <div className="motif-controls">
      <label className="dir-select">入射方向
        <select aria-label={`${motif.name}入射方向`} value={motif.requestedDir} onChange={e => onUpdate(motif.id, { requestedDir: e.target.value as Dir8 })}>
          {DIR_ORDER.map(d => <option key={d} value={d}>{DIR_LABELS[d]}</option>)}
        </select>
      </label>
      <fieldset className="phase-field">
        <legend>允许起步相位</legend>
        <div className="phase-buttons">
          {period === 0 ? <span className="hint">无周期</span> : Array.from({ length: period }, (_, p) =>
            <button key={p} type="button" aria-pressed={activePhases.includes(p)} className={activePhases.includes(p) ? 'on' : ''}
              onClick={() => {
                const next = activePhases.includes(p) ? activePhases.filter(x => x !== p) : [...activePhases, p].sort((a, b) => a - b);
                onUpdate(motif.id, { allowedPhases: next });
              }}>{p}</button>)}
        </div>
      </fieldset>
    </div>
    <div className="range-grid">
      <PairInput label="放置 X" value={range?.px ?? [0, 20]} max={23} onPair={px => onRange(motif.id, { px })} />
      <PairInput label="放置 Y" value={range?.py ?? [0, 20]} max={23} onPair={py => onRange(motif.id, { py })} />
      <PairInput label="出发代" value={range?.launch ?? [0, 16]} max={64} onPair={launch => onRange(motif.id, { launch })} />
    </div>
    <div className="motif-toggles">
      <label><input type="checkbox" checked={motif.locked} onChange={e => onUpdate(motif.id, { locked: e.target.checked })} /> 锁定母题（不得替换）</label>
      <label><input type="checkbox" checked={motif.protected} onChange={e => onUpdate(motif.id, { protected: e.target.checked })} /> 保护此母题</label>
    </div>
  </div>;
}

export function MotifPanel(props: Props) {
  return <section className="arranger-panel motif-panel" aria-label="母题库与验证">
    <div className="section-heading">
      <div><h2>母题截取与验证</h2><p className="hint">从当前网格框选活细胞；先在当前规则下实测位移与周期，再参与联合安排</p></div>
      <button className="primary-small" onClick={props.onEnterExtract}>⌖ 框选截取母题</button>
    </div>
    {props.extractFeedback && <p className="extract-feedback" role="status">{props.extractFeedback}</p>}
    {props.motifs.length === 0
      ? <p className="empty-takes">还没有母题。点击「框选截取母题」，在左侧网格上拖出一个能自行移动的图案（如滑翔机）。</p>
      : <div className="motif-list">{props.motifs.map((m, i) =>
        <MotifCard key={m.id} motif={m} index={i} verif={props.verifications[m.id]}
          range={props.ranges.perMotif[m.id]} referenced={props.meetingRefs[m.id] ?? 0}
          onUpdate={props.onUpdateMotif} onRange={props.onUpdateRange} onRemove={props.onRemoveMotif} />)}</div>}
  </section>;
}
