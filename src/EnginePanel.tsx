import { useEffect, useRef, useState } from 'react';
import { fairyStockfish } from './fairyStockfish';
import {
  ANALYSIS_PRESETS,
  evaluationBarPercent,
  formatEngineScore,
  sortPvLines,
  type EngineAnalysis,
  type EnginePvLine,
  type EngineSettings,
} from './engineProtocol';
import { formatUciVariation, positionFen, type RacingPosition } from './racingKings';
import { saveCloudEngineAnalysis } from './supabaseData';

type Profile = 'quick' | 'standard' | 'deep' | 'custom';
type UiStatus = 'idle' | 'loading' | 'analysing' | 'stopping' | 'ready' | 'error';

type Props = {
  position: RacingPosition;
  disabled?: boolean;
  onPlayMove?: (uci: string) => void;
  userId?: string | null;
};

const DEFAULT_SETTINGS: EngineSettings = { ...ANALYSIS_PRESETS.standard };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function StatusLabel({ status }: { status: UiStatus }) {
  const labels: Record<UiStatus, string> = {
    idle: 'Not initialized',
    loading: 'Starting engine',
    analysing: 'Analysing',
    stopping: 'Stopping search',
    ready: 'Engine ready',
    error: 'Engine error',
  };
  return <span className={'engine-status status-' + status}><i />{labels[status]}</span>;
}

