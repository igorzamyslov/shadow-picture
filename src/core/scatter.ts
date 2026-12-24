/**
 * Scatter mode (spec §5 + amendments): a loose cluster of chips round the lamp
 * that throws the picture as one solid shadow.
 *
 * Only the outermost piece on each ray has to draw — its top on the cone casts
 * exactly to the outline. So the solve is a set cover of the outline's bins by
 * rim chips sitting at r ≈ ρ·b (constant magnification), then a seam pass so
 * neighbouring chips overlap in angle, then chips for later runs (strays), and
 * finally low interior chips that only add to the look.
 */

import { CAPPED_MEDIAN, type ChipSize } from './chips';
import { type Budget, Cluster, type ScatterOptions } from './cluster';
import { coverRim, coverSeams } from './cover';
import { fillCluster } from './fill';
import { type Heightfield } from './heightfield';
import { type Rng } from './random';
import { type Field, type GridSpec, type Mask } from './raster';
import { repairShadow } from './repair';
import { MAX_BLOCKS } from './sizes';
import { dropStrays, missedForBudget, placeStrays, strayCap } from './strays';
import {
  type DroppedFeature,
  type Piece,
  type PieceLimit,
  type PolarProfile,
  type Scene,
} from './types';

export interface ScatterResult {
  readonly pieces: Piece[];
  /** Max runs on any ray; the stride of the per-(bin, run) arrays below. */
  readonly runStride: number;
  /** Pieces whose top touches the cone on the bin-centre ray, per (bin, run). */
  readonly coverage: Int32Array;
  /** (bin, run) pairs the rim cover gave up on. */
  readonly infeasible: Uint8Array;
  readonly infeasibleBins: number;
  readonly droppedFeatures: DroppedFeature[];
  /** Stray chips given up because the piece budget was spent on larger parts. */
  readonly straysOverBudget: number;
  /** Pieces the final rule check left out; expected to be 0. */
  readonly ruleDrops: number;
  readonly notes: string[];
  /** Pixels the repair pass simulated, as a multiple of the board's. */
  readonly repairBoards: number;
  /** The repair pass's simulation of the final pieces, when it ran. */
  readonly shadow?: {
    readonly hf: Heightfield;
    /** The pieces on the field's own grid; `hf` itself unless that is finer. */
    readonly view: Heightfield;
    readonly field: Field;
    readonly mmPerPx: number;
    readonly samples: number;
  };
}

/** Few↔many maps onto the spec's 35–55 band, widened a little either side. */
export function pieceBudget(pieces: number): number {
  const p = Math.min(1, Math.max(0, pieces));
  return Math.round(30 + 30 * p);
}

/**
 * How many of a budget's pieces may be strays. A picture of many separate
 * parts wants one chip or more for each, without end (a 20 mm checkerboard
 * asked for over 200); past this the rim, which draws the main shape, and the
 * fill would be crowded out.
 */
function strayBudget(budget: number): number {
  return Math.floor(budget / 2);
}

/** Chips the repair pass may add on top of the budget. */
const REPAIR_MAX_ADDS = 6;

/**
 * The dial's budget for chips of the usual size, raised by as many as it
 * takes to fill the same places where the printer keeps them smaller.
 */
function budgetFor(pieces: number, chip: ChipSize, strayChip: ChipSize): Budget {
  const base = pieceBudget(pieces);
  return {
    total: Math.min(MAX_BLOCKS, Math.round((base * (chip.perChip + strayChip.perChip)) / 2)),
    strays: Math.floor(Math.min(MAX_BLOCKS / 2, strayBudget(base) * strayChip.perChip)),
  };
}

/** Blocks as large as the bed allows that fill a cluster, over its area in squares of their median length; from few to many. */
const PACKED_FEW = 1.8;
const PACKED_MANY = 2.4;

/**
 * About how many blocks a cluster of radius `radiusMm` takes on this printer
 * where the bed, not the cluster, sets their size.
 */
