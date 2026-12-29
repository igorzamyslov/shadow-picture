import { beforeEach, describe, expect, it } from 'vitest';
import { type LampMemory, solveWell } from './automatic';
import { createMask } from './raster';
import { defaultScene } from './scene';
import { type SolveOptions } from './solve';
import { type Assembly, type SolveReason, type Vec2 } from './types';

/** What the stand-in solver answers for a number of blocks and a cut, and what it was asked. */
let answer: (o: { pieces: number; seed: number }) => Partial<Assembly> = () => ({});
const asked: string[] = [];
const solver = (o: SolveOptions): Assembly => {
  asked.push(`${String(o.pieces)}/${String(o.seed)}`);
  return {
    scene: defaultScene(1, 400),
    status: 'ok',
    reasons: [],
    metrics: { iouBeyondCluster: 0.9 },
    ...answer(o),
  } as unknown as Assembly;
};

const ask = (over: Partial<SolveOptions> = {}): Assembly =>
  solveWell({ pieces: 0.5, seed: 1, ...over } as SolveOptions, {}, solver);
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

describe('a lamp that looks for its place', () => {
  /** Places by their x, and what the stand-in solver matches there. */
  let matches: readonly number[] = [];
  let failed: readonly number[] = [];
  /** How soft the softest part is there, in percent of the longer side, and how much filament it takes. */
  let soft: readonly number[] = [];
  let grams: readonly number[] = [];
  const tried: string[] = [];
  const target = createMask(4, 4);
  const options: SolveOptions = {
    scene: defaultScene(1, 400),
    target,
    pieces: 0.5,
    clusterSize: 0.55,
    seed: 1,
    autoLamp: true,
  };
  const spots = (_: SolveOptions, count: number): Vec2[] =>
    matches.slice(0, count).map((_m, x) => ({ x, y: 0 }));
  const run = (o: SolveOptions): Assembly => {
    const { x } = o.scene.lamp;
    expect(o.autoLamp).toBe(false);
    tried.push(`${String(x)}: ${String(o.pieces)}/${String(o.seed)}`);
    return {
      scene: o.scene,
      status: failed.includes(x) ? 'unsuitable' : 'ok',
      reasons: [],
      metrics: {
        iouBeyondCluster: matches[x],
        softestPartMm: 4 * (soft[x] ?? 4),
        filamentGrams: grams[x] ?? 100,
      },
    } as unknown as Assembly;
  };
  const place = (over: Partial<SolveOptions> = {}, memory: LampMemory = {}): number =>
    solveWell({ ...options, ...over }, memory, run, spots).scene.lamp.x;

  beforeEach(() => {
    tried.length = 0;
    failed = [];
    soft = [];
    grams = [];
  });

  it('tries no other where the first matches well, and solves no more than once', () => {
    matches = [0.97, 0.99];
    expect(place()).toBe(0);
    expect(tried).toEqual(['0: 0.5/1']);
  });

  it('looks on where a part of the picture is soft, however well it matches', () => {
    matches = [0.98, 0.975, 0.98];
    soft = [9, 4, 9];
    expect(place()).toBe(1);
    expect(tried).toHaveLength(2);
  });

  it('gives up a little of the match for a crisper softest part, and no more than a little', () => {
    matches = [0.95, 0.945, 0.94];
    soft = [9, 5, 9];
    expect(place()).toBe(1);
    matches = [0.95, 0.93, 0.94];
    expect(place()).toBe(0);
  });

  it('takes the lighter of two alike', () => {
    matches = [0.95, 0.95];
    grams = [1000, 600];
    expect(place()).toBe(1);
  });

  it('takes the best of three where the match is fair, of five where it is poor, and no more', () => {
    matches = [0.95, 0.965, 0.955, 0.99];
    expect(place()).toBe(1);
    expect(tried).toHaveLength(3);
    tried.length = 0;
    matches = [0.7, 0.71, 0.8, 0.75, 0.89, 0.99];
    expect(place()).toBe(4);
    expect(tried).toHaveLength(5);
  });

  it('stays at the likeliest place for a gain no larger than chance', () => {
    matches = [0.95, 0.952, 0.951];
    expect(place()).toBe(0);
    matches = [0.95, 0.954, 0.9545];
    expect(place()).toBe(2);
  });

  it('goes by whether it works before how well it matches', () => {
    matches = [0.98, 0.6, 0.99];
    failed = [0, 2];
    expect(place()).toBe(1);
  });

  it('does not move for the number of blocks or their cut, nor look again', () => {
    matches = [0.92, 0.965, 0.93];
    const memory: LampMemory = {};
    expect(place({ pieces: 0.8, seed: 4 }, memory)).toBe(1);
    expect(tried).toEqual(['0: 0.5/1', '1: 0.5/1', '2: 0.5/1', '1: 0.8/4']);
    tried.length = 0;
    // The worker gets a copy of the picture with every request.
    expect(place({ target: createMask(4, 4) }, memory)).toBe(1);
    expect(tried).toEqual(['1: 0.5/1']);
  });

  it('looks again for another picture, silhouette or lamp', () => {
    matches = [0.92, 0.965, 0.93];
    const other = createMask(4, 4);
    other.data[5] = 1;
    const scene = defaultScene(1, 500);
    for (const over of [{ target: other }, { silhouette: other }, { scene }]) {
      const memory: LampMemory = {};
      place({}, memory);
      tried.length = 0;
      place(over, memory);
      expect(tried).toHaveLength(3);
    }
  });

  it('leaves the lamp to the solver where no place hides the bulb', () => {
    matches = [];
    let asked: SolveOptions | undefined;
    solveWell(
      options,
      {},
      (o) => {
        asked = o;
        return { reasons: [], metrics: {} } as unknown as Assembly;
      },
      spots,
    );
    expect(asked).toEqual(options);
  });
});
