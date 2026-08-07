/**
 * Shared geometry and assembly types.
 *
 * World coordinates are millimetres. The backboard ("wall") lies in the plane
 * `z = 0`, spanning `x ∈ [-width/2, width/2]` and `y ∈ [-height/2, height/2]`,
 * with `+y` up. Everything the viewer sees lives at `z > 0`, between the
 * backboard and the bulb.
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
 * Outer boundaries wind counter-clockwise (positive signed area), holes wind
 * clockwise.
 */
export type Ring = readonly Vec2[];

/** A region with one outer boundary and any number of holes. */
export interface Contour {
  readonly outer: Ring;
  readonly holes: readonly Ring[];
}

export interface WallExtents {
  readonly width: number;
  readonly height: number;
}

/**
 * The light. A real bulb is 25–60 mm across and its radius drives the whole
 * design, so it is never modelled as a point.
 */
export interface Bulb {
  readonly center: Vec3;
  /** Radius in mm. A 25 mm bulb has `radius = 12.5`. */
  readonly radius: number;
}

export interface SceneConfig {
  readonly wall: WallExtents;
  readonly bulb: Bulb;
  /** Usable depth in front of the board, in mm. Pieces are kept inside it. */
  readonly frameDepth: number;
  /** Shortest piece worth printing, in mm. */
  readonly minPieceHeight: number;
  /** Keep-out distance between any piece and the bulb's surface, in mm. */
  readonly bulbClearance: number;
}

/**
 * One printed piece: a solid standing on the board.
 *
 * This is the whole model in one type. A piece occupies `z ∈ [0, top]`, so it
 * blocks light across a *range* of heights and its shadow is the union of its
 * cross-section scaled from `m = 1` at the board up to `topMagnification` — a
 * radial sweep, not a single scaled copy. That sweep is what fills the seams
 * between neighbouring pieces, and it lets one piece do the work of several.
 *
 * Because scaling about the bulb axis preserves angles, a piece whose base is
 * an arc sector sweeps *exactly* an annular sector. That is why the target is
 * cut up in polar coordinates rather than into pebbles.
 *
 * Standing on the board means no pegs and no drilled holes: the build is N
 * solids glued to their outlines on a printed template.
 */
export interface Piece {
  readonly id: number;
  /** Cross-section where the piece meets the board, in world mm. */
  readonly base: Ring;
  /** Height of the top face above the board, in mm. */
  readonly top: number;
  /**
   * Top cross-section relative to the base: scaled about the base centroid by
   * `taper` and shifted by `lean`. `taper = 1`, `lean = (0,0)` is a straight
   * prism. Both exist for looks — a field of identical upright slabs reads as
   * machinery, and a lean also breaks the concentric rings the polar
   * decomposition would otherwise produce.
   */
  readonly taper: number;
  readonly lean: Vec2;
  /** `Lz / (Lz - top)` — how far this piece's shadow sweeps outward. */
  readonly topMagnification: number;
  /**
   * True when the piece exists only to fill the face-on silhouette and its
   * shadow lands inside already-dark area.
   */
  readonly decorative: boolean;
}

export interface AssemblyMetrics {
  /** Intersection-over-union of the soft shadow against the target. */
  readonly softIou: number;
  /** Fraction of target area that ends up at least half-shadowed. */
  readonly coverage: number;
  /** Fraction of at-least-half-shadowed area that lies inside the target. */
  readonly precision: number;
  /**
   * Mean illumination outside the target minus mean illumination inside it, in
   * `[0, 1]`. A blurred picture can score a fine IoU while being invisible;
   * this is what catches that.
   */
  readonly contrast: number;
  readonly pieceCount: number;
  readonly decorativeCount: number;
  /** Enclosed volume of all pieces, in mm³. */
  readonly volumeMm3: number;
  /**
   * Estimated filament actually used, in mm³ — walls plus sparse infill, not
   * the solid volume. Reporting the solid figure overstates a hollow print by
   * roughly five times and makes every result look unaffordable.
   */
  readonly filamentMm3: number;
  /** Radius of the bright disc around the bulb that cannot be shadowed. */
  readonly unshadeableRadius: number;
  /** Widest penumbra any piece produces, in mm on the wall. */
  readonly maxBlur: number;
  /**
   * How much the piece gives away, in `[0, 1]`: the overlap between the
   * footprints seen face-on and the shadow they cast. Low means you cannot read
   * the picture off the unlit object, which is the point of the whole exercise.
   */
  readonly tellTale: number;
  /** Fraction of `B` filled by piece footprints, or 1 when no `B` was given. */
  readonly silhouetteFill: number;
  /** Fraction of piece footprints lying inside `B`. 1 when no `B` was given. */
  readonly silhouetteContainment: number;
}

export interface Assembly {
  readonly scene: SceneConfig;
  readonly pieces: readonly Piece[];
  readonly metrics: AssemblyMetrics;
}
