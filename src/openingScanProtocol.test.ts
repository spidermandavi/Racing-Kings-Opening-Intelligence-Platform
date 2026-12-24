import { describe, expect, it } from 'vitest';
import { createInitialPosition, positionFen } from './racingKings';
import {
  makeScanFilterSignature,
  scanProgress,
  validateOpeningScanOptions,
} from './openingScanProtocol';

const rootFen = positionFen(createInitialPosition());

const baseOptions = {
  rootFen,
  rating: 'all',
  speed: 'all',
  since: '',
  until: '',
};

describe('opening scan input validation', () => {
  it('accepts a real Racing Kings starting position and applies bounded defaults', () => {
    const options = validateOpeningScanOptions(baseOptions);
    expect(options.rootFen).toBe(rootFen);
    expect(options.maxPositions).toBe(100);
    expect(options.maxPlies).toBe(8);
    expect(options.branchesPerPosition).toBe(6);
    expect(options.minFrequency).toBe(0.25);
  });

  it('accepts supported Lichess rating, speed and date filters', () => {
    const options = validateOpeningScanOptions({
      ...baseOptions,
      rating: 2200,
      speed: 'blitz',
      since: '2024-01',
      until: '2025-12',
      maxPositions: 250,
      maxPlies: 12,
      minGames: 25,
      minFrequency: 0.5,
    });
    expect(options.rating).toBe(2200);
    expect(options.speed).toBe('blitz');
    expect(options.since).toBe('2024-01');
    expect(options.until).toBe('2025-12');
  });

  it('rejects malformed or non-Racing Kings FEN values', () => {
    expect(() => validateOpeningScanOptions({ ...baseOptions, rootFen: 'not-a-fen' })).toThrow();
    expect(() => validateOpeningScanOptions({ ...baseOptions, rootFen: '8/8/8/8/8/8/8/8 w - - 0 1' })).toThrow();
  });

  it('rejects unsupported filters and invalid date ordering', () => {
    expect(() => validateOpeningScanOptions({ ...baseOptions, rating: 1700 })).toThrow(/rating bucket/i);
    expect(() => validateOpeningScanOptions({ ...baseOptions, speed: 'daily' })).toThrow(/time-control/i);
    expect(() => validateOpeningScanOptions({ ...baseOptions, since: '2025-12', until: '2025-01' })).toThrow(/later/i);
  });

  it('enforces explicit maximum scan budgets', () => {
    expect(() => validateOpeningScanOptions({ ...baseOptions, maxPositions: 501 })).toThrow(/maxPositions/i);
    expect(() => validateOpeningScanOptions({ ...baseOptions, maxPlies: 17 })).toThrow(/maxPlies/i);
    expect(() => validateOpeningScanOptions({ ...baseOptions, branchesPerPosition: 9 })).toThrow(/branchesPerPosition/i);
    expect(() => validateOpeningScanOptions({ ...baseOptions, minFrequency: 101 })).toThrow(/frequency/i);
  });
});

describe('scan identity and progress', () => {
  it('creates stable filter signatures for the same research slice', () => {
    const options = validateOpeningScanOptions({ ...baseOptions, rating: 2000, speed: 'rapid' });
    expect(makeScanFilterSignature(options)).toBe(
      'racingKings|rating=2000|speed=rapid|since=all|until=all',
    );
  });

  it('caps unfinished progress below 100 until the worker confirms completion', () => {
    expect(scanProgress(0, 100, false)).toBe(0);
    expect(scanProgress(50, 100, false)).toBe(50);
    expect(scanProgress(100, 100, false)).toBe(99);
    expect(scanProgress(3, 100, true)).toBe(100);
  });
});
