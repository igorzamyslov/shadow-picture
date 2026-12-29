/**
 * Shared geometry and assembly types.
 *
 * World coordinates are millimetres. The board lies in the plane `z = 0`,
 * spanning `x ∈ [-width/2, width/2]` and `y ∈ [-height/2, height/2]`, with `+y`
 * up. The lamp stands on its axis through a hole in the board; every piece
 * stands on the board at `z ≥ 0`.
 */

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * A closed polyline. The closing edge from the last vertex back to the first
 * is implicit — do not repeat the first vertex at the end.
 *
 * Outer boundaries wind counter-clockwise (positive signed area).
 */
export type Ring = readonly Vec2[];

export interface BoardExtents {
  readonly width: number;
  readonly height: number;
}

/**
 * The lamp: a bulb whose axis is normal to the board at `(x, y)`.
 *
 * The emitter is an ellipsoid, not a point and not the whole glass. Its axial
 * extent matters ~R/Lz times more than its lateral one, so both are kept.
 */
export interface Lamp {
  readonly x: number;
  readonly y: number;
  /** Emitter centre above the board, `Lz`. */
  readonly heightMm: number;
  /** Glass envelope; used only for keep-out. */
  readonly glassDiameterMm: number;
  readonly emitterLateralMm: number;
  readonly emitterAxialMm: number;
  /**
   * No block inside this radius of the axis: the hole and its collar, or the
   * fitting on a wall or ceiling. Default `SOCKET_KEEP_OUT_MM`.
   */
  readonly socketRadiusMm?: number;
}

export interface Scene {
  readonly board: BoardExtents;
  readonly lamp: Lamp;
}

/**
 * A tilted plane capping a piece's top: `z = z0 + gx·x + gy·y` in world
 * coordinates. `null` means no cap — the top is the pure cone.
 */
export type TopPlane = {
  readonly z0: number;
  readonly gx: number;
  readonly gy: number;
} | null;

export type PieceRole = 'rim' | 'inner' | 'stray' | 'tile';

/**
 * One printed piece: a z-graph prism standing on the board.
 *
 * Its top is `h = max(minHeightMm, min(cone, plane, glassClear))` over the
 * footprint (see `cone.ts`), so the footprint, the plane and the scene's
 * profile are all an exporter needs to rebuild the exact solid.
 */
export interface Piece {
  readonly id: number;
  /** Convex or simple polygon, counter-clockwise, world mm. */
  readonly footprint: Ring;
  readonly role: PieceRole;
  readonly plane: TopPlane;
  readonly minHeightMm: number;
}

export interface Run {
  /** Inner radius of a dark run on a ray from the lamp axis. */
  readonly a: number;
  /** Outer radius. The cone on this run reaches the board exactly here. */
  readonly b: number;
}

/**
 * The target in polar form about the lamp axis: per angular bin, the dark runs
 * along the ray through the bin centre, innermost first.
 */
export interface PolarProfile {
  readonly bins: number;
  /** Lamp axis the profile is taken about. */
  readonly center: Vec2;
  readonly runs: readonly (readonly Run[])[];
}

export interface DroppedFeature {
  /** 1-based run index on the ray (2 = first run beyond the main one). */
  readonly run: number;
  readonly bins: number;
  readonly uncoveredBins: number;
  readonly reason: string;
}

export interface SolveReport {
  readonly infeasibleBins: number;
  /** The (bin, run) pairs behind `infeasibleBins`, for overlays and tests. */
  readonly infeasible?: readonly { readonly bin: number; readonly run: number }[];
  readonly droppedFeatures: readonly DroppedFeature[];
  /** Set when the picture is too small round the lamp to solve at all. */
  readonly lampGate?: { readonly scaleNeeded: number };
  /** Mosaic only: share (0–1) of the silhouette's area lying outside the target. */
  readonly silhouetteOverhang?: number;
  /** Mosaic only: how large the silhouette came out, mm. */
  readonly silhouetteMm?: { readonly width: number; readonly height: number };
  /**
   * Mosaic only: share of B (outside the socket disc) under a tile, and the
   * share within half a gap of one — B covered except its gaps.
   */
  readonly mosaicCoverage?: { readonly tiled: number; readonly exceptGaps: number };
  /**
   * Scatter only: what the repair pass simulated, as a multiple of the whole
   * board. Bounded, and the same on every machine, unlike seconds.
   */
  readonly repairBoards?: number;
  readonly notes: readonly string[];
}

