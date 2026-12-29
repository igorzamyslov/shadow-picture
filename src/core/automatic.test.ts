import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type SolveOptions } from './solve';
import { type Assembly, type SolveReason } from './types';

/** What the stand-in solver answers for a number of blocks and a cut, and what it was asked. */
let answer: (o: { pieces: number; seed: number }) => Partial<Assembly> = () => ({});
const asked: string[] = [];
vi.mock('./solve', () => ({
  DEFAULT_PIECES: 0.5,
  solve: (o: SolveOptions): Assembly => {
    asked.push(`${String(o.pieces)}/${String(o.seed)}`);
    return {
      status: 'ok',
      reasons: [],
      metrics: { iouBeyondCluster: 0.9 },
      ...answer(o),
    } as unknown as Assembly;
  },
}));
const { solveWell } = await import('./automatic');

const ask = (over: Partial<SolveOptions> = {}): Assembly =>
  solveWell({ pieces: 0.5, seed: 1, ...over } as SolveOptions);
const broke = (pieces: number): SolveReason => ({ code: 'pieces-broke-rules', pieces });
const missing = (droppedPieces: number): SolveReason => ({
  code: 'parts-over-budget',
  droppedPieces,
  keptPieces: 40,
});

describe('a solve that puts itself right', () => {
  beforeEach(() => {
    asked.length = 0;
  });

  it('solves once where nothing is wrong', () => {
    answer = () => ({});
    ask();
    expect(asked).toEqual(['0.5/1']);
  });

  it('cuts again until no block is left out, and no further', () => {
    answer = ({ seed }) => ({ reasons: seed < 3 ? [broke(1)] : [] });
    expect(ask().reasons).toEqual([]);
    expect(asked).toEqual(['0.5/1', '0.5/2', '0.5/3']);
  });

  it('takes the cut with the fewest left out where every one leaves some, then the better shadow', () => {
    answer = ({ seed }) => ({
      reasons: [broke(seed === 1 ? 3 : 2)],
      metrics: { iouBeyondCluster: seed === 3 ? 0.95 : 0.9 } as Assembly['metrics'],
    });
    const a = ask();
    expect(asked).toHaveLength(4);
    expect(a.reasons).toEqual([broke(2)]);
    expect(a.metrics.iouBeyondCluster).toBe(0.95);
  });

  it('adds blocks where parts of the picture have none, and cuts those again', () => {
    answer = ({ pieces, seed }) => ({
      reasons: pieces < 0.75 ? [missing(4)] : seed === 1 ? [broke(1)] : [],
    });
    expect(ask().reasons).toEqual([]);
    expect(asked).toEqual(['0.5/1', '0.75/1', '0.75/2']);
  });

  it('leaves a number of blocks the person chose alone', () => {
    answer = () => ({ reasons: [missing(4)] });
    expect(ask({ pieces: 0.2 }).reasons).toEqual([missing(4)]);
    expect(asked).toEqual(['0.2/1']);
  });

  it('does not take a failed solve for one that lacks a block', () => {
    answer = ({ seed }) =>
      seed === 1 ? { reasons: [broke(1)] } : { reasons: [], status: 'unsuitable' };
    expect(ask().status).toBe('ok');
  });
});