export function EnginePanel({ position, disabled = false, onPlayMove, userId = null }: Props) {
  const fen = positionFen(position);
  const runId = useRef(0);
  const [profile, setProfile] = useState<Profile>('standard');
  const [settings, setSettings] = useState<EngineSettings>(DEFAULT_SETTINGS);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [status, setStatus] = useState<UiStatus>('idle');
  const [lines, setLines] = useState<EnginePvLine[]>([]);
  const [analysis, setAnalysis] = useState<EngineAnalysis | null>(null);
  const [error, setError] = useState('');
  const [sharePublic, setSharePublic] = useState(false);
  const [cloudSaving, setCloudSaving] = useState(false);
  const [cloudMessage, setCloudMessage] = useState('');

  useEffect(() => {
    runId.current += 1;
    fairyStockfish.stop();
    setLines([]);
    setAnalysis(null);
    setError('');
    setStatus('idle');
    return () => {
      runId.current += 1;
      fairyStockfish.stop();
    };
  }, [fen]);

  function chooseProfile(next: Exclude<Profile, 'custom'>) {
    setProfile(next);
    setSettings({ ...ANALYSIS_PRESETS[next] });
  }

  function updateSetting<K extends keyof EngineSettings>(key: K, value: EngineSettings[K]) {
    setProfile('custom');
    setSettings((current) => ({ ...current, [key]: value }));
  }

  async function analyse(bypassCache = false) {
    const currentRun = ++runId.current;
    setStatus('loading');
    setError('');
    setAnalysis(null);
    setLines([]);
    try {
      const result = await fairyStockfish.analyse(fen, settings, (nextLines) => {
        if (runId.current !== currentRun) return;
        setLines(sortPvLines(nextLines));
        setStatus('analysing');
      }, bypassCache);
      if (runId.current !== currentRun) return;
      setAnalysis(result);
      setLines(sortPvLines(result.lines));
      setStatus('ready');
    } catch (reason) {
      if (runId.current !== currentRun) return;
      setError(reason instanceof Error ? reason.message : 'Fairy-Stockfish analysis failed.');
      setStatus('error');
    }
  }

  async function saveToCloud() {
    if (!analysis || !userId) return;
    setCloudSaving(true);
    setCloudMessage('');
    try {
      await saveCloudEngineAnalysis(userId, analysis, sharePublic);
      setCloudMessage(sharePublic
        ? 'Analysis saved and shared with the research community.'
        : 'Analysis saved privately to your account.');
    } catch (reason) {
      setCloudMessage('Cloud save failed: ' + (reason instanceof Error ? reason.message : String(reason)));
    } finally {
      setCloudSaving(false);
    }
  }

  function stop() {
    if (status !== 'analysing' && status !== 'loading') return;
    setStatus('stopping');
    fairyStockfish.stop();
  }

  const best = lines[0];
  const whiteBar = best ? evaluationBarPercent(best.score) : 50;
  const engineVersion = analysis?.engineVersion ?? 'Fairy-Stockfish WASM · version detected at startup';

  return (
    <section className="panel engine-panel" id="engine-analysis">
      <div className="panel-heading engine-heading">
        <div>
          <div className="engine-kicker">LOCAL VARIANT ENGINE</div>
          <h2>Fairy-Stockfish analysis</h2>
          <p>Racing Kings evaluation, principal variations and local caching.</p>
        </div>
        <StatusLabel status={status} />
      </div>

      <div className="engine-presets">
        <div className="preset-tabs" role="group" aria-label="Analysis preset">
          <button className={profile === 'quick' ? 'preset active' : 'preset'} onClick={() => chooseProfile('quick')}>Quick <small>1.2 s</small></button>
          <button className={profile === 'standard' ? 'preset active' : 'preset'} onClick={() => chooseProfile('standard')}>Standard <small>4 s</small></button>
          <button className={profile === 'deep' ? 'preset active' : 'preset'} onClick={() => chooseProfile('deep')}>Deep <small>12 s</small></button>
        </div>
        <button className="text-button advanced-toggle" onClick={() => setAdvancedOpen((open) => !open)} aria-expanded={advancedOpen}>
          {advancedOpen ? 'Hide engine settings −' : 'Advanced settings +'}
        </button>
      </div>

      {advancedOpen && (
        <div className="engine-settings">
          <label>Time budget (seconds)
            <input type="number" min="0.5" max="60" step="0.5" value={settings.timeMs / 1000}
              onChange={(event) => updateSetting('timeMs', Math.round(clamp(Number(event.target.value) || 0.5, 0.5, 60) * 1000))} />
          </label>
          <label>Maximum depth (plies)
            <input type="number" min="0" max="60" step="1" value={settings.maxDepth}
              onChange={(event) => updateSetting('maxDepth', Math.round(clamp(Number(event.target.value) || 0, 0, 60)))} />
          </label>
          <label>Principal variations
            <select value={settings.multiPv} onChange={(event) => updateSetting('multiPv', Number(event.target.value))}>
              {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label>Threads
            <select value={settings.threads} onChange={(event) => updateSetting('threads', Number(event.target.value))}>
              {[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label>Hash memory (MB)
            <select value={settings.hashMb} onChange={(event) => updateSetting('hashMb', Number(event.target.value))}>
              {[16, 32, 64, 128, 192, 256].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <p className="settings-note">Depth 0 uses the time limit only. If a depth is selected, the search is stopped when the time budget expires. One thread is the recommended starting point on iPad.</p>
        </div>
      )}

      <div className="engine-run-row">
        <button className="button primary run-engine" disabled={disabled || status === 'loading' || status === 'analysing' || status === 'stopping'} onClick={() => void analyse(Boolean(analysis))}>
          {analysis ? 'Reanalyse · bypass cache' : 'Analyse position'}
        </button>
        <button className="button secondary" disabled={status !== 'loading' && status !== 'analysing'} onClick={stop}>Stop</button>
        <span className="engine-position">{position.turn === 'white' ? 'White' : 'Black'} to move</span>
      </div>

      {error && <div className="engine-error" role="alert"><strong>Analysis unavailable</strong><p>{error}</p></div>}

      {status === 'loading' && <div className="engine-loading"><i /> Loading the Fairy-Stockfish WebAssembly engine and checking Racing Kings support…</div>}
      {status === 'analysing' && <div className="engine-loading"><i /> Searching current position…</div>}
      {status === 'stopping' && <div className="engine-loading">Stopping after the current engine search reports its best move…</div>}

      {best && (
        <div className="engine-evaluation">
          <div className="evaluation-topline">
            <span>White-perspective engine score</span>
            <strong>{formatEngineScore(best.score)}</strong>
          </div>
          <div className="evaluation-bar" role="img" aria-label={'White evaluation bar, White segment ' + whiteBar.toFixed(0) + ' percent'}>
            <div className="eval-white" style={{ width: whiteBar + '%' }} />
            <div className="eval-black" />
            <div className="eval-center" />
          </div>
          <div className="evaluation-labels"><span>White</span><span>Balanced</span><span>Black</span></div>
        </div>
      )}

      {lines.length > 0 && (
        <div className="pv-list">
          {lines.map((line) => {
            let san = line.moves.join(' ');
            try {
              const formatted = formatUciVariation(position, line.moves);
              if (formatted) san = formatted;
            } catch {
              // Retain the engine's UCI line if a partial PV cannot be replayed.
            }
            return (
              <article className="pv-card" key={line.multipv}>
                <div className="pv-title">
                  <strong>Line {line.multipv}</strong>
                  <span>Depth {line.depth}{line.selectiveDepth ? ' / ' + line.selectiveDepth : ''}</span>
                  <b>{formatEngineScore(line.score)}</b>
                </div>
                <div className="pv-notation">{san || 'No principal variation returned.'}</div>
                <div className="pv-footer">
                  <span>{line.nodes !== undefined ? line.nodes.toLocaleString() + ' nodes' : 'Nodes unavailable'}{line.timeMs !== undefined ? ' · ' + (line.timeMs / 1000).toFixed(2) + ' s' : ''}</span>
                  {line.moves[0] && onPlayMove && <button className="text-button" onClick={() => onPlayMove(line.moves[0])}>Play first move ↗</button>}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {analysis && (
        <div className="analysis-metadata">
          <div><span>Engine</span><strong>{engineVersion}</strong></div>
          <div><span>Analysis time</span><strong>{(Math.max(...analysis.lines.map((line) => line.timeMs ?? 0)) / 1000).toFixed(2)} s reported</strong></div>
          <div><span>Cache</span><strong>{analysis.cached ? 'Cached · ' + (analysis.cacheSource ?? 'local') : 'New local analysis'}</strong></div>
          <div><span>Saved</span><strong>{new Date(analysis.analysedAt).toLocaleString()}</strong></div>
        </div>
      )}

      {analysis && (
        <div className="engine-cloud-save">
          {userId ? (
            <>
              <label className="share-checkbox">
                <input type="checkbox" checked={sharePublic} onChange={(event) => setSharePublic(event.target.checked)} />
                Share this analysis publicly as a research finding
              </label>
              <button className="button secondary" onClick={() => void saveToCloud()} disabled={cloudSaving}>
                {cloudSaving ? 'Saving to cloud…' : 'Save analysis to Supabase'}
              </button>
              {cloudMessage && <span className="cloud-save-message" role="status">{cloudMessage}</span>}
            </>
          ) : (
            <span className="cloud-save-message">Sign in to save this analysis to your cloud account. Analyses are private unless you choose to share them.</span>
          )}
        </div>
      )}

      <div className="engine-disclaimer">
        <strong>Interpretation</strong>
        <span>Positive scores favour White; negative scores favour Black. Scores are Fairy-Stockfish's Racing Kings engine scale, not a literal material count or a mathematically proven win. Mate scores are shown separately.</span>
      </div>
      <div className="engine-requirements">
        <span>Requires HTTPS/localhost and browser cross-origin isolation (COOP + COEP). The engine runs on this device; CPU usage and analysis strength depend on your hardware.</span>
      </div>
    </section>
  );
}