export interface RunCoverage {
  /** 1-based run index. */
  readonly run: number;
  /** Bins on which this run exists. */
  readonly bins: number;
  /** Of those, bins the solver covered with a piece on the cone. */
  readonly binsCovered: number;
  /** Target area of this run scored by the simulation, mm². */
  readonly targetMm2: number;
  /** Fraction of that area the simulated shadow darkens (≥ 50 %). */
  readonly darkFraction: number;
}

export interface Metrics {
  /** Headline: lit target area beyond the cluster zone, mm². */
  readonly litBeyondClusterMm2: number;
  /** Headline: the same as a percentage of the target beyond the cluster. */
  readonly litBeyondClusterPct: number;
  readonly runCoverage: readonly RunCoverage[];
  /** |R_shadow(θ) − b(θ)| over first-run bins, mm. */
  readonly outlineErrorMeanMm: number;
  readonly outlineErrorP95Mm: number;
  /** Width over which the shadow fades at the picture's outline (`softness.ts`), mm: mean, and what nine tenths of it stay under. */
  readonly edgeSoftnessMm: number;
  readonly edgeSoftnessP90Mm: number;
  /** The same in the softest part of the picture (`softestPart`), mm. */
  readonly softestPartMm: number;
  /** Dark area outside the target, as a fraction of the target beyond the cluster. */
  readonly spill: number;
  readonly iouBeyondCluster: number;
  readonly coverageBeyondCluster: number;
  /** Lit fraction of the target inside the cluster zone. Expected; reported. */
  readonly innerLeak: number;
  readonly pieces: number;
  readonly tallestMm: number;
  readonly volumeMm3: number;
  /** Printed filament estimate (walls + sparse infill), mm³. */
  readonly filamentMm3: number;
  readonly filamentGrams: number;
  readonly infeasibleBins: number;
  readonly droppedFeatures: number;
}

export type SolveMode = 'scatter' | 'mosaic';

/**
 * Whether the result is worth showing as a picture.
 *  - `ok`: the shadow draws the picture; the metrics mean what they say.
 *  - `unsuitable`: this picture, lamp or silhouette cannot work as given;
 *    `reasons` says why. The pieces, if any, are still the best attempt.
 *  - `not-scorable`: the cluster stands on (nearly) the whole picture, so
 *    there is no shadow left to judge and the shares in the metrics are empty.
 */
export type SolveStatus = 'ok' | 'unsuitable' | 'not-scorable';

/**
 * Why a result is poor, or what was given up for it, with the numbers a fix
 * needs. Ordered most decisive first. A result can be `ok` and still carry
 * reasons (a few stray chips dropped, say). Wording is the caller's.
 */
