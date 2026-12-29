/**
 * A solve that puts right by itself what a person could only put right by trying: more blocks where
 * parts of the picture got none, and another cut where a block came out that cannot be made. The
 * same options always give the same tries in the same order, and so the same blocks.
 */

import { DEFAULT_PIECES, type SolveOptions, solve } from './solve';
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

/** `run` is the solver: a stand-in in the tests. */
export function solveWell(options: SolveOptions, run = solve): Assembly {
  let used = options;
  let best = run(options);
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