export function blocksToFill(radiusMm: number, pieces: number, limit: PieceLimit): number {
  const median = CAPPED_MEDIAN * Math.min(limit.width, limit.depth);
  const packed = PACKED_FEW + (PACKED_MANY - PACKED_FEW) * Math.min(1, Math.max(0, pieces));
  return packed * Math.PI * (radiusMm / median) ** 2;
}

/**
 * Solve scatter mode. `grid`/`target` are the solver raster and the filtered
 * target the profile was built from.
 */
export function solveScatter(
  scene: Scene,
  grid: GridSpec,
  target: Mask,
  profile: PolarProfile,
  options: ScatterOptions,
  rng: Rng,
): ScatterResult {
  const s = new Cluster(scene, grid, target, profile, options, rng);
  const allowed = budgetFor(options.pieces, s.chip, s.strayChip);
  const budget = allowed.total;
  // Strays first: a later run is a thin band the stray chips must hug, and
  // where it starts next to the main run (the bird's wing) the rim chips of
  // that run, placed first, took the only room there was. The rim cover is
  // the more flexible of the two — it can stagger in depth round a stray.
  placeStrays(s, strayCap(s, allowed));
  const before = s.placed.length;
  coverRim(s);
  const rim = s.placed.length - before;
  // The rim takes what it needs: without it there is no main shape.
  dropStrays(s, s.placed.length - budget);
  // Nor may its seams push it over a budget separate parts were given up for.
  coverSeams(
    s,
    s.overBudget.length > 0 ? budget : Math.max(budget, Math.round(rim * 1.25) + before),
  );
  // Chunkier rim and stray chips, near-touching their neighbours, before the
  // fill packs the holes that are left.
  s.growAll();
  fillCluster(s, budget);
  // Once the holes are spent, a last round of growth closes what is left to
  // the 1–3 mm near-touching gaps of photo 1.
  s.growAll();
  // A picture that already spent the budget gets no chips on top of it, and
  // none goes over the most there may be.
  const spare = Math.round((REPAIR_MAX_ADDS * budget) / pieceBudget(options.pieces));
  const maxAdds = Math.min(
    MAX_BLOCKS - s.placed.length,
    s.overBudget.length > 0 ? budget - s.placed.length : spare,
  );
  const ledger = options.repair ? repairShadow(s, options.repair, maxAdds) : null;
  const ruleDrops = s.dropRuleBreakers();
  if (ruleDrops > 0)
    s.notes.push(`${String(ruleDrops)} chips broke a build rule and were left out`);
  s.reportDropped();
  const straysOverBudget = missedForBudget(s);
  if (straysOverBudget > 0) {
    s.notes.push(
      `${String(straysOverBudget)} chips for the smallest separate parts were left out to stay within ${String(budget)} pieces`,
    );
  }
  let infeasibleBins = 0;
  for (const v of s.infeasible) infeasibleBins += v;
  if (infeasibleBins > 0)
    s.notes.push(`${String(infeasibleBins)} outline bins could not be covered`);
  if (s.repairs > 0)
    s.notes.push(
      `repair pass: ${String(s.repairs)} fixes where the simulated shadow left the picture lit`,
    );
  if (s.sticks > 0) {
    s.notes.push(
      `${String(s.sticks)} slim chips pointing at the lamp close gaps nothing else fitted`,
    );
  }
  return {
    pieces: s.placed.map((p) => p.piece),
    runStride: s.runStride,
    coverage: s.coverage,
    infeasible: s.infeasible,
    infeasibleBins,
    droppedFeatures: s.dropped,
    straysOverBudget,
    ruleDrops,
    notes: s.notes,
    repairBoards: ledger ? ledger.workPx / (ledger.grid.width * ledger.grid.height) : 0,
    // The ledger's shadow is of the pieces before the check.
    ...(ledger && options.repair && ruleDrops === 0
      ? {
          shadow: {
            hf: ledger.hf,
            view: ledger.view,
            field: ledger.field,
            mmPerPx: options.repair.mmPerPx,
            samples: options.repair.samples,
          },
        }
      : {}),
  };
}
