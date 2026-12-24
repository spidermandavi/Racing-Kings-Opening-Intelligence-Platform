import { RacingKings } from 'chessops/variant';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { makeSquare, parseSquare, parseUci } from 'chessops/util';
import type { Move, Piece, Square } from 'chessops/types';

export type RacingPosition = RacingKings;

export function createInitialPosition(): RacingPosition {
  return RacingKings.default();
}

export function positionFen(position: RacingPosition): string {
  return makeFen(position.toSetup());
}

export function fenForExplorer(position: RacingPosition): string {
  return positionFen(position);
}

export function getLegalDestinations(position: RacingPosition, from: string): string[] {
  if (position.outcome()) return [];
  const square = parseSquare(from);
  if (square === undefined) return [];
  return [...position.dests(square)].map(makeSquare);
}

export function getPieceAt(position: RacingPosition, squareName: string) {
  const square = parseSquare(squareName);
  return square === undefined ? undefined : position.board.get(square);
}

export function applyUciMove(position: RacingPosition, uci: string) {
  const move = parseUci(uci);
  if (!move || !('from' in move)) throw new Error(`Invalid move notation: ${uci}`);
  if (!position.isLegal(move as Move)) throw new Error(`Illegal Racing Kings move: ${uci}`);
  const san = makeSan(position, move);
  const next = position.clone();
  next.play(move);
  return { position: next, san, uci };
}

export function playSquares(position: RacingPosition, from: string, to: string) {
  if (parseSquare(from) === undefined || parseSquare(to) === undefined) {
    throw new Error('Invalid board square.');
  }
  return applyUciMove(position, `${from}${to}`);
}

export function getBoardSquares(position: RacingPosition) {
  const result: Array<{ name: string; file: string; rank: number; piece: Piece | undefined; dark: boolean }> = [];
  for (let rank = 7; rank >= 0; rank -= 1) {
    for (let file = 0; file < 8; file += 1) {
      const square = (rank * 8 + file) as Square;
      const name = makeSquare(square);
      result.push({
        name,
        file: name[0],
        rank: Number(name[1]),
        piece: position.board.get(square),
        dark: (rank + file) % 2 === 1,
      });
    }
  }
  return result;
}

export function formatUciVariation(position: RacingPosition, moves: string[]): string {
  let current = position.clone();
  const notation: string[] = [];
  for (const uci of moves) {
    const next = applyUciMove(current, uci);
    notation.push(next.san);
    current = next.position;
  }
  return notation.join(' ');
}
