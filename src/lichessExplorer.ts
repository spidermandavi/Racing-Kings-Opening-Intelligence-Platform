export const LICHESS_EXPLORER_URL = 'https://explorer.lichess.org/lichess';

export const RATING_GROUPS = [
  { value: 0, label: 'Below 1000' },
  { value: 1000, label: '1000–1199' },
  { value: 1200, label: '1200–1399' },
  { value: 1400, label: '1400–1599' },
  { value: 1600, label: '1600–1799' },
  { value: 1800, label: '1800–1999' },
  { value: 2000, label: '2000–2199' },
  { value: 2200, label: '2200–2499' },
  { value: 2500, label: '2500+' },
] as const;

export const SPEED_GROUPS = [
  { value: 'ultraBullet', label: 'UltraBullet' },
  { value: 'bullet', label: 'Bullet' },
  { value: 'blitz', label: 'Blitz' },
  { value: 'rapid', label: 'Rapid' },
  { value: 'classical', label: 'Classical' },
  { value: 'correspondence', label: 'Correspondence' },
] as const;

export type GameSpeed = (typeof SPEED_GROUPS)[number]['value'];
export type RatingGroup = (typeof RATING_GROUPS)[number]['value'];
export type GameCounts = { white: number; draws: number; black: number };
export type ExplorerMove = GameCounts & { uci: string; san: string; averageRating?: number };
export type ExplorerResponse = GameCounts & { moves: ExplorerMove[]; opening?: { eco?: string; name?: string } };
export type ExplorerFilters = { ratings: RatingGroup[]; speeds: GameSpeed[]; since: string; until: string };

export const ALL_RATINGS = RATING_GROUPS.map((group) => group.value) as RatingGroup[];
export const ALL_SPEEDS = SPEED_GROUPS.map((group) => group.value) as GameSpeed[];
export const DEFAULT_FILTERS: ExplorerFilters = {
  ratings: ALL_RATINGS,
  speeds: ALL_SPEEDS,
  since: '',
  until: '',
};

export function gameCount(counts: GameCounts): number {
  return counts.white + counts.draws + counts.black;
}

export function expectedScore(counts: GameCounts, side: 'white' | 'black'): number | null {
  const games = gameCount(counts);
  return games > 0 ? (counts[side] + counts.draws * 0.5) / games : null;
}

export function percentage(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function isCounts(value: unknown): value is GameCounts {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return ['white', 'draws', 'black'].every((key) => {
    const number = row[key];
    return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0;
  });
}

function validateResponse(value: unknown): ExplorerResponse {
  if (!isCounts(value) || typeof value !== 'object' || value === null) {
    throw new Error('Lichess returned an unexpected response.');
  }
  const response = value as Record<string, unknown>;
  if (!Array.isArray(response.moves)) throw new Error('Lichess response has no move list.');
  const moves = response.moves.map((candidate): ExplorerMove => {
    if (!isCounts(candidate) || typeof candidate !== 'object' || candidate === null) {
      throw new Error('Lichess returned an invalid move statistic.');
    }
    const row = candidate as Record<string, unknown>;
    if (typeof row.uci !== 'string' || typeof row.san !== 'string') {
      throw new Error('Lichess returned a move without valid UCI/SAN notation.');
    }
    return {
      uci: row.uci,
      san: row.san,
      white: (candidate as GameCounts).white,
      draws: (candidate as GameCounts).draws,
      black: (candidate as GameCounts).black,
      ...(typeof row.averageRating === 'number' ? { averageRating: row.averageRating } : {}),
    };
  });
  const rawOpening = response.opening;
  let opening: ExplorerResponse['opening'];
  if (typeof rawOpening === 'object' && rawOpening !== null) {
    const row = rawOpening as Record<string, unknown>;
    opening = {
      ...(typeof row.eco === 'string' ? { eco: row.eco } : {}),
      ...(typeof row.name === 'string' ? { name: row.name } : {}),
    };
  }
  return {
    white: (value as GameCounts).white,
    draws: (value as GameCounts).draws,
    black: (value as GameCounts).black,
    moves,
    ...(opening ? { opening } : {}),
  };
}

const cache = new Map<string, { savedAt: number; data: ExplorerResponse }>();
const CACHE_TTL_MS = 5 * 60 * 1000;
const MIN_REQUEST_GAP_MS = 1100;
let requestQueue: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;
let blockedUntil = 0;

function makeRequestUrl(fen: string, filters: ExplorerFilters): string {
  const params = new URLSearchParams({
    variant: 'racingKings',
    fen,
    moves: '30',
    topGames: '0',
    recentGames: '0',
  });
  if (filters.ratings.length > 0 && filters.ratings.length !== ALL_RATINGS.length) {
    params.set('ratings', [...filters.ratings].sort((a, b) => a - b).join(','));
  }
  if (filters.speeds.length > 0 && filters.speeds.length !== ALL_SPEEDS.length) {
    params.set('speeds', [...filters.speeds].sort().join(','));
  }
  if (filters.since) params.set('since', filters.since);
  if (filters.until) params.set('until', filters.until);
  return `${LICHESS_EXPLORER_URL}?${params.toString()}`;
}

/** Queue requests, cache identical lookups and back off after HTTP 429. */
export function fetchExplorer(fen: string, filters: ExplorerFilters): Promise<ExplorerResponse> {
  const url = makeRequestUrl(fen, filters);
  const cached = cache.get(url);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) return Promise.resolve(cached.data);

  const job = requestQueue.then(async () => {
    const queuedCache = cache.get(url);
    if (queuedCache && Date.now() - queuedCache.savedAt < CACHE_TTL_MS) return queuedCache.data;
    const cooldown = blockedUntil - Date.now();
    if (cooldown > 0) throw new Error(`Lichess cooldown: retry in ${Math.ceil(cooldown / 1000)} seconds.`);

    const delay = MIN_REQUEST_GAP_MS - (Date.now() - lastRequestAt);
    if (delay > 0) await new Promise((resolve) => window.setTimeout(resolve, delay));
    lastRequestAt = Date.now();

    let response: Response;
    try {
      response = await fetch(url, { headers: { Accept: 'application/json' } });
    } catch {
      throw new Error('Could not reach Lichess Explorer. Check your connection and retry.');
    }
    if (response.status === 429) {
      const header = Number(response.headers.get('Retry-After'));
      const waitMs = Number.isFinite(header) && header > 0 ? header * 1000 : 60_000;
      blockedUntil = Date.now() + Math.max(waitMs, 60_000);
      throw new Error('Lichess rate limit reached. Wait at least one minute before retrying.');
    }
    if (!response.ok) throw new Error(`Lichess Explorer returned HTTP ${response.status}.`);

    const data = validateResponse(await response.json());
    cache.set(url, { savedAt: Date.now(), data });
    return data;
  });
  requestQueue = job.catch(() => undefined);
  return job;
}
