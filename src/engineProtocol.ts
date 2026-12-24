export type Side = 'white' | 'black';
export type ScoreBound = 'lowerbound' | 'upperbound';
export type EngineScore =
  | { kind: 'cp'; whiteValue: number; bound?: ScoreBound }
  | { kind: 'mate'; whiteValue: number; bound?: ScoreBound };

export type EnginePvLine = {
  multipv: number;
  depth: number;
  selectiveDepth?: number;
  nodes?: number;
  timeMs?: number;
  score: EngineScore;
  moves: string[];
};

export type EngineSettings = {
  timeMs: number;
  maxDepth: number;
  multiPv: number;
  threads: number;
  hashMb: number;
};

export type EngineAnalysis = {
  positionFen: string;
  positionKey: string;
  engineName: string;
  engineVersion: string;
  settings: EngineSettings;
  lines: EnginePvLine[];
  bestMove: string | null;
  analysedAt: string;
  cached: boolean;
  cacheSource?: 'indexeddb' | 'memory';
};

export const ENGINE_PACKAGE_VERSION = '1.1.12';
export const ENGINE_NAME = 'Fairy-Stockfish';

export const ANALYSIS_PRESETS: Record<'quick' | 'standard' | 'deep', EngineSettings> = {
  quick: { timeMs: 1200, maxDepth: 0, multiPv: 1, threads: 1, hashMb: 32 },
  standard: { timeMs: 4000, maxDepth: 0, multiPv: 2, threads: 1, hashMb: 64 },
  deep: { timeMs: 12000, maxDepth: 0, multiPv: 3, threads: 1, hashMb: 128 },
};

function readNumber(tokens: string[], key: string): number | undefined {
  const index = tokens.indexOf(key);
  if (index < 0 || index + 1 >= tokens.length) return undefined;
  const value = Number(tokens[index + 1]);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * UCI's score is from the root engine side's point of view. Convert it once
 * here so every UI and stored analysis uses positive = White is better.
 */
export function parseUciInfo(line: string, rootSide: Side): EnginePvLine | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== 'info') return null;
  const depth = readNumber(tokens, 'depth');
  if (depth === undefined) return null;

  const scoreAt = tokens.indexOf('score');
  if (scoreAt < 0 || scoreAt + 2 >= tokens.length) return null;
  const scoreKind = tokens[scoreAt + 1];
  const rawScore = Number(tokens[scoreAt + 2]);
  if (!Number.isFinite(rawScore) || (scoreKind !== 'cp' && scoreKind !== 'mate')) return null;

  const multiplier = rootSide === 'white' ? 1 : -1;
  const boundAt = tokens.findIndex((token, index) => index > scoreAt + 2 && (token === 'lowerbound' || token === 'upperbound'));
  const bound = boundAt >= 0 ? tokens[boundAt] as ScoreBound : undefined;
  const score: EngineScore = scoreKind === 'cp'
    ? { kind: 'cp', whiteValue: rawScore * multiplier, ...(bound ? { bound } : {}) }
    : { kind: 'mate', whiteValue: rawScore * multiplier, ...(bound ? { bound } : {}) };

  const pvAt = tokens.indexOf('pv');
  const moves = pvAt >= 0 ? tokens.slice(pvAt + 1).filter((token) => /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(token)) : [];
  const multipv = readNumber(tokens, 'multipv') ?? 1;
  return {
    multipv,
    depth,
    ...(readNumber(tokens, 'seldepth') !== undefined ? { selectiveDepth: readNumber(tokens, 'seldepth') } : {}),
    ...(readNumber(tokens, 'nodes') !== undefined ? { nodes: readNumber(tokens, 'nodes') } : {}),
    ...(readNumber(tokens, 'time') !== undefined ? { timeMs: readNumber(tokens, 'time') } : {}),
    score,
    moves,
  };
}

export function positionCacheKey(fen: string): string {
  // Racing Kings has no castling or en-passant rights. The board and side to
  // move determine the engine position; move counters do not alter this game.
  return `racingkings|${fen.trim().split(/\s+/).slice(0, 2).join(' ')}`;
}

export function formatEngineScore(score: EngineScore): string {
  if (score.kind === 'mate') {
    const winner = score.whiteValue > 0 ? 'White' : score.whiteValue < 0 ? 'Black' : 'No forced winner';
    return score.whiteValue === 0 ? 'Mate score 0' : `${winner} mates in ${Math.abs(score.whiteValue)}`;
  }
  const value = score.whiteValue / 100;
  const formatted = Math.abs(value).toFixed(2);
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${formatted} engine cp${score.bound ? ` (${score.bound})` : ''}`;
}

export function evaluationBarPercent(score: EngineScore): number {
  if (score.kind === 'mate') {
    if (score.whiteValue > 0) return 100;
    if (score.whiteValue < 0) return 0;
    return 50;
  }
  // Visual aid only: this bounded scale is not a win-probability model.
  const bounded = Math.max(-1000, Math.min(1000, score.whiteValue));
  return 50 + bounded / 20;
}

export function sortPvLines(lines: EnginePvLine[]): EnginePvLine[] {
  return [...lines].sort((a, b) => a.multipv - b.multipv);
}
