/**
 * A solve that puts right by itself what a person could only put right by trying: another place for
 * the lamp where the first leaves some of the picture lit, more blocks where parts of the picture
 * got none, and another cut where a block came out that cannot be made. The same options always
 * give the same tries in the same order, and so the same blocks.
 */

import { offAxis } from './mosaic';
import { type Mask } from './raster';
import { longSide } from './scale';
import { DEFAULT_PIECES, type SolveOptions, type Try, placedAt, solve, worthTrying } from './solve';
import { type Assembly, type SolveReason } from './types';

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

/** Places tried for the lamp at most, for each way to fit a silhouette. */
const LAMP_SPOTS = 5;
const SILHOUETTE_SPOTS = 4;

/**
 * What a point of the match, a hundredth of the picture, weighs against. A person looks at the
 * softest part of the picture first (`softestPart`): that it fades over 3 % more of the picture's
 * longer side is as bad as a point.
 */
const POINTS_PER_SOFTNESS = 0.3;
/** The lamp at the edge of a silhouette that is alike left and right looks like a mistake; in its middle, like a design. */
const POINTS_OFF_AXIS = 0.3;
/** A tenth less filament is worth a tenth of a point: it decides only between equals. */
const POINTS_PER_FILAMENT = 1;

/** How soft the softest part of the picture is, in percent of its longer side. */
const softness = ({ metrics, scene }: Assembly): number =>
  (100 * metrics.softestPartMm) / longSide(scene.board);

/** What a result is worth to the person who looks at it, in points of the match. */
export function worth(a: Assembly, silhouette?: Mask): number {
  const { iouBeyondCluster, filamentGrams } = a.metrics;
  return (
    100 * iouBeyondCluster -
    POINTS_PER_SOFTNESS * softness(a) -
    (silhouette && a.placement ? POINTS_OFF_AXIS * offAxis(silhouette, a.placement.anchor) : 0) -
    POINTS_PER_FILAMENT * Math.log(Math.max(1, filamentGrams))
  );
}

/** A result with this match, and a softest part no softer than this, is taken at once. */
const GOOD = { match: 0.97, softness: 4.5 };
/** And one with these after three tries: what is left to gain is a point or so. */
const FAIR = { match: 0.96, softness: 5.5, tries: 3 };

/** Whether a result is good enough after so many tries. */
function settled(a: Assembly, tries: number): boolean {
  const { iouBeyondCluster: match } = a.metrics;
  const as = (least: typeof GOOD): boolean => match >= least.match && softness(a) <= least.softness;
  return a.status === 'ok' && (as(GOOD) || (tries >= FAIR.tries && as(FAIR)));
}

/**
 * How much better than the likeliest place another must be, in points. A change of seed alone moves
 * the match by as much, and a lamp that moved for less would jump about as other settings change.
 */
const WORTH_MOVING = 0.3;
/** The cut the places are compared by. */
const TRIAL_SEED = 1;

/** What was found best last and for what: kept by the caller, it saves looking again while only the blocks change. */
export interface LampMemory {
  last?: { readonly asked: SolveOptions; readonly spot: Try };
}

/** What the choice is made from: all but how many blocks there are, and their cut. */
function sameQuestion(a: SolveOptions, b: SolveOptions): boolean {
  const same = (m?: Mask, n?: Mask): boolean => {
    if (!m || !n) return m === n;
    return m.width === n.width && m.height === n.height && m.data.every((v, i) => v === n.data[i]);
  };
  const rest = ({ target: _t, silhouette: _s, pieces: _p, seed: _c, ...o }: SolveOptions): string =>
    JSON.stringify(o);
  return rest(a) === rest(b) && same(a.target, b.target) && same(a.silhouette, b.silhouette);
}

interface Tried {
  readonly spot: Try;
  readonly result: Assembly;
}

/**
 * `options` with what is left open, the lamp's place or how a silhouette is fitted round it, as
 * the best result has it: as solved, not as guessed from the picture. `result` is that solve, where
 * it is the very one that was asked for.
 */
function atBestSpot(
  options: SolveOptions,
  run: typeof solve,
  triesOf: typeof worthTrying,
  memory: LampMemory,
): { readonly placed: SolveOptions; readonly result?: Assembly } {
  const { last } = memory;
  if (last && sameQuestion(last.asked, options)) return { placed: placedAt(options, last.spot) };
  const trial = { ...options, pieces: DEFAULT_PIECES, seed: TRIAL_SEED };
  const { silhouette, autoLamp } = options;
  const made: Tried[] = [];
  const attempt = (spot: Try): Tried => {
    const { x, y, weighsEdge } = spot;
    const before = made.find(
      ({ spot: s }) => s.x === x && s.y === y && s.weighsEdge === weighsEdge,
    );
    if (before) return before;
    const tried = { spot, result: run(placedAt(trial, spot)) };
    made.push(tried);
    return tried;
  };
  const pick = (tries: readonly Try[], margin: number): Tried | undefined => {
    let first: Tried | undefined;
    let best: Tried | undefined;
    for (const [i, spot] of tries.entries()) {
      const next = attempt(spot);
      first ??= next;
      const over = best === first ? margin : 0;
      if (!best || isBetter(next.result, best.result, over, silhouette)) best = next;
      if (settled(best.result, i + 1)) break;
    }
    return best;
  };
  const count = silhouette ? SILHOUETTE_SPOTS : LAMP_SPOTS;
  let best = pick(triesOf(options, count), autoLamp ? WORTH_MOVING : 0);
  // No place hides the bulb: the solve says so.
  if (!best) return { placed: options };
  // The silhouette stands as it will for a person who holds the lamp here.
  if (autoLamp && silhouette) best = pick(triesOf(placedAt(options, best.spot), count), 0) ?? best;
  memory.last = { asked: options, spot: best.spot };
  const asked = options.pieces === trial.pieces && options.seed === trial.seed;
  return { placed: placedAt(options, best.spot), ...(asked ? { result: best.result } : {}) };
}

/** Whether a result goes before the best so far: one that works, then the one worth more. */
function isBetter(next: Assembly, best: Assembly, over: number, silhouette?: Mask): boolean {
  if (next.status !== best.status && (next.status === 'ok' || best.status === 'ok'))
    return next.status === 'ok';
  return worth(next, silhouette) > worth(best, silhouette) + over;
}

/** `run` is the solver and `triesOf` its guess at what is worth trying: stand-ins in the tests. */
export function solveWell(
  asked: SolveOptions,
  memory: LampMemory = {},
  run = solve,
  triesOf = worthTrying,
): Assembly {
  const open = asked.autoLamp || (asked.silhouette && !asked.silhouetteLamp);
  const { placed: options, result } = open
    ? atBestSpot(asked, run, triesOf, memory)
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
