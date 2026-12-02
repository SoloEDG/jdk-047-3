import { useEffect, useRef, useState } from 'react';
import type { Performance, Grid, BandDocument } from '../shared/types';
import { frameDocument } from '../shared/copy';
import { gridHash } from '../shared/grid';
import { RulesPanel } from '../features/rules';
import { GridPanel, evolve, makePattern, paintLine } from '../features/grid';
import type { PatternName } from '../features/grid';
import { MappingPanel, createAudioEngine, mapEvents } from '../features/mapping';
import { RhythmPanel, gateNotes, stepDuration } from '../features/rhythm';
import { RecordingPanel, appendFrame, createTake, exportPerformance, MAX_FRAMES } from '../features/recording';
import { ArrangerView, planInitialGrid, arrangementInputAtGen } from '../features/arranger';
import type { ConfirmedPlan } from '../features/arranger';
import { useBand } from './useBand';
import { useArchive } from './useArchive';
import { useTransport } from './useTransport';
import { TransportBar } from './TransportBar';
export function App() {
  const band = useBand();
  const archive = useArchive();
  const engine = useRef<ReturnType<typeof createAudioEngine> | null>(null);
  engine.current ??= createAudioEngine();
  const [sound, setSound] = useState(false);
  const audible = useRef(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const [recording, setRecording] = useState(false);
  const take = useRef<Performance | null>(null);
  const [frameCount, setFrameCount] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const replay = useRef<{ take: Performance; index: number; saved: { document: BandDocument; grid: Grid; generation: number } } | null>(null);
  const randomSeed = useRef(47);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const [view, setView] = useState<'studio' | 'arranger'>('studio');
  const [activePlan, setActivePlan] = useState<ConfirmedPlan | null>(null);
  const arrangementRef = useRef<ConfirmedPlan | null>(null);
  useEffect(() => () => { engine.current?.dispose(); }, []);
  function finishRecording() {
    if (take.current?.frames.length) archive.store(take.current);
    else archive.setStatus('录制尚未包含演化，可单步或开始演奏。');
    take.current = null;
    setRecording(false);
  }
  function endReplay() {
    const active = replay.current;
    if (active) band.restore(active.saved);
    replay.current = null;
    setReplaying(false);
    archive.setStatus('重放结束，已回到演出前的工作区。');
  }
  function publish(document: BandDocument, input: Grid, generation: number) {
    const output = evolve(input, document.size, document.rule);
    const notes = gateNotes(mapEvents(output.events, document.voices, document.size), document.rhythm, generation);
    band.updateGrid(output.grid, generation + 1);
    band.setEvents(output.events);
    band.setNotes(notes);
    if (audible.current) engine.current?.play(notes);
    return output;
  }
  function arrangementTick(plan: ConfirmedPlan): number | null {
    const { document, grid, generation } = band.current.current;
    // 出发代到期的母题先注入输入网格；注入结果随帧存档，重放时可逐帧校验复现。
    const input = arrangementInputAtGen(plan, grid, generation, document.rule);
    const output = publish(document, input, generation);
    if (take.current) {
      take.current = appendFrame(take.current, document, input, generation, output.grid);
      setFrameCount(take.current.frames.length);
      if (take.current.frames.length === MAX_FRAMES) finishRecording();
    }
    return stepDuration(document.rhythm);
  }
  function tick(): number | null {
    const active = replay.current;
    if (active) {
      const frame = active.take.frames[active.index];
      if (!frame) { endReplay(); return null; }
      const document = frameDocument(frame, active.take.size);
      const verified = evolve(frame.input, document.size, document.rule);
      if (gridHash(verified.grid) !== frame.outputHash) {
        endReplay(); archive.setStatus('录制校验失败，已恢复工作区。'); return null;
      }
      band.updateDocument(document);
      publish(document, frame.input, frame.generation);
      active.index++;
      setReplayIndex(active.index);
      return stepDuration(frame.rhythm);
    }
    const plan = arrangementRef.current;
    if (plan) return arrangementTick(plan);
    const { document, grid, generation } = band.current.current;
    const output = publish(document, grid, generation);
    if (take.current) {
      take.current = appendFrame(take.current, document, grid, generation, output.grid);
      setFrameCount(take.current.frames.length);
      if (take.current.frames.length === MAX_FRAMES) finishRecording();
    }
    return stepDuration(document.rhythm);
  }
  const transport = useTransport(tick, () => engine.current?.stop());
  async function enableSound(): Promise<boolean> {
    try { await engine.current?.unlock(); return true; }
    catch { archive.setStatus('浏览器未能启动声音，可继续无声演化。'); return false; }
  }
  async function play() {
    if (transport.running) { transport.stop(); return; }
    const token = ++operation.current;
    setBusy(true);
    if (soundRef.current) audible.current = await enableSound();
    if (token === operation.current) transport.start();
    setBusy(false);
  }
  function switchView(next: 'studio' | 'arranger') {
    if (next === view) return;
    transport.stop();
    if (replay.current) endReplay();
    setView(next);
  }
  function endArrangement() {
    arrangementRef.current = null;
    setActivePlan(null);
    archive.setStatus('已退出编曲方案时间线，当前网格可继续自由演化与录制；方案仍保存在编曲台档案中。');
  }
  async function applyArrangement(plan: ConfirmedPlan) {
    transport.stop();
    if (replay.current) endReplay();
    arrangementRef.current = plan;
    setActivePlan(plan);
    const initial = planInitialGrid(plan);
    const document = band.current.current.document;
    band.updateDocument({ ...document, rule: structuredClone(plan.rule), seed: [...initial] });
    band.updateGrid([...initial], 0);
    band.setEvents([]);
    band.setNotes([]);
    setView('studio');
    // 确认后进入正常节奏与录制：直接启动运输并开一场录制，母题与约束随方案保留。
    const token = ++operation.current;
    setBusy(true);
    if (soundRef.current) audible.current = await enableSound();
    if (token === operation.current) transport.start();
    setBusy(false);
    // 若进入编曲台前已有录制，先封存旧场次，再为确认的方案开启新录制。
    if (take.current) finishRecording();
    take.current = createTake(band.current.current.document.size);
    setRecording(true);
    setFrameCount(0);
    archive.setStatus('编曲方案已确认并进入节奏录制：母题、方向、相位、区域与两次交会约束均已保留，出发代注入会逐代写入录制帧。');
  }
  function reset() {
    operation.current++;
    transport.stop();
    if (replay.current) endReplay();
    else { band.updateGrid([...band.current.current.document.seed], 0); band.setEvents([]); band.setNotes([]); }
  }
  function pattern(name: PatternName) {
    transport.stop();
    arrangementRef.current = null;
    setActivePlan(null);
    const document = band.current.current.document;
    const grid = makePattern(name, document.size, randomSeed.current++);
    band.updateDocument({ ...document, seed: [...grid] });
    band.updateGrid(grid, 0); band.setEvents([]); band.setNotes([]);
  }
  function paint(from: number, to: number, value: number) {
    if (arrangementRef.current) { arrangementRef.current = null; setActivePlan(null); }
    const document = band.current.current.document;
    const grid = paintLine(band.current.current.grid, document.size, from, to, value);
    band.updateGrid(grid);
    if (band.current.current.generation === 0) band.updateDocument({ ...document, seed: [...grid] });
  }
  function beginReplay(selected: Performance) {
    transport.stop();
    replay.current = { take: selected, index: 0, saved: structuredClone(band.current.current) };
    setReplaying(true); setReplayIndex(0); transport.start();
  }
  return <main>
    <header className="page-header"><div className="brand-mark" aria-hidden="true"><span/><span/><span/><span/></div><div className="brand"><span className="eyebrow">CELLULAR BAND</span><h1>细胞自动机乐队</h1></div><p>让规则生长，让变化发声。</p><span className="studio-label">{view === 'arranger' ? '碰撞编曲台' : '演奏工作台'}</span></header>
    <nav className="view-tabs" aria-label="工作台视图">
      <button className={`view-tab ${view === 'studio' ? 'active' : ''}`} aria-current={view === 'studio' ? 'page' : undefined} onClick={() => switchView('studio')}><span className="tab-glyph" aria-hidden="true">♬</span>演奏工作台</button>
      <button className={`view-tab ${view === 'arranger' ? 'active' : ''}`} aria-current={view === 'arranger' ? 'page' : undefined} data-testid="open-arranger" onClick={() => switchView('arranger')}><span className="tab-glyph" aria-hidden="true">◈</span>滑翔体碰撞编曲台</button>
    </nav>
    {view === 'arranger' ? <ArrangerView document={band.document} sourceGrid={band.grid} onApplyPlan={plan => { void applyArrangement(plan); }} /> : <>
      <TransportBar running={transport.running} replaying={replaying} generation={band.generation} sound={sound} busy={busy} onPlay={() => { void play(); }} onStep={() => { tick(); }} onReset={reset} onSound={() => {
        const next = !sound;
        soundRef.current = next;
        setSound(next);
        if (!next) { audible.current = false; engine.current?.stop(); }
        else { void enableSound().then(ok => { if (soundRef.current) audible.current = ok; }); }
      }}/>
      {activePlan && <div className="arrangement-banner" role="status" data-testid="arrangement-banner">
        <span className="tab-glyph" aria-hidden="true">◈</span>
        <div><strong>编曲方案《{activePlan.name}》运行中</strong> · 已核对交会：{activePlan.ledger.map(e => `${e.meetingName}@第${e.gen}代`).join('、')}{activePlan.firstUnexpected ? ` · 首次意外@第${activePlan.firstUnexpected.gen}代` : ' · 无意外交互，保护母题清洁'}</div>
        <div className="banner-actions"><button onClick={() => switchView('arranger')}>返回编曲台核对</button><button onClick={endArrangement}>结束方案</button></div>
      </div>}
      <div className="workspace"><GridPanel grid={band.grid} size={band.document.size} generation={band.generation} events={band.events} disabled={replaying} onPaint={paint} onPattern={pattern}/><aside><RulesPanel rule={band.document.rule} disabled={replaying} onChange={rule => band.updateDocument({ ...band.current.current.document, rule })}/><MappingPanel voices={band.document.voices} notes={band.notes} disabled={replaying} onChange={voices => band.updateDocument({ ...band.current.current.document, voices })}/></aside></div>
      <RhythmPanel rhythm={band.document.rhythm} voices={band.document.voices} generation={band.generation} disabled={replaying} onChange={rhythm => band.updateDocument({ ...band.current.current.document, rhythm })}/>
      <RecordingPanel takes={archive.takes} recording={recording} frameCount={frameCount} replaying={replaying} replayIndex={replayIndex} status={archive.status} onRecord={() => {
        if (take.current) finishRecording();
        else { take.current = createTake(band.document.size); setRecording(true); setFrameCount(0); archive.setStatus('录制中，演奏或单步以写入每一代。'); }
      }} onReplay={beginReplay} onExport={exportPerformance} onDelete={archive.remove} onImport={archive.importTake}/>
    </>}
    <footer className="page-footer"><span>出生与消亡，都是一次演奏。</span><span className="mono">BAND / JDK–047</span></footer>
  </main>;
}
