import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BandDocument, Grid } from '../../../shared/types';
import type { ArrangerDraft, SearchResult, Candidate, MotifRange, Zone, ConfirmedPlan } from '../model/types';
import { runSearch } from '../lib/search';
import { verifyMotif } from '../lib/verifyMotif';
import { runPlan, classifyPlanDetailed, assignmentToLaunch } from '../lib/simulate';
import { extractMotifFromGrid, uid } from '../lib/extraction';
import { loadDraft, saveDraft, loadPlans, upsertPlan, removePlan } from '../lib/store';
import { createDefaultDraft, createEmptyDraft } from '../model/defaultScenario';
import { buildConfirmedPlan } from '../lib/plan';
import { createAudioEngine } from '../../mapping/lib/audioEngine';
import { mapEvents } from '../../mapping/lib/mapEvents';
import { gateNotes, stepDuration } from '../../rhythm/lib/clock';
import { ArrangerCanvas, type CanvasMode } from './ArrangerCanvas';
import { MotifPanel } from './MotifPanel';
import { MeetingPanel } from './MeetingPanel';
import { SearchPanel } from './SearchPanel';
import { CandidateList, UnexpectedMarker } from './CandidatePanel';
import { PlanArchive } from './PlanArchive';
import './arranger.css';

interface Props {
  document: BandDocument;
  sourceGrid: Grid;
  onApplyPlan: (plan: ConfirmedPlan) => void;
}

