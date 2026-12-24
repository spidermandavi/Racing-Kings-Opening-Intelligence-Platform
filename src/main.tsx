import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EnginePanel } from './EnginePanel';
import { AppErrorBoundary } from './AppErrorBoundary';
import { AuthPanel } from './AuthPanel';
import { RepertoirePanel } from './RepertoirePanel';
import { OpeningDiscoveryPanel } from './OpeningDiscoveryPanel';
import { useSupabaseAuth } from './useSupabaseAuth';
import { positionCacheKey } from './engineProtocol';
import { deleteCloudSavedPosition, listCloudSavedPositions, upsertCloudSavedPosition } from './supabaseData';
import {
  DEFAULT_FILTERS, RATING_GROUPS, SPEED_GROUPS,
  expectedScore, fetchExplorer, gameCount, percentage,
  type ExplorerFilters, type ExplorerMove, type ExplorerResponse,
  type GameSpeed, type RatingGroup,
} from './lichessExplorer';
import {
  applyUciMove, createInitialPosition, fenForExplorer,
  getBoardSquares, getLegalDestinations, getPieceAt,
  positionFen, playSquares, type RacingPosition,
} from './racingKings';
import './style.css';

type Step = { position: RacingPosition; san: string; uci: string };
type Saved = { id: string; name: string; fen: string; moves: string[]; savedAt: string; cloudId?: string; cloud?: boolean; local?: boolean };
type SortMode = 'popular' | 'white' | 'black';

const STORAGE_KEY = 'rk-opening-intelligence:saved-positions:v1';
const GLYPHS: Record<string, string> = {
  king: '♚', queen: '♛', rook: '♜', bishop: '♝', knight: '♞', pawn: '♟',
};

function readSaved(): Saved[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(rows)) return [];
    return rows.filter((item): item is Saved =>
      typeof item === 'object' && item !== null &&
      typeof item.id === 'string' && typeof item.name === 'string' &&
      typeof item.fen === 'string' && Array.isArray(item.moves) &&
      item.moves.every((move: unknown) => typeof move === 'string') &&
      typeof item.savedAt === 'string')
      .map((item) => ({ ...item, local: true }));
  } catch {
    return [];
  }
}

