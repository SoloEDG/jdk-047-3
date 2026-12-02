import type { Candidate } from '../model/types';
import { instrumentNames } from '../../mapping/model/voices';

interface ListProps {
  candidates: Candidate[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onConfirm: () => void;
  canConfirm: boolean;
  confirming: boolean;
}

function assignmentSummary(c: Candidate): string {
  return c.assignments.map(a => `${a.motifId.replace(/^motif-/, '')}[${a.px},${a.py}]·d${a.launchGen}·p${a.phase}`).join('  ');
}

export function CandidateList({ candidates, selectedId, onSelect, onConfirm, canConfirm, confirming }: ListProps) {
  if (candidates.length === 0) {
    return <section className="arranger-panel candidate-panel" aria-label="候选方案">
      <div className="section-heading"><h2>完整候选</h2></div>
      <p className="empty-takes">暂无已验证候选。搜索完成后，这里会按「拍点偏差 → 额外杂音」排序列出完整方案。</p>
    </section>;
  }
  return <section className="arranger-panel candidate-panel" aria-label="候选方案列表">
    <div className="section-heading">
      <div><h2>完整候选（{candidates.length}）</h2><p className="hint">排序：拍点偏差总和越小越优，其次意外接触片段与被改变事件越少</p></div>
      <button className="primary-button" data-testid="arranger-confirm" disabled={!canConfirm || confirming} onClick={onConfirm}>
        {confirming ? '正在写入…' : '✓ 确认候选 · 进入节奏与录制'}
      </button>
    </div>
    <div className="candidate-list">
      {candidates.map((c, i) => {
        const selected = c.id === selectedId;
        return <button key={c.id} className={`candidate-row ${selected ? 'selected' : ''}`} aria-pressed={selected}
          data-testid={`arranger-candidate-${i}`} onClick={() => onSelect(c.id)}>
          <div className="cand-rank">{i + 1}</div>
          <div className="cand-body">
            <div className="cand-metrics">
              <span className={c.beatDeviationTotal === 0 ? 'metric perfect' : 'metric'}>拍点偏差 <strong>{c.beatDeviationTotal}</strong> 代{ c.beatDeviationMax > 0 ? `（最大 ${c.beatDeviationMax}）` : ' · 正中拍点'}</span>
              <span className={c.noiseEpisodes === 0 ? 'metric perfect' : 'metric noisy'}>额外杂音 <strong>{c.noiseEpisodes}</strong> 片段 / <strong>{c.noiseEvents}</strong> 事件</span>
              {c.firstUnexpected && <span className="metric warn">首次意外 g{c.firstUnexpected.gen}</span>}
              {!c.firstUnexpected && <span className="metric perfect">保护清洁</span>}
            </div>
            <div className="cand-encounters">
              {c.encounters.map(e => <span key={e.meetingId} className="enc-chip">
                {e.meetingName}：第 {e.gen} 代 @({e.contact.x},{e.contact.y}){e.beatDeviation !== 0 ? ` Δ${e.beatDeviation}` : ' · 准拍'}
              </span>)}
            </div>
            <div className="cand-assign mono">{assignmentSummary(c)}</div>
          </div>
        </button>;
      })}
    </div>
    <p className="hint confirm-note">确认后将把选中候选的合成方案写入主工作台：按出发代注入原母题，沿用当前节奏与声部，并可直接开始录制；母题与全部约束保存在本机，重开编曲台可逐次复核真实交会。</p>
  </section>;
}

export function UnexpectedMarker({ candidate, auditionGen, playing }: {
  candidate: Candidate | null;
  auditionGen: number | null;
  playing: boolean;
}) {
  const u = candidate?.firstUnexpected ?? null;
  if (!u) {
    return <div className="marker marker-clean" data-testid="arranger-marker-clean">
      <span className="marker-icon">🛡</span>
      <div><strong>未发现第一次意外交互</strong>
        <p>该候选的全部细胞级接触都属于两次约定会合；受保护的第三个母题在整个时间线内没有被尾部残留或提前触碰。试听将完整运行合成初态并播放对应乐器事件。</p></div>
    </div>;
  }
  const reached = auditionGen === null || auditionGen >= u.gen || !playing;
  return <div className={`marker marker-unexpected ${reached ? 'reached' : 'pending'}`} data-testid="arranger-marker-unexpected">
    <span className="marker-icon">⚠</span>
    <div className="marker-content">
      <strong>第一次意外交互 · 第 {u.gen} 代（{u.kind === 'overlap' ? '细胞重叠' : '八邻接尾部触碰'}）</strong>
      <p>{u.reason}</p>
      <p className="marker-loc mono">接触代表格 ({u.x}, {u.y}) · 配对 {u.pair[0]} × {u.pair[1]} · 片段 #{u.episode}{playing && auditionGen !== null && auditionGen < u.gen ? ' · 试听尚未到达该代…' : ''}</p>
      <div className="changed-events">
        <span className="changed-title">它改变的乐器事件：</span>
        {u.changedNotes.length === 0
          ? <span className="hint">该接触局部的变化事件未映射为可听音符（可能被声部静音或当前节奏门关闭）；网格仍会真实演化。</span>
          : <ul>{u.changedNotes.map((n, i) => <li key={`${n.index}-${n.kind}-${i}`}>
              <b>{n.noteName}</b> · {instrumentNames[n.instrument]} · {['西北', '东北', '西南', '东南'][n.region]}象限 · {n.kind === 'birth' ? '出生' : '消亡'}
              <em className={n.gateOpen ? 'gate-open' : 'gate-closed'}>{n.gateOpen ? '节奏门开·试听发声' : '节奏门关·静音'}</em>
            </li>)}</ul>}
      </div>
    </div>
  </div>;
}
