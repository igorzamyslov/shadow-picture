/**
 * A solve that puts right by itself what a person could only put right by trying: another place for
 * the lamp where the first leaves some of the picture lit, more blocks where parts of the picture
 * got none, and another cut where a block came out that cannot be made. The same options always
 * give the same tries in the same order, and so the same blocks.
 */

import { type Mask } from './raster';
import { DEFAULT_PIECES, type SolveOptions, lampSpots, solve } from './solve';
import { type Assembly, type SolveReason, type Vec2 } from './types';

/** Numbers of blocks to try, beyond the usual, while parts of the picture have none. */
const MORE_BLOCKS = [0.75, 1] as const;
/** Other cuts to try. Of 96 usual layouts two dropped a block, and their next cuts did not. */
const OTHER_CUTS = 3;

function reason<C extends SolveReason['code']>(
  { reasons }: Assembly,
  code: C,
): Extract<SolveReason, { code: C }> | undefined {
  return reasons.find((r): r is Extract<SolveReason, { code: C }> => r.code === code);
}

const without = (a: Assembly): number => reason(a, 'parts-over-budget')?.droppedPieces ?? 0;
const broken = (a: Assembly): number => reason(a, 'pieces-broke-rules')?.pieces ?? 0;

/**
 * The first of `tries` with nothing left to put right, or the one with the least; on a tie the
 * better shadow, then the earlier.
 */
function leastOf(
  first: Assembly,
  left: (a: Assembly) => number,
  tries: readonly (() => Assembly)[],
): Assembly {
  let best = first;
  for (const attempt of tries) {
    if (left(best) === 0) break;
    const next = attempt();
    // Whatever it puts right, blocks for no shadow at all are no answer.
    if (next.status !== 'ok' && best.status === 'ok') continue;
    const [now, before] = [left(next), left(best)];
    const better = next.metrics.iouBeyondCluster > best.metrics.iouBeyondCluster;
    if (now < before || (now === before && better)) best = next;
  }
  return best;
}

/** Places tried for the lamp at most. Twice as many gained a tenth of a point on average. */
const LAMP_SPOTS = 5;
/** From this match on fewer places are tried: what is left to gain is a point or so. */
const FAIR_SPOT = 0.9;
const FAIR_SPOTS = 3;
/** A place that matches this well is taken at once: elsewhere the best is about a point better at most. */
const GOOD_SPOT = 0.97;

/** Whether a place with this result is good enough after so many tries. */
function settled(
  { status, metrics: { iouBeyondCluster: match } }: Assembly,
  tries: number,
): boolean {
  return status === 'ok' && (match >= GOOD_SPOT || (match >= FAIR_SPOT && tries >= FAIR_SPOTS));
}

/**
 * How much better another place must match than the likeliest one. A change of seed alone moves the
 * match by as much, and a lamp that moved for less would jump about as other settings change.
 */
const WORTH_MOVING = 0.003;
/** The cut the places are compared by. */
const TRIAL_SEED = 1;

const placedAt = (options: SolveOptions, { x, y }: Vec2): SolveOptions => ({
  ...options,
  autoLamp: false,
  scene: { ...options.scene, lamp: { ...options.scene.lamp, x, y } },
});

/** The place found last and what for: kept by the caller, it saves looking again while only the blocks change. */
export interface LampMemory {
  last?: { readonly asked: SolveOptions; readonly spot: Vec2 };
}

/** What the lamp's place is chosen from: all but how many blocks there are, and their cut. */
function sameQuestion(a: SolveOptions, b: SolveOptions): boolean {
  const same = (m?: Mask, n?: Mask): boolean => {
    if (!m || !n) return m === n;
    return m.width === n.width && m.height === n.height && m.data.every((v, i) => v === n.data[i]);
  };
  const rest = ({ target: _t, silhouette: _s, pieces: _p, seed: _c, ...o }: SolveOptions): string =>
    JSON.stringify(o);
  return rest(a) === rest(b) && same(a.target, b.target) && same(a.silhouette, b.silhouette);
}

/**
 * `options` with the lamp at the place its shadow matches best from, as solved there and not as
 * guessed from the picture. `result` is that solve, where it is the very one that was asked for.
 */
function atBestSpot(
  options: SolveOptions,
  run: typeof solve,
  spotsOf: typeof lampSpots,
  memory: LampMemory,
): { readonly placed: SolveOptions; readonly result?: Assembly } {
  const { last } = memory;
  if (last && sameQuestion(last.asked, options)) return { placed: placedAt(options, last.spot) };
  const trial = { ...options, pieces: DEFAULT_PIECES, seed: TRIAL_SEED };
  let first: Assembly | undefined;
  let best: { readonly spot: Vec2; readonly result: Assembly } | undefined;
  let tries = 0;
  for (const spot of spotsOf(options, LAMP_SPOTS)) {
    const result = run(placedAt(trial, spot));
    first ??= result;
    if (!best || matchesBetter(result, best.result, first)) best = { spot, result };
    if (settled(best.result, ++tries)) break;
  }
  // No place hides the bulb: the solve says so.
  if (!best) return { placed: options };
  memory.last = { asked: options, spot: best.spot };
  const asked = options.pieces === trial.pieces && options.seed === trial.seed;
  return { placed: placedAt(options, best.spot), ...(asked ? { result: best.result } : {}) };
}

/** Whether a place's result goes before the best so far: one that works, then the better match. */
function matchesBetter(next: Assembly, best: Assembly, first: Assembly): boolean {
  if (next.status !== best.status && (next.status === 'ok' || best.status === 'ok'))
    return next.status === 'ok';
  const over = best === first ? WORTH_MOVING : 0;
  return next.metrics.iouBeyondCluster > best.metrics.iouBeyondCluster + over;
}

/** `run` is the solver and `spotsOf` its guess at the lamp's places: stand-ins in the tests. */
export function solveWell(
  asked: SolveOptions,
  memory: LampMemory = {},
  run = solve,
  spotsOf = lampSpots,
): Assembly {
  const { placed: options, result } = asked.autoLamp
    ? atBestSpot(asked, run, spotsOf, memory)
    : { placed: asked };
  let used = options;
  let best = result ?? run(options);
  // Fewer blocks than usual were asked for: then it is the person's choice what is left out.
  if (options.pieces === DEFAULT_PIECES) {
    const made = new Map<Assembly, SolveOptions>();
    best = leastOf(
      best,
      without,
      MORE_BLOCKS.map((pieces) => (): Assembly => {
        const with_ = { ...options, pieces };
        const a = run(with_);
        made.set(a, with_);
        return a;
      }),
    );
    used = made.get(best) ?? options;
  }
  return leastOf(
    best,
    broken,
    Array.from({ length: OTHER_CUTS }, (_, i) => (): Assembly => {
      return run({ ...used, seed: options.seed + i + 1 });
    }),
  );
}
