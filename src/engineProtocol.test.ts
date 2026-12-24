import { describe, expect, it } from 'vitest';
import {
  evaluationBarPercent,
  formatEngineScore,
  parseUciInfo,
  positionCacheKey,
} from './engineProtocol';

describe('Fairy-Stockfish UCI score normalization', () => {
  it('keeps a White-root score positive for White', () => {
    const line = parseUciInfo('info depth 14 score cp 125 nodes 55000 time 420 pv b1c3 b8c6', 'white');
    expect(line?.score).toEqual({ kind: 'cp', whiteValue: 125 });
    expect(line?.moves).toEqual(['b1c3', 'b8c6']);
  });

  it('flips a Black-root score into the White-positive convention', () => {
    const line = parseUciInfo('info depth 18 score cp 87 nodes 85000 time 900 pv b8c6 b1c3', 'black');
    expect(line?.score).toEqual({ kind: 'cp', whiteValue: -87 });
  });

  it('normalizes mate scores and retains bounds', () => {
    const line = parseUciInfo('info depth 20 score mate 4 lowerbound multipv 2 pv b8c6 b1c3', 'black');
    expect(line?.score).toEqual({ kind: 'mate', whiteValue: -4, bound: 'lowerbound' });
    expect(line?.multipv).toBe(2);
  });

  it('does not parse incomplete or non-info lines as PVs', () => {
    expect(parseUciInfo('bestmove e2e4', 'white')).toBeNull();
    expect(parseUciInfo('info depth 10 nodes 1000 pv b1c3', 'white')).toBeNull();
  });
});

describe('engine score presentation', () => {
  it('formats the normalized evaluation consistently', () => {
    expect(formatEngineScore({ kind: 'cp', whiteValue: 125 })).toBe('+1.25 engine cp');
    expect(formatEngineScore({ kind: 'cp', whiteValue: -50 })).toBe('−0.50 engine cp');
    expect(formatEngineScore({ kind: 'mate', whiteValue: 3 })).toBe('White mates in 3');
    expect(formatEngineScore({ kind: 'mate', whiteValue: -2 })).toBe('Black mates in 2');
  });

  it('bounds the visual evaluation bar without treating it as win probability', () => {
    expect(evaluationBarPercent({ kind: 'cp', whiteValue: 0 })).toBe(50);
    expect(evaluationBarPercent({ kind: 'cp', whiteValue: 1000 })).toBe(100);
    expect(evaluationBarPercent({ kind: 'cp', whiteValue: -1000 })).toBe(0);
  });
});

describe('Racing Kings position cache keys', () => {
  it('ignores only the FEN move counters', () => {
    expect(positionCacheKey('8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1'))
      .toBe(positionCacheKey('8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 12 7'));
    expect(positionCacheKey('8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1'))
      .not.toBe(positionCacheKey('8/8/8/8/8/8/krbnNBRK/qrbnNBRQ b - - 0 1'));
  });
});
