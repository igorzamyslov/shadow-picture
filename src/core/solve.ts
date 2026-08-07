/**
 * The solver: turn a target picture into solid pieces standing on a board.
 *
 * Magnification is the whole design space, and it turns out to be the
 * faithful↔abstract axis the eye cares about:
 *
 *   m → 1    a flat plate cut to the picture's own shape. Cheap, perfectly
 *            sharp, and it gives the entire game away — the object *is* the
 *            picture.
 *   m high   a small footprint near the bulb throwing a large shadow. The
 *            object tells you nothing, and you pay in material and in blur.
 *
 * So one dial drives abstraction, material and sharpness together, capped by
 * the blur the bulb imposes. Everything else here is constraint satisfaction
 * around that choice.
 *
 * The decomposition is polar (see `polar.ts`): one piece per merged annular
 * sector, which makes radial coverage seamless and the piece count minimal.
 */

import { area as ringArea, centroid as ringCentroid, perimeter as ringPerimeter } from './polygon';
import { type Sector, decomposePolar, sectorMidAngle, sectorRing, segmentsForArc } from './polar';
import {
  type GridSpec,
  type Mask,
  countTrue,
  createMask,
  rasterizeRing,
} from './raster';
import { mulberry32 } from './random';
import {
  DEFAULT_BLUR_BUDGET_MM,
  heightForMagnification,
  magnificationAt,
  magnificationBand,
  maxHeightAtRadius,
  penumbraRadius,
  radiusFromAxis,
  unshadeableRadius,
} from './scene';
import { footprintMask, renderSoftShadow, shadowMetrics, tellTaleScore } from './shadow';
import { type Assembly, type Piece, type SceneConfig, type Vec2 } from './types';

export interface SolveOptions {
  readonly scene: SceneConfig;
  readonly grid: GridSpec;
  readonly target: Mask;
  /** Optional face-on silhouette to fill with extra pieces. */
  readonly silhouette?: Mask;
  /**
   * Piece size, `0`–`1`. Low gives few wide arcs, high gives many narrow ones.
   * Drives the angular sampling and how hard neighbouring runs are merged.
   */
  readonly detail?: number;
  /**
   * Faithful (`0`) to abstract (`1`): where in the usable magnification band to
   * aim. See the note at the top of this file.
   */
  readonly abstraction?: number;
  readonly blurBudgetMm?: number;
  /** Visible separation between neighbouring pieces, in mm. */
  readonly gapMm?: number;
  /** Thinnest wall the printer can manage, in mm. */
  readonly minFeatureMm?: number;
  readonly seed?: number;
}

export const DEFAULT_DETAIL = 0.35;
export const DEFAULT_ABSTRACTION = 0.65;
export const DEFAULT_GAP_MM = 1.5;
export const DEFAULT_MIN_FEATURE_MM = 2.5;

/**
 * How far each piece's magnification may wander from the dial, as a fraction of
 * the band. Without it every sector lands at the same height and the cluster
 * reads as a set of concentric rings.
 */
const HEIGHT_JITTER = 0.35;
/** Lean, as a fraction of a piece's height, at full abstraction. */
const MAX_LEAN = 0.18;
/** Top cross-section relative to the base, at full abstraction. */
const MIN_TAPER = 0.72;

/** Extrusion wall thickness assumed when estimating filament, in mm. */
const WALL_MM = 0.86;
/** Sparse infill fraction assumed when estimating filament. */
const INFILL = 0.15;

/**
 * Filament actually extruded, in mm³.
 *
 * Slicers print a couple of perimeters and a sparse core, so a 470 cm³ solid is
 * nowhere near 470 cm³ of filament. Reporting enclosed volume made every result
 * look unaffordable.
 */
function filamentFor(pieces: readonly Piece[]): number {
  let total = 0;
  for (const piece of pieces) {
    const a = ringArea(piece.base);
    const p = ringPerimeter(piece.base);
    const h = Math.max(piece.top, 0.1);
    const walls = p * WALL_MM * h;
    const skins = 4 * a * WALL_MM;
    const core = Math.max(0, a - p * WALL_MM) * h * INFILL;
    total += Math.min(a * h, walls + skins + core);
  }
  return total;
}

function volumeFor(pieces: readonly Piece[]): number {
  let total = 0;
  for (const piece of pieces) {
    // A tapered prism, by the prismatoid rule.
    const a = ringArea(piece.base);
    const top = a * piece.taper * piece.taper;
    const mid = a * ((1 + piece.taper) / 2) ** 2;
    total += (piece.top / 6) * (a + 4 * mid + top);
  }
  return total;
}

