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
  /**
   * Usable depth for tiles, in mm from the backboard. Tile mid-planes are kept
   * inside `[minStandoff, min(frameDepth, bulb.center.z) - clearance]`.
   */
  readonly frameDepth: number;
  /** Shortest allowed standoff, so tiles never sit flat against the board. */
  readonly minStandoff: number;
  /** Keep-out distance between any tile and the bulb's surface, in mm. */
  readonly bulbClearance: number;
}

/**
 * One printed piece.
 *
 * `outline` is the tile's own shape in world xy, already positioned where the
 * tile physically sits (not where its shadow lands). `z` is the mid-plane
 * height; the prism spans `z ± thickness/2`.
 */
export interface Tile {
  readonly id: number;
  readonly outline: Ring;
  readonly z: number;
  readonly thickness: number;
  /** `bulb.center.z / (bulb.center.z - z)`, cached — see `magnificationAt`. */
  readonly magnification: number;
  /**
   * True when this tile exists only to fill the face-on silhouette `B` and its
   * shadow falls inside already-shadowed area. Useful for reporting and for
   * letting the user drop them.
   */
  readonly decorative: boolean;
}

/**
 * The peg holding a tile off the backboard.
 *
 * It runs perpendicular to the board, so it prints as part of the tile with no
 * support and pushes straight into a drilled hole. A peg aimed at the bulb
 * would project to a single point and cast no shadow at all, but it cannot be
 * printed in one piece with its tile — so instead the peg's shadow is
 * simulated honestly, and its anchor is placed where that shadow does least
 * harm (see `chooseAnchor`). The resulting radial spokes are the same ones
 * visible in the reference pieces.
 */
export interface Standoff {
  readonly tileId: number;
  /** Where the peg meets the board. Directly below the tile anchor. */
  readonly wallPoint: Vec2;
  /** Exposed length, from the board surface to the back of the tile, in mm. */
  readonly length: number;
  readonly diameter: number;
  /** Extra length buried in the backboard hole, in mm. */
  readonly insertDepth: number;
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
  readonly tileCount: number;
  readonly decorativeCount: number;
  /** Total printed volume of tiles and rods, in mm³. */
  readonly volumeMm3: number;
  /** Radius of the bright disc around the bulb that cannot be shadowed. */
  readonly unshadeableRadius: number;
  /** Widest penumbra any tile produces, in mm on the wall. */
  readonly maxBlur: number;
  /** Fraction of `B` filled by tile footprints, or 1 when no `B` was given. */
  readonly silhouetteFill: number;
}

export interface Assembly {
  readonly scene: SceneConfig;
  readonly tiles: readonly Tile[];
  readonly standoffs: readonly Standoff[];
  readonly metrics: AssemblyMetrics;
}