function App() {
  const auth = useSupabaseAuth();
  const [history, setHistory] = useState<Step[]>([{ position: createInitialPosition(), san: '', uci: '' }]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [filters, setFilters] = useState<ExplorerFilters>(DEFAULT_FILTERS);
  const [data, setData] = useState<ExplorerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [sort, setSort] = useState<SortMode>('popular');
  const [minimumGames, setMinimumGames] = useState(0);
  const [minimumFrequency, setMinimumFrequency] = useState(0);
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState<Saved[]>(readSaved);
  const [showSaved, setShowSaved] = useState(false);

  const position = history[historyIndex].position;
  const fen = positionFen(position);
  const board = useMemo(() => getBoardSquares(position), [position]);
  const targets = selected ? getLegalDestinations(position, selected) : [];
  const outcome = position.outcome();
  const gamesAtPosition = data ? gameCount(data) : 0;
  const currentMoves = history.slice(1, historyIndex + 1).map((step) => step.uci);
  const moveSequence = currentMoves.join(' ');
  const lichessUrl = `https://lichess.org/analysis/racingKings/${fen.replaceAll(' ', '_')}`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setData(null);
    setLoadedAt(null);
    fetchExplorer(fenForExplorer(position), filters)
      .then((result) => {
        if (!active) return;
        setData(result);
        setLoadedAt(new Date().toISOString());
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Unable to load Lichess statistics.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [position, filters, retry, auth.user?.id]);

  useEffect(() => {
    if (!auth.user) return;
    let active = true;
    listCloudSavedPositions(auth.user.id)
      .then((rows) => {
        if (!active) return;
        setSaved((current) => {
          const next = [...current];
          for (const row of rows) {
            const existing = next.findIndex((item) => positionCacheKey(item.fen) === positionCacheKey(row.fen));
            const cloudRow: Saved = {
              id: row.id,
              cloudId: row.id,
              cloud: true,
              local: false,
              name: row.name,
              fen: row.fen,
              moves: row.moves_uci,
              savedAt: row.created_at,
            };
            if (existing >= 0) next[existing] = { ...next[existing], cloudId: row.id, cloud: true };
            else next.push(cloudRow);
          }
          return next;
        });
      })
      .catch((reason: unknown) => {
        if (active) setNotice('Cloud saved positions could not be loaded: ' + (reason instanceof Error ? reason.message : String(reason)));
      });
    return () => { active = false; };
  }, [auth.user?.id]);

  useEffect(() => {
    if (auth.user) return;
    setSaved((current) => current.filter((row) => row.local));
  }, [auth.user?.id]);

  function goTo(index: number) {
    setHistoryIndex(Math.max(0, Math.min(index, history.length - 1)));
    setSelected(null);
    setNotice('');
  }

  function playMove(uci: string) {
    try {
      const next = applyUciMove(position, uci);
      setHistory((previous) => [
        ...previous.slice(0, historyIndex + 1),
        { position: next.position, san: next.san, uci: next.uci },
      ]);
      setHistoryIndex(historyIndex + 1);
      setSelected(null);
      setNotice('');
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : 'Could not play this move.');
    }
  }

  function clickSquare(square: string) {
    if (selected && targets.includes(square)) {
      try {
        const next = playSquares(position, selected, square);
        setHistory((previous) => [
          ...previous.slice(0, historyIndex + 1),
          { position: next.position, san: next.san, uci: next.uci },
        ]);
        setHistoryIndex(historyIndex + 1);
        setSelected(null);
        setNotice('');
      } catch (reason) {
        setNotice(reason instanceof Error ? reason.message : 'Illegal move.');
      }
      return;
    }
    const piece = getPieceAt(position, square);
    setSelected(piece?.color === position.turn && !outcome ? square : null);
  }

  function toggleRating(value: RatingGroup) {
    setFilters((previous) => {
      if (previous.ratings.length === 1 && previous.ratings.includes(value)) return previous;
      const ratings = previous.ratings.includes(value)
        ? previous.ratings.filter((item) => item !== value)
        : [...previous.ratings, value].sort((a, b) => a - b);
      return { ...previous, ratings };
    });
  }

  function toggleSpeed(value: GameSpeed) {
    setFilters((previous) => {
      if (previous.speeds.length === 1 && previous.speeds.includes(value)) return previous;
      const speeds = previous.speeds.includes(value)
        ? previous.speeds.filter((item) => item !== value)
        : [...previous.speeds, value];
      return { ...previous, speeds };
    });
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copied to clipboard.`);
    } catch {
      setNotice('Clipboard access is unavailable in this browser context.');
    }
  }

  function savePosition() {
    const row: Saved = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      local: true,
      name: history.slice(1, historyIndex + 1).map((step) => step.san).join(' ') || 'Starting position',
      fen,
      moves: history.slice(1, historyIndex + 1).map((step) => step.uci),
      savedAt: new Date().toISOString(),
    };
    if (saved.some((item) => positionCacheKey(item.fen) === positionCacheKey(row.fen))) {
      setNotice('This exact position is already saved on this device.');
      return;
    }
    const next = [row, ...saved];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next.filter((item) => item.local)));
      setSaved(next);
      setNotice('Position saved locally on this device.');
    } catch {
      setNotice('Browser storage is unavailable or full; this position was not saved.');
      return;
    }
    if (auth.user) {
      void upsertCloudSavedPosition(auth.user.id, row)
        .then((cloudRow) => {
          setSaved((current) => current.map((item) =>
            positionCacheKey(item.fen) === positionCacheKey(row.fen)
              ? { ...item, id: cloudRow.id, cloudId: cloudRow.id, cloud: true }
              : item));
          setNotice('Position saved locally and synced to your Supabase account.');
        })
        .catch((reason: unknown) => {
          setNotice('Position saved locally. Cloud sync failed: ' + (reason instanceof Error ? reason.message : String(reason)));
        });
    }
  }

  function openSaved(row: Saved) {
    try {
      let current = createInitialPosition();
      const nextHistory: Step[] = [{ position: current, san: '', uci: '' }];
      for (const uci of row.moves) {
        const next = applyUciMove(current, uci);
        current = next.position;
        nextHistory.push({ position: current, san: next.san, uci: next.uci });
      }
      if (positionFen(current) !== row.fen) throw new Error('Stored path mismatch');
      setHistory(nextHistory);
      setHistoryIndex(nextHistory.length - 1);
      setSelected(null);
      setShowSaved(false);
    } catch {
      setNotice('Could not restore this saved position; its stored move path is invalid.');
    }
  }

  function removeSaved(id: string) {
    const target = saved.find((row) => row.id === id || row.cloudId === id);
    const next = saved.filter((row) => row.id !== id && row.cloudId !== id);
    setSaved(next);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next.filter((row) => row.local))); } catch { /* state remains usable */ }
    if (auth.user && target?.cloudId) {
      void deleteCloudSavedPosition(auth.user.id, target.cloudId)
        .catch((reason: unknown) => setNotice('Could not remove the cloud copy: ' + (reason instanceof Error ? reason.message : String(reason))));
    }
  }

  const visibleMoves = useMemo(() => {
    const rows = [...(data?.moves ?? [])].filter((move) => {
      const count = gameCount(move);
      const frequency = gamesAtPosition > 0 ? (count / gamesAtPosition) * 100 : 0;
      return count >= minimumGames && frequency >= minimumFrequency;
    });
    rows.sort((a, b) => {
      if (sort === 'white') return (expectedScore(b, 'white') ?? 0) - (expectedScore(a, 'white') ?? 0);
      if (sort === 'black') return (expectedScore(b, 'black') ?? 0) - (expectedScore(a, 'black') ?? 0);
      return gameCount(b) - gameCount(a);
    });
    return rows;
  }, [data, gamesAtPosition, minimumGames, minimumFrequency, sort]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top"><span className="brand-mark">RK</span><span>Opening Intelligence</span></a>
        <div className="topbar-state"><i /> {auth.user ? 'Cloud sync active' : 'Local research mode'}</div>
      </header>

      <main id="top" className="page-content">
        <div className="page-heading">
          <div>
            <div className="eyebrow">RACING KINGS RESEARCH</div>
            <h1>Opening Explorer</h1>
            <p>Explore real rated games, compare move choices and inspect practical results.</p>
          </div>
          <div className="heading-actions">
            <button className="button secondary" onClick={savePosition}>Save position</button>
            <button className="button primary" onClick={() => document.getElementById('engine-analysis')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>Open engine analysis ↓</button>
          </div>
        </div>

        <AuthPanel auth={auth} />

        <section className="panel filters-panel">
          <div className="panel-heading">
            <div><h2>Game filters</h2><p>Filters are applied to each Lichess position lookup.</p></div>
            <button className="text-button" onClick={() => setFilters(DEFAULT_FILTERS)}>Reset filters</button>
          </div>
          <div className="filter-grid">
            <div className="filter-group">
              <div className="filter-label"><strong>Rating groups</strong><span>Explorer-defined buckets</span></div>
              <div className="chips">
                {RATING_GROUPS.map((group) => <button key={group.value}
                  className={filters.ratings.includes(group.value) ? 'chip active' : 'chip'}
                  aria-pressed={filters.ratings.includes(group.value)}
                  onClick={() => toggleRating(group.value)}>{group.label}</button>)}
              </div>
              <p className="field-note">Explorer rating buckets are not separated into mover and opponent ratings. Custom ranges such as 2400–2599 require imported PGNs.</p>
            </div>
            <div className="filter-group">
              <div className="filter-label"><strong>Time controls</strong><span>Game speed groups</span></div>
              <div className="chips">
                {SPEED_GROUPS.map((group) => <button key={group.value}
                  className={filters.speeds.includes(group.value) ? 'chip active' : 'chip'}
                  aria-pressed={filters.speeds.includes(group.value)}
                  onClick={() => toggleSpeed(group.value)}>{group.label}</button>)}
              </div>
            </div>
            <div className="date-filter">
              <div className="filter-label"><strong>Date range</strong><span>Month-level precision</span></div>
              <label>Since <input type="month" value={filters.since} max={filters.until || undefined}
                onChange={(event) => setFilters((previous) => ({ ...previous, since: event.target.value }))} /></label>
              <label>Until <input type="month" value={filters.until} min={filters.since || undefined}
                onChange={(event) => setFilters((previous) => ({ ...previous, until: event.target.value }))} /></label>
              <p className="field-note">The public Explorer supports year/month filters, not exact day-level ranges.</p>
            </div>
          </div>
        </section>

        <div className="workspace">
          <section className="panel board-panel">
            <div className="panel-heading">
              <div><h2>Board</h2><p>Chessops Racing Kings rules · legal moves highlighted</p></div>
              <span className="turn-label">{outcome ? (outcome.winner ? `${outcome.winner} wins` : 'Draw') : `${position.turn} to move`}</span>
            </div>
            <div className="board-wrap"><div className="board" role="group" aria-label="Racing Kings chessboard">
              {board.map((square) => (
                <button key={square.name} type="button"
                  className={`square ${square.dark ? 'dark' : 'light'} ${selected === square.name ? 'selected' : ''} ${targets.includes(square.name) ? 'target' : ''}`}
                  aria-label={`${square.name}${square.piece ? ` ${square.piece.color} ${square.piece.role}` : ''}`}
                  disabled={Boolean(outcome)} onClick={() => clickSquare(square.name)}>
                  {square.file === 'a' && <span className="rank-coordinate">{square.rank}</span>}
                  {square.piece && <span className={`piece ${square.piece.color}`}>{GLYPHS[square.piece.role]}</span>}
                  {square.rank === 1 && <span className="file-coordinate">{square.file}</span>}
                </button>
              ))}
            </div></div>
            <div className="board-actions">
              <button className="button secondary" onClick={() => goTo(0)} disabled={historyIndex === 0}>⟲ Start</button>
              <button className="button secondary" onClick={() => goTo(historyIndex - 1)} disabled={historyIndex === 0}>← Back</button>
              <button className="button secondary" onClick={() => goTo(historyIndex + 1)} disabled={historyIndex === history.length - 1}>Forward →</button>
              <button className="button secondary" onClick={() => { setHistory([{ position: createInitialPosition(), san: '', uci: '' }]); setHistoryIndex(0); setSelected(null); }}>Restart</button>
            </div>
            <div className="board-legend"><span><i className="dot legal" /> Legal destination</span><span><i className="dot chosen" /> Selected piece</span></div>
            {notice && <div className="notice" role="status">{notice}</div>}
            {outcome && <div className="result">{outcome.winner ? `${outcome.winner} wins the Racing Kings race.` : 'The game is drawn.'}</div>}
            <div className="copy-row">
              <button className="text-button" onClick={() => void copy(fen, 'FEN')}>Copy FEN</button>
              <button className="text-button" onClick={() => void copy(moveSequence, 'UCI sequence')}>Copy UCI sequence</button>
              <a className="text-button" href={lichessUrl} target="_blank" rel="noreferrer">Open on Lichess ↗</a>
            </div>
            <div className="fen-box"><span>Current FEN</span><code>{fen}</code></div>
            <div className="move-history">
              <div className="subheading-row"><h3>Move history</h3><span>{historyIndex} / {history.length - 1} plies</span></div>
              <div className="move-list">
                <button className={historyIndex === 0 ? 'move-token current' : 'move-token'} onClick={() => goTo(0)}>Start</button>
                {history.slice(1, historyIndex + 1).map((step, index) => {
                  const at = index + 1;
                  return <button key={`${step.uci}-${at}`} className={historyIndex === at ? 'move-token current' : 'move-token'}
                    onClick={() => goTo(at)}>{Math.ceil(at / 2)}{at % 2 ? '.' : '...'} {step.san}</button>;
                })}
              </div>
            </div>
          </section>

          <section className="panel stats-panel">
            <div className="panel-heading">
              <div><h2>Move statistics</h2><p>Real rated Racing Kings games from Lichess</p></div>
              <span className="source-label">LIVE EXPLORER</span>
            </div>
            {loading && <div className="loading"><i /> Loading position statistics…</div>}
            {!loading && error && <div className="error" role="alert"><strong>Statistics unavailable</strong><p>{error}</p><button className="button secondary" onClick={() => setRetry((value) => value + 1)}>Retry request</button></div>}
            {!loading && !error && data && <>
              <div className="totals">
                <div><span className="metric-label">Games at this position</span><strong>{gamesAtPosition.toLocaleString()}</strong></div>
                <div className="result-split">
                  <span><i className="white-dot" />White {percentage(gamesAtPosition ? data.white / gamesAtPosition : null)}</span>
                  <span><i className="draw-dot" />Draw {percentage(gamesAtPosition ? data.draws / gamesAtPosition : null)}</span>
                  <span><i className="black-dot" />Black {percentage(gamesAtPosition ? data.black / gamesAtPosition : null)}</span>
                </div>
              </div>
              {data.opening?.name && <div className="opening-name">{data.opening.eco ? `${data.opening.eco} · ` : ''}{data.opening.name}</div>}
              <div className="table-filters">
                <label>Sort <select value={sort} onChange={(event) => setSort(event.target.value as SortMode)}>
                  <option value="popular">Most played</option><option value="white">White expected score</option><option value="black">Black expected score</option>
                </select></label>
                <label>Min. games <input type="number" min="0" step="10" value={minimumGames}
                  onChange={(event) => setMinimumGames(Math.max(0, Number(event.target.value) || 0))} /></label>
                <label>Min. frequency <input type="number" min="0" max="100" step="0.5" value={minimumFrequency}
                  onChange={(event) => setMinimumFrequency(Math.min(100, Math.max(0, Number(event.target.value) || 0)))} />%</label>
              </div>
              <div className="table-wrap"><table>
                <thead><tr><th>Move</th><th>Games</th><th>Frequency</th><th>White / Draw / Black</th><th>White score</th><th>Black score</th></tr></thead>
                <tbody>{visibleMoves.map((move: ExplorerMove) => {
                  const count = gameCount(move);
                  return <tr key={move.uci}>
                    <td><button className="move-choice" onClick={() => playMove(move.uci)}>{move.san} <span>↗</span></button></td>
                    <td className="number">{count.toLocaleString()}</td>
                    <td className="number">{percentage(gamesAtPosition ? count / gamesAtPosition : null)}</td>
                    <td className="number results-cell">{move.white.toLocaleString()} / {move.draws.toLocaleString()} / {move.black.toLocaleString()}</td>
                    <td className="number">{percentage(expectedScore(move, 'white'))}</td>
                    <td className="number">{percentage(expectedScore(move, 'black'))}</td>
                  </tr>;
                })}</tbody>
              </table>
              {visibleMoves.length === 0 && <div className="empty">No moves match the selected minimum game and frequency filters.</div>}
              </div>
              <p className="table-note">Frequency = move games ÷ all games at this position. Expected score = (wins + ½ draws) ÷ games. Lichess returns the most common moves, not every legal move.</p>
              {loadedAt && <p className="freshness">Retrieved {new Date(loadedAt).toLocaleString()} · In-memory cache: 5 minutes</p>}
              {gamesAtPosition === 0 && <div className="empty">No games are recorded for this filter combination. This is not a 0% win rate.</div>}
            </>}
          </section>
        </div>

        <EnginePanel position={position} disabled={Boolean(outcome)} onPlayMove={playMove} userId={auth.user?.id ?? null} />
        <OpeningDiscoveryPanel userId={auth.user?.id ?? null} rootFen={fen} />

        <section className="panel saved-panel">
          <button className="saved-toggle" onClick={() => setShowSaved((value) => !value)} aria-expanded={showSaved}>
            <span><strong>Saved positions</strong><small>Local bookmarks with optional account sync</small></span>
            <b>{saved.length}</b><span>{showSaved ? '−' : '+'}</span>
          </button>
          {showSaved && <div className="saved-list">
            {saved.length === 0 && <div className="empty">No saved positions yet. Use “Save position” to create a local bookmark.</div>}
            {saved.map((row) => <div className="saved-item" key={row.id}>
              <button className="saved-open" onClick={() => openSaved(row)}><strong>{row.name}</strong><small>{new Date(row.savedAt).toLocaleString()} · {row.moves.length} plies{row.cloudId ? ' · Cloud synced' : ' · Local only'}</small></button>
              <button className="text-button remove" onClick={() => removeSaved(row.id)}>Remove</button>
            </div>)}
          </div>}
        </section>
        <RepertoirePanel userId={auth.user?.id ?? null} fen={fen} moves={currentMoves} />
        <footer><span>Racing Kings Opening Intelligence</span><span>Statistics: Lichess Opening Explorer · Rules: chessops</span></footer>
      </main>
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The application root element is missing from index.html.');
createRoot(rootElement).render(<AppErrorBoundary><App /></AppErrorBoundary>);
