import { useState } from 'react';
import type { Voice, Rhythm } from '../../../shared/types';
import type { Candidate, ConfirmedPlan } from '../model/types';
import { reverifyPlan } from '../lib/plan';
import { instrumentNames } from '../../mapping/model/voices';

interface Props {
  plans: ConfirmedPlan[];
  voices: Voice[];
  rhythm: Rhythm;
  onApply: (plan: ConfirmedPlan) => void;
  onDelete: (id: string) => void;
}

export function PlanArchive({ plans, voices, rhythm, onApply, onDelete }: Props) {
  const [report, setReport] = useState<{ id: string; candidate: Candidate } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  async function verify(plan: ConfirmedPlan) {
    setBusyId(plan.id);
    // 让出一帧以显示忙碌态；复算本身是确定性的真实演化。
    await new Promise(r => setTimeout(r, 30));
    const candidate = reverifyPlan(plan, voices, rhythm);
    setReport({ id: plan.id, candidate });
    setBusyId(null);
  }
  const reportPlan = plans.find(p => p.id === report?.id) ?? null;
  return <section className="arranger-panel plan-archive" aria-label="已确认编排档案">
    <div className="section-heading"><div><h2>编排档案 · 重开核对</h2><p className="hint">确认的方案保存在本机；重新打开后可逐代复算每次真实交会与乐器事件</p></div></div>
    {plans.length === 0
      ? <p className="empty-takes">还没有确认方案。搜索并确认一个候选后，它会连同原母题与全部约束保存在这里。</p>
      : <div className="plan-list">
        {plans.map(plan => <div key={plan.id} className="plan-row">
          <div className="plan-main">
            <strong>{plan.name}</strong>
            <small>{new Date(plan.createdAt).toLocaleString('zh-CN', { hour12: false })} · {plan.motifs.length} 母题 · {plan.meetings.length} 次会合 · {plan.bpm} BPM</small>
            <small className="plan-ledger-summary">
              存档台账：{plan.ledger.map(e => `${e.meetingName}@g${e.gen}`).join('；') || '无'}
              {plan.firstUnexpected ? `；首次意外@g${plan.firstUnexpected.gen}` : '；无意外交互'}
            </small>
          </div>
          <div className="plan-actions">
            <button onClick={() => void verify(plan)} disabled={busyId === plan.id} data-testid="arranger-reverify">{busyId === plan.id ? '核对中…' : '核对交会'}</button>
            <button className="primary-small" onClick={() => onApply(plan)}>应用到工作台</button>
            <button className="icon-button" aria-label={`删除方案 ${plan.name}`} onClick={() => { onDelete(plan.id); if (report?.id === plan.id) setReport(null); }}>×</button>
          </div>
        </div>)}
      </div>}
    {report && reportPlan && <div className="reverify-report" data-testid="arranger-reverify-report">
      <h3>复算结果 · {reportPlan.name}</h3>
      {report.candidate.encounters.map(e => <div key={e.meetingId} className="reverify-enc">
        <strong>{e.meetingName}：第 {e.gen} 代真实接触</strong>
        <span className="mono">区域 ({e.zone.x0},{e.zone.y0})–({e.zone.x1},{e.zone.y1}) · 接触点 ({e.contact.x},{e.contact.y}) · 拍点偏差 {e.beatDeviation > 0 ? '+' : ''}{e.beatDeviation} 代</span>
        {e.changedNotes.length > 0 && <ul>{e.changedNotes.map((n, i) => <li key={i}>{n.noteName} · {instrumentNames[n.instrument]} · {['西北', '东北', '西南', '东南'][n.region]} · {n.kind === 'birth' ? '出生' : '消亡'}{n.gateOpen ? ' · 该步发声' : ' · 节奏门关闭'}</li>)}</ul>}
      </div>)}
      <div className={report.candidate.firstUnexpected ? 'reverify-unexpected' : 'reverify-clean'}>
        {report.candidate.firstUnexpected
          ? <>首次意外交互：第 {report.candidate.firstUnexpected.gen} 代 — {report.candidate.firstUnexpected.reason}</>
          : '复算确认：两次约定会合均真实发生，且未发现任何意外交互，受保护母题清洁。'}
      </div>
    </div>}
  </section>;
}