/**
 * Build the piece that covers one sector.
 *
 * The base always starts at the sector's inner radius — at the board a piece
 * casts its own footprint, so that is where its shadow begins and there is no
 * choice about it. What *is* free is how thick the base is, and the
 * magnification follows: a base ending at `r0 + t` must rise to
 * `m = r1/(r0 + t)` to sweep out to `r1`.
 *
 * Thickness is therefore the real dial, not magnification. Parameterising it
 * the other way round does not work: for a run `[r0, r1]` the reachable
 * magnification is capped at `r1/r0`, so asking for a fixed `m` leaves most
 * sectors demanding a negative thickness.
 *
 *   thickness = r1 - r0   a flat plate covering the whole run, m = 1
 *   thickness → minimum   a thin tall fin near the run's inner edge
 */
function pieceForSector(
  scene: SceneConfig,
  sector: Sector,
  id: number,
  abstraction: number,
  band: { min: number; max: number },
  gapMm: number,
  minFeatureMm: number,
  rng: () => number,
): Piece | null {
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const r0 = Math.max(0, sector.innerRadius);
  const r1 = sector.outerRadius;
  const runLength = r1 - r0;
  if (runLength < minFeatureMm) return null;

  // Blur budget, frame depth, and the bulb overhead near the axis all cap how
  // high this piece may rise.
  const ceiling = Math.max(
    1,
    Math.min(band.max, magnificationAt(scene.bulb.center.z, maxHeightAtRadius(scene, r0))),
  );
  // What the dial asks for, as a base thickness.
  const wantedThickness = runLength * (1 - abstraction) + minFeatureMm * abstraction;
  let m = Math.min(ceiling, r1 / (r0 + Math.max(minFeatureMm, wantedThickness)));
  // Jitter downward only. Applying it to the thickness instead would be undone
  // by the ceiling clamp whenever the ceiling binds — which it does for every
  // sector of a target that surrounds the bulb, leaving all pieces one height.
  m = 1 + (m - 1) * (1 - HEIGHT_JITTER * abstraction * rng());
  m = Math.max(1, m);
  const thickness = Math.max(minFeatureMm, Math.min(runLength, r1 / m - r0));
  const top = Math.max(scene.minPieceHeight, heightForMagnification(scene.bulb.center.z, m));

  // Open the angular gap in millimetres rather than radians, so wide arcs and
  // narrow ones are separated by the same visible amount. Measured at the
  // base's *outer* edge: the gap projects outward along with everything else,
  // so measuring it further in multiplies it into a wide bright spoke on the
  // wall. Capped at a third of the sector so a narrow one is not erased.
  const span = sector.thetaEnd - sector.thetaStart;
  const gapRadians = Math.min(gapMm / Math.max(minFeatureMm, r0 + thickness), span / 3);
  const thetaStart = sector.thetaStart + gapRadians / 2;
  const thetaEnd = sector.thetaEnd - gapRadians / 2;
  if (thetaEnd - thetaStart <= 1e-4) return null;

  const outer = r0 + thickness;
  const base = sectorRing(
    axis,
    r0,
    outer,
    thetaStart,
    thetaEnd,
    segmentsForArc(outer, thetaEnd - thetaStart),
  );
  if (ringArea(base) < minFeatureMm * minFeatureMm) return null;

  // Lean and taper are cosmetic, and deliberately tangential: leaning along the
  // radius would move where the shadow lands, leaning across it does not.
  const mid = sectorMidAngle(sector);
  const leanAmount = (rng() * 2 - 1) * MAX_LEAN * abstraction * top;
  return {
    id,
    base,
    top,
    taper: 1 - (1 - MIN_TAPER) * abstraction * rng(),
    lean: { x: -Math.sin(mid) * leanAmount, y: Math.cos(mid) * leanAmount },
    topMagnification: magnificationAt(scene.bulb.center.z, top),
    decorative: false,
  };
}

export interface SolveResult {
  readonly assembly: Assembly;
  /** Sectors that produced no printable piece. */
  readonly droppedSectors: number;
}