export function ArrangerView({ document, sourceGrid, onApplyPlan }: Props) {
  const [draft, setDraft] = useState<ArrangerDraft>(() => loadDraft() ?? createDefaultDraft());
  const [result, setResult] = useState<SearchResult | null>(draft.lastResult ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(draft.selectedCandidateId ?? null);
  const [searching, setSearching] = useState(false);
  const [progress, setProgress] = useState<{ pairChecks: number; evaluated: number; phase: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<CanvasMode>('view');
  const [extractFeedback, setExtractFeedback] = useState<string | null>(null);
  const [plans, setPlans] = useState<ConfirmedPlan[]>(() => loadPlans());
  const [confirming, setConfirming] = useState(false);

  const audioRef = useRef<ReturnType<typeof createAudioEngine> | null>(null);
  audioRef.current ??= createAudioEngine();
  const [soundOn, setSoundOn] = useState(true);
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;
  const [auditionPlaying, setAuditionPlaying] = useState(false);
  const [auditionGen, setAuditionGen] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tokenRef = useRef(0);

  const verifications = useMemo(
    () => Object.fromEntries(draft.motifs.map(m => [m.id, verifyMotif(m.id, m.cells, m.requestedDir, document.rule)])),
    [draft.motifs, document.rule],
  );

  useEffect(() => { saveDraft(draft); }, [draft]);
  useEffect(() => () => {
    tokenRef.current++;
    if (timerRef.current) clearTimeout(timerRef.current);
    audioRef.current?.dispose();
  }, []);

  const executeSearch = useCallback(async (draftToUse: ArrangerDraft) => {
    const verifs = Object.fromEntries(draftToUse.motifs.map(m => [m.id, verifyMotif(m.id, m.cells, m.requestedDir, document.rule)]));
    setSearching(true);
    setProgress(null);
    try {
      const res = await runSearch({
        size: document.size, motifs: draftToUse.motifs, verifications: verifs,
        meetings: draftToUse.meetings, ranges: draftToUse.ranges, rule: document.rule,
        onProgress: setProgress,
      });
      setResult(res);
      setSelectedId(res.candidates[0]?.id ?? null);
      setDraft(d => ({ ...d, lastResult: res, selectedCandidateId: res.candidates[0]?.id ?? null, updatedAt: new Date().toISOString() }));
      setDirty(false);
    } finally {
      setSearching(false);
      setProgress(null);
    }
  }, [document.rule, document.size]);

  // 首次打开展台时，用当前规则自动跑一次默认/已存剧本的搜索。
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void executeSearch(draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected: Candidate | null = useMemo(() => {
    if (!result) return null;
    return result.candidates.find(c => c.id === selectedId) ?? result.candidates[0] ?? null;
  }, [result, selectedId]);

  const detailed = useMemo(() => {
    if (!selected) return null;
    const launches = selected.assignments.map(a => assignmentToLaunch(a, verifications[a.motifId]));
    const order = selected.assignments.map(a => a.motifId);
    const run = runPlan(document.size, document.rule, draft.ranges.horizon, order, launches);
    const protectedIds = new Set(draft.motifs.filter(m => m.protected).map(m => m.id));
    const candidate = classifyPlanDetailed(
      draft.meetings, protectedIds, selected.assignments, run, document.rule, document.size,
      verifications, document.voices, document.rhythm,
    );
    return { run, candidate };
  }, [selected, verifications, document.rule, document.size, document.voices, document.rhythm, draft.meetings, draft.ranges.horizon, draft.motifs]);

  const auditionLength = useMemo(() => {
    if (!detailed) return 0;
    const gens = detailed.candidate.encounters.map(e => e.gen + 10);
    if (detailed.candidate.firstUnexpected) gens.push(detailed.candidate.firstUnexpected.gen + 8);
    gens.push(8);
    return Math.min(detailed.run.frames.length, Math.max(...gens));
  }, [detailed]);

  useEffect(() => {
    stopAudition();
    setAuditionGen(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  function stopAudition() {
    tokenRef.current++;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setAuditionPlaying(false);
  }

  async function startAudition() {
    if (!detailed) return;
    stopAudition();
    const token = ++tokenRef.current;
    if (soundOnRef.current) {
      try { await audioRef.current?.unlock(); } catch { /* 无声也可试听网格 */ }
    }
    setAuditionPlaying(true);
    setAuditionGen(0);
    const { run } = detailed;
    const length = auditionLength;
    const delay = stepDuration(document.rhythm);
    let g = 0;
    const loop = () => {
      if (token !== tokenRef.current) return;
      const frame = run.frames[g];
      if (frame) {
        setAuditionGen(g);
        const notes = gateNotes(mapEvents(frame.events, document.voices, document.size), document.rhythm, g);
        if (soundOnRef.current) audioRef.current?.play(notes);
      }
      g++;
      if (g >= length) { setAuditionPlaying(false); return; }
      timerRef.current = setTimeout(loop, delay);
    };
    loop();
  }

  function editDraft(fn: (d: ArrangerDraft) => ArrangerDraft) {
    setDraft(d => ({ ...fn(d), updatedAt: new Date().toISOString() }));
    setDirty(true);
  }
  function updateMotif(id: string, patch: Partial<ArrangerDraft['motifs'][number]>) {
    editDraft(d => ({ ...d, motifs: d.motifs.map(m => m.id === id ? { ...m, ...patch } : m) }));
  }
  function updateRange(id: string, patch: Partial<MotifRange>) {
    editDraft(d => ({
      ...d,
      ranges: { ...d.ranges, perMotif: { ...d.ranges.perMotif, [id]: { ...(d.ranges.perMotif[id] ?? { px: [0, 20], py: [0, 20], launch: [0, 16] }), ...patch } } },
    }));
  }
  function removeMotif(id: string) {
    editDraft(d => ({
      ...d,
      motifs: d.motifs.filter(m => m.id !== id),
      ranges: { ...d.ranges, perMotif: Object.fromEntries(Object.entries(d.ranges.perMotif).filter(([key]) => key !== id)) },
    }));
  }
  function updateMeeting(id: string, patch: Partial<ArrangerDraft['meetings'][number]>) {
    editDraft(d => ({ ...d, meetings: d.meetings.map(m => m.id === id ? { ...m, ...patch } : m) }));
  }
  function patchRanges(patch: Partial<ArrangerDraft['ranges']>) {
    editDraft(d => ({ ...d, ranges: { ...d.ranges, ...patch } }));
  }

  function handleExtractRect(rect: { x0: number; y0: number; x1: number; y1: number }) {
    const extracted = extractMotifFromGrid(sourceGrid, document.size, rect);
    setMode('view');
    if (extracted.count === 0) {
      setExtractFeedback('框选区域内没有存活细胞，请重新框选包含滑翔体的矩形。');
      return;
    }
    const id = uid('motif');
    const motif = {
      id,
      name: `截取母题 ${draft.motifs.length + 1}`,
      cells: extracted.cells,
      source: { kind: 'grid-rect' as const, rect, label: `从当前网格框选 (${rect.x0},${rect.y0})–(${rect.x1},${rect.y1})，${extracted.count} 个活细胞` },
      requestedDir: 'SE' as const,
      allowedPhases: [] as number[],
      locked: false,
      protected: false,
      createdAt: new Date().toISOString(),
    };
    editDraft(d => ({
      ...d,
      motifs: [...d.motifs, motif],
      ranges: { ...d.ranges, perMotif: { ...d.ranges.perMotif, [id]: { px: [Math.max(0, rect.x0 - 3), Math.min(23, rect.x1 + 3)], py: [Math.max(0, rect.y0 - 3), Math.min(23, rect.y1 + 3)], launch: [0, 12] } } },
    }));
    setExtractFeedback(`已截取 ${extracted.count} 个活细胞并归一化包围盒；下方卡片给出当前规则下的实测周期/位移，请指定入射方向与允许相位，并把它编入会合。`);
  }

  function handleZoneRect(meetingId: string, zone: Zone) {
    updateMeeting(meetingId, { zone });
    setMode('view');
  }

  function loadExample() {
    stopAudition();
    const d = createDefaultDraft();
    setDraft(d); setResult(null); setSelectedId(null); setDirty(false); setMode('view'); setExtractFeedback(null);
    void executeSearch(d);
  }
  function loadEmpty() {
    stopAudition();
    const d = createEmptyDraft();
    setDraft(d); setResult(null); setSelectedId(null); setDirty(false); setMode('view');
  }

  async function confirmCandidate() {
    if (!selected || !detailed || dirty || confirming) return;
    setConfirming(true);
    try {
      const plan = buildConfirmedPlan(
        draft, selected, verifications, document, document.voices, document.rhythm,
        `碰撞编曲 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
      );
      setPlans(upsertPlan(plan));
      stopAudition();
      onApplyPlan(plan);
    } finally {
      setConfirming(false);
    }
  }

  function applyArchived(plan: ConfirmedPlan) {
    stopAudition();
    onApplyPlan(plan);
  }
  function deleteArchived(id: string) { setPlans(removePlan(id)); }

  const meetingRefs: Record<string, number> = {};
  for (const m of draft.meetings) {
    if (m.aId) meetingRefs[m.aId] = (meetingRefs[m.aId] ?? 0) + 1;
    if (m.bId) meetingRefs[m.bId] = (meetingRefs[m.bId] ?? 0) + 1;
  }
  const liveGrid = detailed && auditionGen !== null ? detailed.run.frames[auditionGen]?.grid ?? null : null;
  const highlight = detailed?.candidate.firstUnexpected?.contact ?? null;
  const auditionPct = auditionLength > 0 && auditionGen !== null ? Math.min(100, ((auditionGen + 1) / auditionLength) * 100) : 0;

  return <div className="arranger-console" data-testid="arranger-console">
    <div className="arranger-toolbar">
      <div className="arranger-intro"><span className="eyebrow">GLIDER COLLISION CONSOLE</span><h2>滑翔体碰撞编曲台</h2><p>截取母题 → 实测位移与周期 → 联合安排位置与出发代 → 两次真实会合 + 保护第三母题 → 试听核对 → 进入节奏录制</p></div>
      <div className="arranger-scenario-buttons">
        <button onClick={loadExample}>载入示例剧本「双会护三」</button>
        <button onClick={loadEmpty}>空白剧本</button>
      </div>
    </div>

    <div className="arranger-layout">
      <div className="arranger-stage-col">
        <div className="canvas-frame arranger-canvas-frame">
          <div className="mode-bar" role="group" aria-label="画布交互模式">
            <button className={mode === 'view' ? 'active' : ''} onClick={() => setMode('view')}>查看编排</button>
            <button className={mode === 'extract' ? 'active' : ''} onClick={() => setMode('extract')}>⌖ 框选截取母题</button>
            <button className={mode === 'zone-1' ? 'active' : ''} onClick={() => setMode('zone-1')}>框选会合一区域</button>
            <button className={mode === 'zone-2' ? 'active' : ''} onClick={() => setMode('zone-2')}>框选会合二区域</button>
          </div>
          <ArrangerCanvas
            size={document.size} mode={mode} sourceGrid={sourceGrid} liveGrid={liveGrid}
            motifs={draft.motifs} meetings={draft.meetings} verifications={verifications}
            candidate={selected} horizon={draft.ranges.horizon}
            liveGen={auditionGen} highlightContact={highlight}
            onExtractRect={handleExtractRect} onZoneRect={handleZoneRect}
          />
          <p className="canvas-mode-hint hint">
            {mode === 'extract' ? '在网格上按住拖框，框住一个能自行移动的图案（如滑翔机）后松开即可截取。'
              : mode === 'zone-1' || mode === 'zone-2' ? `在画布上拖出第${mode === 'zone-1' ? '一' : '二'}次会合的期望碰撞区域。`
              : '虚线为各母题按实测周期推演的轨迹，彩色方块为出发相位，双环为真实交会点；接触判定包含细胞重叠与八邻接尾部。'}
          </p>
        </div>

        <div className="audition-bar">
          <button className="primary-button audition-play" data-testid="arranger-audition" disabled={!detailed || searching}
            onClick={() => { void (auditionPlaying ? stopAudition() : startAudition()); }}>
            {auditionPlaying ? '■ 停止试听' : '▶ 试听合成初态'}
          </button>
          <button className="sound-toggle" aria-pressed={soundOn} onClick={() => setSoundOn(v => !v)}>{soundOn ? '♫ 声音开' : '♫ 静音'}</button>
          <div className="audition-progress" aria-label="试听进度">
            <span className="mono">{auditionGen === null ? '待试听' : `GEN ${String(auditionGen).padStart(3, '0')}/${auditionLength}`}</span>
            <div className="audition-track"><i style={{ width: `${auditionPct}%` }} /></div>
          </div>
        </div>
        <UnexpectedMarker candidate={detailed?.candidate ?? null} auditionGen={auditionGen} playing={auditionPlaying} />

        <CandidateList
          candidates={result?.candidates ?? []} selectedId={selected?.id ?? null}
          onSelect={setSelectedId} onConfirm={() => void confirmCandidate()}
          canConfirm={!!selected && !dirty && !searching} confirming={confirming}
        />
      </div>

      <aside className="arranger-side">
        <MotifPanel
          motifs={draft.motifs} verifications={verifications} ranges={draft.ranges} meetingRefs={meetingRefs}
          extractFeedback={extractFeedback} onEnterExtract={() => setMode('extract')}
          onUpdateMotif={updateMotif} onUpdateRange={updateRange} onRemoveMotif={removeMotif}
        />
        <MeetingPanel
          meetings={draft.meetings} motifs={draft.motifs} bpm={document.rhythm.bpm} zoneMode={mode}
          onUpdateMeeting={updateMeeting} onPickZone={i => setMode(i === 0 ? 'zone-1' : 'zone-2')}
        />
        <SearchPanel
          result={result} searching={searching} progress={progress} ranges={draft.ranges} dirty={dirty}
          onSearch={() => void executeSearch(draft)} onPatchRanges={patchRanges}
        />
        <PlanArchive plans={plans} voices={document.voices} rhythm={document.rhythm}
          onApply={applyArchived} onDelete={deleteArchived} />
      </aside>
    </div>
  </div>;
}
