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

import { fillSilhouette, fitSilhouette } from './fill';
import {
  area as ringArea,
  centroid as ringCentroid,
  decimate,
  perimeter as ringPerimeter,
  smooth,
} from './polygon';
import { type Sector, decomposePolar, sectorRing, segmentsForArc } from './polar';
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
import { type Assembly, type Piece, type Ring, type SceneConfig, type Vec2 } from './types';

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
/**
 * Lean, in millimetres of sideways drift at the top.
 *
 * Bounded by the gap rather than by the stone's height. Expressed as a
 * fraction of height it looked good in isolation and made tall neighbours
 * cross at the top: the gap is opened at the base, and a lean spends all of it
 * again further up.
 */
const MAX_LEAN_FRACTION_OF_GAP = 0.35;
/** Smallest top cross-section relative to the base. Taper never causes a clash. */
const MIN_TAPER = 0.7;
/** How far abstraction may thin a stone from the chunk size toward a blade. */
const MAX_SLENDERNESS = 0.55;
/** Radial noise when rounding a stone, as a fraction of its own thickness. */
const PEBBLE_ROUGHNESS = 0.12;
/** Per-stone variation in size, as a fraction. Breaks up concentric rings. */
const SIZE_JITTER = 0.4;
/** Stone size at mid detail, in mm. The detail dial scales this. */
const BASE_CHUNK_MM = 22;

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
 * Round a sector into a stone.
 *
 * Noise first, on the coarse ring, then Chaikin twice, then decimate. The order
 * matters: perturbing after smoothing displaces vertices that are a fraction of
 * a millimetre apart by a couple of millimetres each, which makes the outline
 * self-intersect and the exported mesh unclosable. Perturbing the handful of
 * coarse vertices first and letting the smoothing carry it through gives a
 * gentle waviness instead.
 *
 * Left as raw arc sectors the pieces read as machined blades, and a field of
 * them reads as a turbine. A few percent of area is lost to the rounding, which
 * blur covers.
 */
function pebbleise(ring: Ring, axis: Vec2, amplitudeMm: number, rng: () => number): Ring {
  const noisy =
    amplitudeMm <= 0
      ? ring
      : ring.map((p) => {
          const dx = p.x - axis.x;
          const dy = p.y - axis.y;
          const r = Math.hypot(dx, dy);
          if (r < 1e-6) return p;
          // Inward only. An outward bulge exceeds the radius the neighbouring
          // stone's clearance was computed from, and the two intersect.
          const offset = -rng() * amplitudeMm;
          return { x: axis.x + (dx / r) * (r + offset), y: axis.y + (dy / r) * (r + offset) };
        });
  return decimate(smooth(noisy, 2), 0.35);
}

/**
 * Build the stones that cover one sector.
 *
 * The base always starts at the sector's inner radius — at the board a piece
 * casts its own footprint, so that is where its shadow begins. What is free is
 * how thick the base is, and the magnification follows: a base ending at
 * `r0 + t` must rise to `m = r1/(r0 + t)` to sweep out to `r1`.
 *
 * Thickness is the real dial, not magnification. Parameterising it the other
 * way round does not work: for a run `[r0, r1]` the reachable magnification is
 * capped at `r1/r0`, so asking for a fixed `m` leaves most sectors demanding a
 * negative thickness.
 *
 * Crucially the thickness is also bounded *below*, near the chunk size. Letting
 * the optimiser have its way produces a base a few millimetres thick and fifty
 * tall — maximum reach for minimum material, and a blade. One arc per sector
 * then arranges every blade around the bulb and the object reads as a turbine
 * rather than a scatter of stones. So a long run is covered by several chunky
 * stones stepping outward instead of one thin fin spanning it, which is both
 * better looking and closer to what the reference pieces actually are.
 */
