import { parseFen } from 'chessops/fen';
import { RacingKings } from 'chessops/variant';
import type { Square } from 'chessops/types';

export const SCAN_RATING_BUCKETS = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500] as const;
export const SCAN_SPEED_GROUPS = [
  'ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence',
] as const;

export type ScanRatingBucket = typeof SCAN_RATING_BUCKETS[number] | 'all';
export type ScanSpeedGroup = typeof SCAN_SPEED_GROUPS[number] | 'all';

export type OpeningScanOptions = {
  rootFen: string;
  rating: ScanRatingBucket;
  speed: ScanSpeedGroup;
  since: string;
  until: string;
  maxPositions: number;
  maxPlies: number;
  minGames: number;
  minFrequency: number;
  branchesPerPosition: number;
};

export type OpeningScanJob = {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress_percent: number;
  processed_positions: number;
  results_count: number;
  max_positions: number;
  request: OpeningScanOptions;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  lease_until: string | null;
  available_at: string;
};

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const FEN_PATTERN = /^[pnbrqkPNBRQK1-8/]+\s+[wb]\s+(?:-|[KQkq]{1,4})\s+(?:-|[a-h][36])(?:\s+\d+\s+\d+)?$/;

export function isScanRating(value: unknown): value is ScanRatingBucket {
  return value === 'all' || (typeof value === 'number' && SCAN_RATING_BUCKETS.includes(value as ScanRatingBucket & number));
}

export function isScanSpeed(value: unknown): value is ScanSpeedGroup {
  return value === 'all' || (typeof value === 'string' && SCAN_SPEED_GROUPS.includes(value as ScanSpeedGroup & string));
}

export function validateOpeningScanOptions(value: unknown): OpeningScanOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Opening scan settings are invalid.');
  }
  const input = value as Record<string, unknown>;
  if (typeof input.rootFen !== 'string' || input.rootFen.length > 200 || !FEN_PATTERN.test(input.rootFen.trim())) {
    throw new Error('The starting Racing Kings FEN is invalid.');
  }
  const parsedFen = parseFen(input.rootFen.trim());
  if (parsedFen.isErr) throw new Error('The starting Racing Kings FEN could not be parsed.');
  const parsedPosition = RacingKings.fromSetup(parsedFen.value);
  if (parsedPosition.isErr) throw new Error('The starting FEN is not a legal Racing Kings position.');
  let whiteKings = 0;
  let blackKings = 0;
  for (let square = 0; square < 64; square += 1) {
    const piece = parsedPosition.value.board.get(square as Square);
    if (!piece) continue;
    if (piece.role === 'pawn') throw new Error('Racing Kings positions cannot contain pawns.');
    if (piece.role === 'king') {
      if (piece.color === 'white') whiteKings += 1;
      else blackKings += 1;
    }
  }
  if (whiteKings !== 1 || blackKings !== 1) {
    throw new Error('A Racing Kings position must contain exactly one king per side.');
  }
  if (parsedPosition.value.outcome()) {
    throw new Error('The starting Racing Kings position is already finished.');
  }
  if (!isScanRating(input.rating)) throw new Error('Choose a supported rating bucket.');
  if (!isScanSpeed(input.speed)) throw new Error('Choose a supported time-control group.');
  const since = typeof input.since === 'string' ? input.since : '';
  const until = typeof input.until === 'string' ? input.until : '';
  if (since && !MONTH_PATTERN.test(since)) throw new Error('The start month must use YYYY-MM.');
  if (until && !MONTH_PATTERN.test(until)) throw new Error('The end month must use YYYY-MM.');
  if (since && until && since > until) throw new Error('The start month must not be later than the end month.');

  const numberSetting = (key: string, fallback: number, min: number, max: number) => {
    const raw = input[key] === undefined ? fallback : Number(input[key]);
    if (!Number.isInteger(raw) || raw < min || raw > max) {
      throw new Error(`${key} must be a whole number from ${min} to ${max}.`);
    }
    return raw;
  };
  const frequency = input.minFrequency === undefined ? 0.25 : Number(input.minFrequency);
  if (!Number.isFinite(frequency) || frequency < 0 || frequency > 100) {
    throw new Error('Minimum move frequency must be between 0 and 100%.');
  }

  return {
    rootFen: input.rootFen.trim(),
    rating: input.rating,
    speed: input.speed,
    since,
    until,
    maxPositions: numberSetting('maxPositions', 100, 10, 500),
    maxPlies: numberSetting('maxPlies', 8, 1, 16),
    minGames: numberSetting('minGames', 10, 1, 100000),
    minFrequency: frequency,
    branchesPerPosition: numberSetting('branchesPerPosition', 6, 1, 8),
  };
}

export function makeScanFilterSignature(options: OpeningScanOptions): string {
  return [
    'racingKings',
    `rating=${options.rating}`,
    `speed=${options.speed}`,
    `since=${options.since || 'all'}`,
    `until=${options.until || 'all'}`,
  ].join('|');
}

export function scanProgress(processed: number, maximum: number, complete: boolean): number {
  if (complete) return 100;
  if (maximum <= 0) return 0;
  return Math.min(99, Math.max(0, Math.floor((processed / maximum) * 100)));
}
