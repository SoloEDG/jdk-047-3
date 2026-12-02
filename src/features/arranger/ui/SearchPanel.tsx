import type { SearchResult, SearchRanges } from '../model/types';

interface Props {
  result: SearchResult | null;
  searching: boolean;
  progress: { pairChecks: number; evaluated: number; phase: string } | null;
  ranges: SearchRanges;
  dirty: boolean;
  onSearch: () => void;
  onPatchRanges: (patch: Partial<SearchRanges>) => void;
}

export function SearchPanel({ result, searching, progress, ranges, dirty, onSearch, onPatchRanges }: Props) {
  const state = searching ? 'searching' : result?.state ?? 'idle';
  return <section className="arranger-panel search-panel" aria-label="联合搜索">
    <div className="section-heading">
      <div><h2>联合安排与候选比较</h2><p className="hint">完整候选 = 每个母题的放置位置 + 出发代 + 起步相位；先满足两次真实会合与保护，再比较拍点偏差与杂音</p></div>
      <button className="primary-button" data-testid="arranger-search" disabled={searching} onClick={onSearch}>
        {searching ? '搜索中…' : result ? '重新联合搜索' : '开始联合搜索'}
      </button>
    </div>

    <div className="budget-row">
      <label>模拟跨度(代)<input type="number" aria-label="模拟跨度" min={24} max={200} value={ranges.horizon}
        onChange={e => onPatchRanges({ horizon: Math.max(24, Math.min(200, Number(e.target.value) || 64)) })} /></label>
      <label>候选预算<input type="number" aria-label="完整候选预算" min={50} max={8000} step={50} value={ranges.maxCandidates}
        onChange={e => onPatchRanges({ maxCandidates: Math.max(50, Math.min(8000, Number(e.target.value) || 1200)) })} /></label>
      <label>时间预算(秒)<input type="number" aria-label="搜索时间预算秒" min={1} max={60} value={Math.round(ranges.timeBudgetMs / 1000)}
        onChange={e => onPatchRanges({ timeBudgetMs: Math.max(1000, Math.min(60000, (Number(e.target.value) || 10) * 1000)) })} /></label>
    </div>

    {searching && <div className="search-status searching" role="status" data-testid="arranger-status-searching">
      <span className="spinner" />
      <div><strong>{progress?.phase ?? '正在枚举…'}</strong>
        <small className="mono">几何接触对 {progress?.pairChecks ?? 0} · 完整校验 {progress?.evaluated ?? 0}</small></div>
    </div>}

    {!searching && state === 'found' && result && <div className="search-status found" role="status" data-testid="arranger-status-found">
      <span className="status-icon">✓</span>
      <div><strong>已找到 {result.candidates.length} 个完整候选</strong>
        <small>限定空间已枚举穷尽 · 成对接触 {result.pairChecks} · 权威模拟 {result.evaluated} · 用时 {(result.elapsedMs / 1000).toFixed(2)}s · 按拍点偏差与额外杂音排序</small></div>
    </div>}

    {!searching && state === 'none' && result && <div className="search-status none" role="alert" data-testid="arranger-status-none">
      <span className="status-icon">∅</span>
      <div><strong>确无候选</strong>
        <small>在当前限定的位置、出发代与允许相位范围内，搜索已穷尽（{result.pairChecks} 对几何筛选 / {result.evaluated} 个完整模拟），没有能让两次约定会合都真实发生且保护指定母题的方案。请放宽范围、调整区域或拍点后重试。</small></div>
    </div>}

    {!searching && state === 'incomplete' && result && <div className="search-status incomplete" role="status" data-testid="arranger-status-incomplete">
      <span className="status-icon">⏳</span>
      <div><strong>搜索未完</strong>
        <small>达到候选/时间预算或枚举上限，空间尚未穷尽；当前仍给出 {result.candidates.length} 个已验证候选，<b>不代表确无其它解</b>。可提高预算、收窄范围或改用更紧的约束后重搜。</small></div>
    </div>}

    {!searching && state === 'idle' && <div className="search-status idle"><span className="status-icon">◇</span><div><strong>尚未搜索</strong><small>母题已完成当前规则下的位移与周期验证，点击「开始联合搜索」。</small></div></div>}

    {dirty && !searching && <p className="dirty-hint">约束已修改，上方候选基于旧约束；请重新搜索后再确认。</p>}

    {result && result.warnings.length > 0 && <ul className="search-warnings">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
  </section>;
}