function piecesForSector(
  scene: SceneConfig,
  sector: Sector,
  nextId: number,
  abstraction: number,
  band: { min: number; max: number },
  gapMm: number,
  minFeatureMm: number,
  chunkMm: number,
  rng: () => number,
): Piece[] {
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const span = sector.thetaEnd - sector.thetaStart;
  const out: Piece[] = [];
  let inner = Math.max(0, sector.innerRadius);
  let guard = 0;

  while (sector.outerRadius - inner >= minFeatureMm && guard++ < 12) {
    const remaining = sector.outerRadius - inner;
    // At the faithful end a single stone covers the whole run and lies almost
    // flat; abstraction shrinks it toward the chunk size, so the run gets
    // covered by several taller stones stepping outward. Never thinner than
    // that, or they become blades again.
    const target = chunkMm * (1 - MAX_SLENDERNESS * abstraction);
    const wanted =
      (remaining * (1 - abstraction) + target * abstraction) *
      (1 + (rng() * 2 - 1) * SIZE_JITTER * abstraction);
    const thickness = Math.max(minFeatureMm, Math.min(remaining, wanted));
    const outer = inner + thickness;

    const ceiling = Math.max(
      1,
      Math.min(band.max, magnificationAt(scene.bulb.center.z, maxHeightAtRadius(scene, inner))),
    );
    let m = Math.min(ceiling, sector.outerRadius / outer);
    m = Math.max(1, 1 + (m - 1) * (1 - HEIGHT_JITTER * rng()));
    const reach = Math.min(sector.outerRadius, m * outer);
    const top = Math.max(scene.minPieceHeight, heightForMagnification(scene.bulb.center.z, m));

    // Split the arc into stones of about the chunk size, so a wide sector far
    // from the axis becomes several rather than one long curved wall.
    const midRadius = Math.max(minFeatureMm, inner + thickness / 2);
    const arc = midRadius * span;
    const count = Math.max(1, Math.round(arc / chunkMm));
    const step = span / count;
    const gapRadians = Math.min(gapMm / Math.max(minFeatureMm, outer), step / 3);
    for (let k = 0; k < count; k++) {
      const a0 = sector.thetaStart + k * step + gapRadians / 2;
      const a1 = sector.thetaStart + (k + 1) * step - gapRadians / 2;
      if (a1 - a0 <= 1e-4) continue;
      // Amplitude follows the stone's own thickness, not its radius: a fixed
      // fraction of radius is larger than a thin stone is thick, and pushes the
      // inner arc through the outer one.
      const base = pebbleise(
        sectorRing(axis, inner, outer, a0, a1, segmentsForArc(outer, a1 - a0, 4)),
        axis,
        Math.min(PEBBLE_ROUGHNESS * thickness, 1.5),
        rng,
      );
      if (ringArea(base) < minFeatureMm * minFeatureMm) continue;
      const mid = (a0 + a1) / 2;
      const leanAmount = (rng() * 2 - 1) * MAX_LEAN_FRACTION_OF_GAP * gapMm;
      out.push({
        id: nextId + out.length,
        base,
        top,
        taper: 1 - (1 - MIN_TAPER) * rng(),
        lean: { x: -Math.sin(mid) * leanAmount, y: Math.cos(mid) * leanAmount },
        topMagnification: magnificationAt(scene.bulb.center.z, top),
        decorative: false,
      });
    }
    if (reach <= inner + 1e-6) break;
    inner = reach;
  }
  return out;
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
  // Detail sets the stone size directly: bigger stones, fewer of them.
  const chunkMm = BASE_CHUNK_MM * (3 - 2.4 * d);
  const pieces: Piece[] = [];
  let droppedSectors = 0;
  for (const sector of sectors) {
    const made = piecesForSector(
      scene, sector, pieces.length, a, band, gapMm, minFeatureMm, chunkMm, rng,
    );
    if (made.length === 0) droppedSectors++;
    for (const piece of made) pieces.push(piece);
  }

  // Spend the slack: stones whose sweep lands inside already-dark area cost the
  // picture nothing, so they can go wherever the silhouette wants them. The
  // structural stones cannot move — see fill.ts — so this is the whole of what
  // `B` can be given.
  let projectedSilhouette: Mask | null = null;
  if (silhouette && pieces.length > 0) {
    projectedSilhouette = fitSilhouette(grid, silhouette, pieces);
    const decorative = fillSilhouette(
      {
        scene,
        grid,
        target,
        silhouette: projectedSilhouette,
        existing: pieces,
        stoneMm: chunkMm,
        gapMm,
        minFeatureMm,
        maxMagnification: band.max,
      },
      rng,
    );
    for (const piece of decorative) pieces.push(piece);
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
        silhouetteFill: projectedSilhouette
          ? silhouetteFillFraction(grid, pieces, projectedSilhouette)
          : 1,
        silhouetteContainment: projectedSilhouette
          ? silhouetteContainment(grid, pieces, projectedSilhouette)
          : 1,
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