export type SolveReason =
  /** The whole board is dark: there is no outline to draw. */
  | { readonly code: 'picture-all-dark' }
  /** No dark part is wide enough to hide the glass. Radii about the best spot. */
  | {
      readonly code: 'no-lamp-room';
      readonly widestRadiusMm: number;
      readonly neededRadiusMm: number;
    }
  /** No ray from the lamp meets anything dark (a hand-placed lamp off the picture). */
  | { readonly code: 'lamp-off-picture' }
  /** The outline is so near the lamp that blocks crowd the glass; enlarge by `scaleNeeded`. */
  | { readonly code: 'picture-too-small'; readonly scaleNeeded: number }
  /**
   * The lamp stands so high that blocks tall enough to reach the outline
   * would be too slender to stand or, over a picture long and narrow, that
   * its shadow spreads past the near edges. The range is where this picture
   * works.
   */
  | {
      readonly code: 'lamp-too-high';
      readonly heightMm: number;
      readonly minHeightMm: number;
      readonly maxHeightMm: number;
    }
  /**
   * The lamp stands so low that no block under it is tall enough to reach the
   * outline from a usual cluster; from `minHeightMm` on there is one.
   */
  | { readonly code: 'lamp-too-low'; readonly heightMm: number; readonly minHeightMm: number }
  /**
   * The picture is a line rather than an area (a ring, a bar): at its widest
   * `widthMm`, where one reaching as far wants `minWidthMm`.
   */
  | { readonly code: 'picture-too-thin'; readonly widthMm: number; readonly minWidthMm: number }
  /**
   * Blocks tall enough for this lamp do not fit the printer, so the cluster
   * was spread wider than asked for or part of the outline is out of reach.
   * Either number alone, a lamp no higher or a printer no lower, answers it.
   */
  | {
      readonly code: 'printer-too-low';
      readonly bedHeightMm: number;
      readonly neededBedHeightMm: number;
      readonly maxLampHeightMm: number;
    }
  /** Share of the picture finer than this lamp can draw, and the finest width it can. */
  | { readonly code: 'detail-too-fine'; readonly lostShare: number; readonly minWidthMm: number }
  /** Separate parts got no block: the piece budget was spent on larger ones. */
  | {
      readonly code: 'parts-over-budget';
      readonly droppedPieces: number;
      readonly keptPieces: number;
    }
  /**
   * On this printer the design takes about `blocks`, more than the
   * `maxBlocks` one may have, so it was made more compact or thinned out
   * (scatter) or not made (mosaic: no pieces). A printer that takes blocks
   * `neededPieceMm` long and wide needs no more than the most.
   */
  | {
      readonly code: 'too-many-blocks';
      readonly blocks: number;
      readonly maxBlocks: number;
      readonly neededPieceMm: number;
    }
  /** Pieces that broke a build rule in the final check and were left out. */
  | { readonly code: 'pieces-broke-rules'; readonly pieces: number }
  /**
   * Mosaic: the silhouette is too thin where the lamp must stand to clear the
   * glass and stay inside the picture. `scaleNeeded` enlarges the board.
   */
  | {
      readonly code: 'silhouette-too-thin';
      readonly depthMm: number;
      readonly neededMm: number;
      readonly scaleNeeded: number;
    }
  /**
   * Mosaic: the person's largest size for the silhouette, `maxMm`, cannot be kept, as the bulb needs
   * one of `leastMm`, or was kept and the shadow matches less well than it might. Without the limit
   * it would be about `freeMm`.
   */
  | {
      readonly code: 'silhouette-held-small';
      readonly maxMm: number;
      readonly leastMm?: number;
      readonly freeMm: number;
    }
  /** Mosaic: share of the silhouette outside the picture (or off the board). */
  | { readonly code: 'silhouette-overhang'; readonly share: number }
  /**
   * Mosaic: in this share of the directions the silhouette ends close to the
   * lamp, and light gets past it there or between its parts (letters, islands, a crescent).
   */
  | { readonly code: 'silhouette-open'; readonly openShare: number }
  /** The cluster hides all but `visibleShare` of the picture, so nothing can be scored. */
  | { readonly code: 'cluster-covers-picture'; readonly visibleShare: number }
  /**
   * `failed`: most of the picture stays lit (or most of the shadow misses it),
   * and the status says so too. `weak`: the picture can be made out, but nobody
   * would call it well drawn; the status is still `ok`. The reasons before it
   * say why.
   */
  | {
      readonly code: 'poor-match';
      readonly severity?: 'weak' | 'failed';
      readonly litShare: number;
      readonly iou: number;
    };

/**
 * The largest block a printer can make, mm: the bed as the caller wants it
 * used (less any brim or margin) and the height. Blocks are printed as they
 * stand on the board, never turned, so `width` limits their extent along the
 * board's x and `depth` along its y.
 */
export interface PieceLimit {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/** The simulated shadow the metrics were scored on. */
export interface AssemblyShadow {
  /** Share of the emitter hidden from each board pixel, top row first; covers the whole board. */
  readonly field: { readonly width: number; readonly height: number; readonly data: Float32Array };
  readonly mmPerPx: number;
  /** Emitter samples it was averaged over. */
  readonly samples: number;
}

/**
 * Mosaic: where the silhouette B went. Image point `anchor` (continuous pixel
 * coordinates of the silhouette image, y down) sits on the lamp axis `lamp`,
 * and one image pixel is `mmPerPx` on the board. B is never rotated.
 */
export interface SilhouettePlacement {
  readonly lamp: Vec2;
  readonly anchor: Vec2;
  readonly mmPerPx: number;
}

export interface Assembly {
  readonly scene: Scene;
  readonly pieces: readonly Piece[];
  readonly mode: SolveMode;
  readonly metrics: Metrics;
  readonly report: SolveReport;
  readonly status: SolveStatus;
  /** Empty only when `status` is `ok` (which may carry some too). */
  readonly reasons: readonly SolveReason[];
  /** The field behind `metrics`; absent when there was nothing to simulate. */
  readonly shadow?: AssemblyShadow;
  /**
   * The (filtered, merged) profile the pieces were cut against. Needed to
   * evaluate any piece's top surface, so exporters and viewers must keep it.
   */
  readonly profile: PolarProfile;
  /** Cluster size ρ the assembly was solved at (mosaic: B's achieved median ρ). */
  readonly clusterSize: number;
  /** Mosaic only: how the silhouette was placed, e.g. to overlay it. */
  readonly placement?: SilhouettePlacement;
}
