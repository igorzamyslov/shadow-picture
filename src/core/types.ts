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
  /**
   * Mosaic only: share of B (outside the socket disc) under a tile, and the
   * share within half a gap of one — B covered except its gaps.
   */
  readonly mosaicCoverage?: { readonly tiled: number; readonly exceptGaps: number };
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