export function solve(options: SolveOptions): SolveResult {
  const {
    scene,
    grid,
    target,
    silhouette,
    detail = DEFAULT_DETAIL,
    abstraction = DEFAULT_ABSTRACTION,
    blurBudgetMm = DEFAULT_BLUR_BUDGET_MM,
    gapMm = DEFAULT_GAP_MM,
    minFeatureMm = DEFAULT_MIN_FEATURE_MM,
  } = options;
  const rng = mulberry32(options.seed ?? 1);
  const axis: Vec2 = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const band = magnificationBand(scene, blurBudgetMm);

  // Detail drives both how finely the outline is followed and how readily
  // neighbouring runs merge; one dial, because they are the same choice.
  const d = Math.min(1, Math.max(0, detail));
  const sectors = decomposePolar(grid, target, axis, {
    angularBins: Math.round(48 + 200 * d),
    radialQuantMm: 14 - 11 * d,
    maxSectorRadians: Math.PI / (2.5 + 12 * d),
    minRunMm: Math.max(minFeatureMm, 4),
  });

  const a = Math.min(1, Math.max(0, abstraction));
  const pieces: Piece[] = [];
  let droppedSectors = 0;
  for (const sector of sectors) {
    const piece = pieceForSector(scene, sector, pieces.length, a, band, gapMm, minFeatureMm, rng);
    if (piece) pieces.push(piece);
    else droppedSectors++;
  }

  const shadow = renderSoftShadow(grid, scene, pieces);
  const metrics = shadowMetrics(shadow, target);
  const maxBlur = pieces.reduce(
    (worst, piece) => Math.max(worst, 2 * penumbraRadius(scene.bulb.radius, piece.topMagnification)),
    0,
  );

  return {
    assembly: {
      scene,
      pieces,
      metrics: {
        ...metrics,
        pieceCount: pieces.length,
        decorativeCount: pieces.filter((p) => p.decorative).length,
        volumeMm3: volumeFor(pieces),
        filamentMm3: filamentFor(pieces),
        unshadeableRadius: unshadeableRadius(scene),
        maxBlur,
        tellTale: tellTaleScore(grid, pieces, shadow),
        silhouetteFill: silhouette ? silhouetteFillFraction(grid, pieces, silhouette) : 1,
        silhouetteContainment: silhouette ? silhouetteContainment(grid, pieces, silhouette) : 1,
      },
    },
    droppedSectors,
  };
}

/** Fraction of a silhouette that piece footprints cover. */
export function silhouetteFillFraction(
  grid: GridSpec,
  pieces: readonly Piece[],
  silhouette: Mask,
): number {
  const wanted = countTrue(silhouette);
  if (wanted === 0) return 1;
  const prints = footprintMask(grid, pieces);
  let hit = 0;
  for (let i = 0; i < silhouette.data.length; i++) {
    if (silhouette.data[i] === 1 && prints.data[i] === 1) hit++;
  }
  return hit / wanted;
}

/** Fraction of piece footprint area lying inside a silhouette. */
export function silhouetteContainment(
  grid: GridSpec,
  pieces: readonly Piece[],
  silhouette: Mask,
): number {
  const prints = footprintMask(grid, pieces);
  let total = 0;
  let inside = 0;
  for (let i = 0; i < prints.data.length; i++) {
    if (prints.data[i] !== 1) continue;
    total++;
    if (silhouette.data[i] === 1) inside++;
  }
  return total === 0 ? 1 : inside / total;
}

/** Bounding circle of the whole cluster, for framing the 3D view. */
export function clusterExtent(pieces: readonly Piece[]): { center: Vec2; radius: number } {
  if (pieces.length === 0) return { center: { x: 0, y: 0 }, radius: 1 };
  let sx = 0;
  let sy = 0;
  for (const piece of pieces) {
    const c = ringCentroid(piece.base);
    sx += c.x;
    sy += c.y;
  }
  const center = { x: sx / pieces.length, y: sy / pieces.length };
  let radius = 1;
  for (const piece of pieces) {
    for (const p of piece.base) {
      radius = Math.max(radius, Math.hypot(p.x - center.x, p.y - center.y));
    }
  }
  return { center, radius };
}

/** Where a piece sits relative to the bulb. Used by the placement template. */
export function pieceAnchor(scene: SceneConfig, piece: Piece): { radius: number; angle: number } {
  const c = ringCentroid(piece.base);
  return {
    radius: radiusFromAxis(scene.bulb, c),
    angle: Math.atan2(c.y - scene.bulb.center.y, c.x - scene.bulb.center.x),
  };
}

/** Rasterise the footprints. Used by tests and the placement template. */
export function footprints(grid: GridSpec, pieces: readonly Piece[]): Mask {
  const mask = createMask(grid.width, grid.height);
  for (const piece of pieces) rasterizeRing(grid, piece.base, mask);
  return mask;
}
