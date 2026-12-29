/**
 * Mosaic mode (spec §6): the cluster *is* a second picture B, tiled.
 *
 * Photos 3–6 are the definition: a heart or a Death Star of low tiles round the
 * lamp, hairline gaps, a lit interior, and only the tiles on B's outline doing
 * the drawing. The construction is the scatter one with B as the cluster: the
 * outermost tile on every ray from the lamp has its top on the cone, so it
 * casts exactly to the picture's outline; everything inside is low relief,
 * always under the cone, so it can never spill.
 *
 * Steps: fit B into the picture (scale, offset, and optionally the lamp), cut
 * it into tiles (`tiling.ts`), then give every tile a top.
 */

import { coneHeight, footprintSamples, pieceTopHeight, planeHeight } from './cone';
import { bounds, boundsOverlap, centroid, inradius, isConvex, ringDistance } from './polygon';
import {
  binAngle,
  boardEdgeDistance,
  buildProfile,
  colourDistance,
  firstRunRadii,
  lampEdgeMargin,
  percentile,
  runAt,
} from './profile';
import {
  type GridSpec,
  type Mask,
  createMask,
  distanceTransform,
  forEachPixelInRing,
  gridAtResolution,
  mmPerPixel,
  pixelToWorld,
  resampleMask,
} from './raster';
import { type Rng, uniform } from './random';
import { analyticPointShadow } from './simulate';
import { MAX_HEIGHT_TO_WIDTH, buildRuleViolations, footprintWidth } from './rules';
import { REFERENCE_BOARD_MM, coarseScale, lampPitchFor, longSide } from './scale';
import {
  DEFAULT_LAMP_HEIGHT_MM,
  MIN_PIECE_HEIGHT_MM,
  glassClearHeight,
  keepOutRadius,
  socketRadius,
} from './scene';
import { DEFAULT_MOSAIC_CLUSTER_SIZE, maxPieceHeight } from './sizes';
import { expectedSoftness, partWeight } from './softness';
import { tileSilhouette } from './tiling';
import {
  type DroppedFeature,
  type Piece,
  type PieceLimit,
  type PolarProfile,
  type Ring,
  type Scene,
  type SilhouettePlacement,
  type SolveReport,
  type TopPlane,
  type Vec2,
} from './types';

export type { SilhouettePlacement } from './types';

/** Photo 3's hairline cracks; the build rules' 1 mm minimum plus a little for print tolerance. */
export const DEFAULT_MOSAIC_GAP_MM = 1.1;
/** Spec §6.1: B stays this far inside the picture's outline. */
const FIT_MARGIN_MM = 5;
/** Spec §6.1: `b₁/ρ_B` beyond this makes rim tiles tall and the picture far from B. */
const MAX_FIT_RATIO = 3;
const FIT_BINS = 180;
/** Silhouettes are searched at this many pixels on their long side. */
const FIT_PX = 200;
const LAMP_LATTICE_MM = 10;
/** Lamp positions kept for the fine pass of the fit. */
const FIT_SHORTLIST = 12;
/** Up to this many anchors the coarse pass takes them all. */
const FEW_ANCHORS = 40;
/** A bin whose point-source shadow ends further than this inside b₁ is reported short. */
const COVER_TOLERANCE_MM = 0.5;

export interface MosaicOptions {
  /** Few (0) ↔ many (1) tiles. */
  readonly pieces: number;
  readonly gapMm: number;
  /** ρ the fit aims for: `median(ρ_B / b₁)`. Defaults to {@link DEFAULT_MOSAIC_CLUSTER_SIZE}. */
  readonly clusterSize?: number;
  /** A fit from {@link fitSilhouette}; without one B is fitted about the scene's lamp. */
  readonly placement?: SilhouettePlacement;
  /** The largest tile the printer takes; none may exceed it, more are cut instead. */
  readonly maxPieceMm?: PieceLimit;
}

export interface SilhouetteFit {
  readonly placement: SilhouettePlacement;
  /** Achieved `median(ρ_B / b₁)` on the coarse fit profile. */
  readonly clusterSize: number;
  /** Estimated share of B outside the picture (0 when it fits). */
  readonly overhang: number;
  /** The lamp was moved from the one passed in. */
  readonly lampMoved: boolean;
  /** The lamp's places tried, the likeliest first. */
  readonly ranked: readonly Vec2[];
  /**
   * Set when no placement both stays inside the picture and leaves the lamp
   * clear of the silhouette's edge: the most room round the lamp any offers,
   * the room the glass needs, and how much bigger a board would do.
   */
  readonly tooThin?: {
    readonly depthMm: number;
    readonly neededMm: number;
    readonly scaleNeeded: number;
  };
  /** The lamp stands on no dark part of the picture, so nothing could be fitted. */
  readonly lampOffPicture?: boolean;
  /** What the person's largest size for B changed; absent when B is as it would be without one. */
  readonly limited?: SilhouetteLimit;
}

export interface SilhouetteLimit {
  /** The most B may be across, as asked. */
  readonly maxMm: number;
  /** Set when the bulb needs a larger B than that, here or where the person put it: B is this large. */
  readonly leastMm?: number;
  /** How large it would be without the limit, with the lamp where it is. */
  readonly freeMm: number;
}

export interface MosaicCoverage {
  /** Share of B (outside the socket disc) under a tile footprint. */
  readonly tiled: number;
  /**
   * Share of B (outside the socket disc) within half a gap plus the edge
   * margin of a tile — B covered *except gaps*. Spec §6.4 asks this be ~1.
   */
  readonly exceptGaps: number;
}

export interface MosaicResult {
  readonly pieces: Piece[];
  readonly report: Partial<SolveReport>;
  /** Achieved ρ, the median of `ρ_B(θ) / b₁(θ)`. Use it as the assembly's cluster size. */
  readonly clusterSize: number;
  /** B placed on the solver grid. */
  readonly silhouette: Mask;
  readonly coverage: MosaicCoverage;
  /**
   * Per (bin, run), stride `runStride`: 1 where the bin-centre ray has a
   * cone-topped tile drawing that run — the metrics' "bins covered".
   */
  readonly binCoverage: { readonly runStride: number; readonly counts: Int32Array };
  /** Tiles the final rule check left out. */
  readonly ruleDrops: number;
  /** Share of the directions in which B ends so near the lamp that light gets past it. */
  readonly openShare: number;
}

export type MosaicSolver = (
  scene: Scene,
  grid: GridSpec,
  target: Mask,
  profile: PolarProfile,
  silhouette: Mask,
  options: MosaicOptions,
  rng: Rng,
) => MosaicResult;

/** Few↔many onto 55–130 tiles: photo 3 has about 80. An upper bound; see {@link tileCountFor}. */
export function tileBudget(pieces: number): number {
  const p = Math.min(1, Math.max(0, pieces));
  return Math.round(55 + 75 * p);
}

/**
 * Typical tile side, mm at a 400 mm board, for the few↔many dial. Photo 3's
 * tiles are 15–50 mm; a fixed count spread over a small B gave 13 mm tiles
 * that read as crazy paving, and with a 1.2 mm crack every tile edge costs
 * area (a square of side s loses ≈ 2g/s of itself), so tiles are sized, not
 * counted.
 */
function tileSideMm(pieces: number): number {
  const p = Math.min(1, Math.max(0, pieces));
  // Geometric, so equal dial steps multiply the tile count by equal factors.
  return 22.5 * Math.pow(13 / 22.5, p);
}

/**
 * Tiles to cut from `areaMm2` of B at the dial: area over the typical tile,
 * within the budget (`perTile` times it, where the printer makes tiles smaller).
 */
function tileCountFor(areaMm2: number, pieces: number, scale = 1, perTile = 1): number {
  const side = tileSideMm(pieces) * scale;
  return Math.max(
    MIN_TILES,
    Math.min(Math.round(tileBudget(pieces) * perTile), Math.round(areaMm2 / (side * side))),
  );
}

/**
 * Board scale to cut tiles at: with the board, until a typical tile (they come
 * out up to twice as long as their side) reaches the printer's limit.
 */
function tileScale(boardScale: number, limit: PieceLimit | undefined, pieces: number): number {
  if (!limit) return boardScale;
  return Math.min(boardScale, (0.65 * Math.min(limit.width, limit.depth)) / tileSideMm(pieces));
}

const MIN_TILES = 8;

// ---------------------------------------------------------------------------
// Fit
// ---------------------------------------------------------------------------

/** B's outer radius per world-angle bin about an image point, in image pixels; 0 where B is absent. */
function outerRadii(mask: Mask, ax: number, ay: number): Float64Array {
  const out = new Float64Array(FIT_BINS);
  const rMax = Math.hypot(mask.width, mask.height);
  for (let k = 0; k < FIT_BINS; k++) {
    const th = binAngle(FIT_BINS, k);
    // Image y runs down, world y up.
    const ux = Math.cos(th);
    const uy = -Math.sin(th);
    let last = 0;
    for (let r = 0.5; r < rMax; r += 0.5) {
      const x = Math.floor(ax + r * ux);
      const y = Math.floor(ay + r * uy);
      if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) break;
      if (mask.data[y * mask.width + x] === 1) last = r + 0.5;
    }
    out[k] = last;
  }
  return out;
}

interface Anchor {
  /** Fit-mask pixel coordinates (continuous). */
  readonly x: number;
  readonly y: number;
  /** Distance to B's edge, fit pixels. */
  readonly depth: number;
  readonly rho: Float64Array;
}

interface LampCandidate {
  readonly x: number;
  readonly y: number;
  readonly b: Float64Array;
  /** Share of the picture seen in the first run from here. */
  readonly visible: number;
  /** The whole picture's size as the rays from here measure it: the sum of b² − a² over their runs. */
  readonly area: number;
}

function lampCandidate(
  grid: GridSpec,
  target: Mask,
  clear: Float32Array,
  x: number,
  y: number,
): LampCandidate | null {
  const unit = coarseScale(grid.board);
  const prof = buildProfile(
    grid,
    target,
    { x, y },
    { bins: FIT_BINS, filterRadiusMm: 0, rStepMm: unit, mergeGapMm: 10 * unit, clear },
  );
  let area = 0;
  let first = 0;
  for (const runs of prof.runs) {
    const r0 = runs[0];
    if (!r0 || r0.a > 0) return null;
    first += r0.b * r0.b;
    for (const r of runs) area += r.b * r.b - r.a * r.a;
  }
  return { x, y, b: firstRunRadii(prof), visible: first / Math.max(area, 1e-9), area };
}

/** The size of the dark part of a silhouette's image, in its pixels. */
export function silhouetteExtent(mask: Mask): { readonly width: number; readonly height: number } {
  let [x0, y0, x1, y1] = [mask.width, mask.height, -1, -1];
  for (let i = 0; i < mask.data.length; i++) {
    if (mask.data[i] !== 1) continue;
    const x = i % mask.width;
    const y = (i - x) / mask.width;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return { width: Math.max(0, x1 - x0 + 1), height: Math.max(0, y1 - y0 + 1) };
}

/** Per pixel the distance to B's edge in pixels, 0 outside. The image's border counts as outside. */
function depthInside(mask: Mask): Float32Array {
  const padded = createMask(mask.width + 2, mask.height + 2);
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      padded.data[(y + 1) * padded.width + x + 1] = mask.data[y * mask.width + x] ?? 0;
    }
  }
  const depth = distanceTransform(padded).data;
  const out = new Float32Array(mask.data.length);
  for (let i = 0; i < out.length; i++) {
    const x = i % mask.width;
    const y = (i - x) / mask.width;
    out[i] = depth[(y + 1) * padded.width + x + 1] ?? 0;
  }
  return out;
}

/** The pixel nearest to image point `at` with at least `need` of `depth`; the deepest when none has. */
function nearestDeep(
  { width }: Mask,
  depth: Float32Array,
  at: Vec2,
  need: number,
): { readonly x: number; readonly y: number } {
  let best = -1;
  let far = Number.POSITIVE_INFINITY;
  let deepest = 0;
  for (let i = 0; i < depth.length; i++) {
    const d = depth[i] ?? 0;
    if (d > (depth[deepest] ?? 0)) deepest = i;
    if (d <= 0 || d < need) continue;
    const x = i % width;
    const from = (x + 0.5 - at.x) ** 2 + ((i - x) / width + 0.5 - at.y) ** 2;
    if (from < far) {
      far = from;
      best = i;
    }
  }
  const i = best < 0 ? deepest : best;
  return { x: (i % width) + 0.5, y: Math.floor(i / width) + 0.5 };
}

/**
 * Where in the silhouette's image the lamp can stand, nearest to `at`: `at` itself where the bulb
 * is hidden there with the silhouette `acrossMm` large, else the nearest point where it is.
 */
export function lampInSilhouette(silhouette: Mask, at: Vec2, scene: Scene, acrossMm: number): Vec2 {
  const { width, height } = silhouetteExtent(silhouette);
  const need = (keepOutRadius(scene) * Math.max(width, height)) / acrossMm;
  const depth = depthInside(silhouette);
  const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
  const inside = x >= 0 && y >= 0 && x < silhouette.width && y < silhouette.height;
  const here = inside ? (depth[y * silhouette.width + x] ?? 0) : 0;
  return here > 0 && here >= need ? at : nearestDeep(silhouette, depth, at, need);
}

interface FitScore {
  readonly score: number;
  readonly s: number;
  readonly overhang: number;
  readonly rho: number;
  /** Room round the lamp when B is as large as the picture holds, mm. */
  readonly roomMm: number;
}

/**
 * The p-th percentile (linear interpolation, as `profile.percentile`) of the
 * first `n` entries of `a`, which it reorders. Quickselect, no allocation: the
 * fit scores tens of thousands of lamp × anchor pairs, and two sorted copies
 * per pair were 90 % of the solve time.
 */
function selectPercentile(a: Float64Array, n: number, p: number): number {
  if (n === 0) return Number.NaN;
  const pos = (p / 100) * (n - 1);
  const lo = Math.floor(pos);
  const vl = select(a, n, lo);
  if (pos === lo) return vl;
  // After selecting `lo`, everything above it is ≥ it: the next order
  // statistic is the smallest of that part.
  let vh = Number.POSITIVE_INFINITY;
  for (let i = lo + 1; i < n; i++) vh = Math.min(vh, a[i] ?? vh);
  return vl + (vh - vl) * (pos - lo);
}

/** k-th smallest of a[0..n), partially reordering `a` (Hoare quickselect). */
function select(a: Float64Array, n: number, k: number): number {
  let l = 0;
  let r = n - 1;
  while (l < r) {
    const pivot = a[(l + r) >> 1] ?? 0;
    let i = l;
    let j = r;
    while (i <= j) {
      while ((a[i] ?? 0) < pivot) i++;
      while ((a[j] ?? 0) > pivot) j--;
      if (i <= j) {
        const t = a[i] ?? 0;
        a[i] = a[j] ?? 0;
        a[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) r = j;
    else if (k >= i) l = i;
    else break;
  }
  return a[k] ?? 0;
}

/**
 * What a fit loses in `scoreFit` for the share of the picture its shadow cannot draw: parts hidden
 * behind a light gap, and parts out of reach where B ends close to the lamp. At 1.5, and without
 * the reach, B's other wishes (its size, its distance from the outline) went before a tenth of the
 * picture.
 */
const UNDRAWN_COST = 10;

/**
 * And for how soft the shadow's edge will be in the picture's softest part, as a share of the
 * longer side: a head that is washed out while the hem is crisp.
 */
const SOFT_COST = 4.5;
/**
 * What it loses with the lamp at the edge of a silhouette that is alike left and right, where it
 * looks like a mistake. Weighed with the softness it is ten times as much: that fit is only ever
 * one of two that are solved and compared, and its part is to bring up places near the middle.
 */
const OFF_AXIS_COST = { plain: 0.03, weighed: 0.3 };
/** A silhouette is alike left and right when this much of it falls on its own mirror image. */
const ALIKE = 0.9;

/** The middle of a silhouette that is alike left and right, in its pixels; null for any other. */
function axisOf(mask: Mask): { readonly x: number; readonly half: number } | null {
  let [x0, x1] = [mask.width, -1];
  for (let i = 0; i < mask.data.length; i++) {
    if (mask.data[i] !== 1) continue;
    x0 = Math.min(x0, i % mask.width);
    x1 = Math.max(x1, i % mask.width);
  }
  let both = 0;
  let either = 0;
  for (let y = 0; y < mask.height; y++) {
    for (let x = x0; x <= x1; x++) {
      const a = mask.data[y * mask.width + x] === 1;
      const b = mask.data[y * mask.width + x0 + x1 - x] === 1;
      if (a && b) both++;
      if (a || b) either++;
    }
  }
  return both >= ALIKE * either && either > 0
    ? { x: (x0 + x1 + 1) / 2, half: (x1 - x0 + 1) / 2 }
    : null;
}

/** A silhouette as the fit looks at it: at search resolution, with the points the lamp may stand at. */
interface ReadSilhouette {
  readonly small: Mask;
  /** Its pixels in one of `small`'s. */
  readonly toOrig: number;
  readonly depths: Float32Array;
  readonly anchorAt: (p: Vec2) => Anchor;
  readonly lattice: readonly Anchor[];
  readonly axis: ReturnType<typeof axisOf>;
}

/** The same silhouette is fitted some twenty times while the best place is looked for. */
const READ = new WeakMap<Mask, ReadSilhouette>();

function readSilhouette(silhouette: Mask): ReadSilhouette {
  const known = READ.get(silhouette);
  if (known) return known;
  const f = Math.min(1, FIT_PX / Math.max(silhouette.width, silhouette.height));
  const fw = Math.max(4, Math.round(silhouette.width * f));
  const fh = Math.max(4, Math.round(silhouette.height * f));
  const small = f < 1 ? resampleMask(silhouette, fw, fh) : silhouette;
  const depths = depthInside(small);
  const depthAt = (x: number, y: number): number =>
    depths[Math.floor(y) * small.width + Math.floor(x)] ?? 0;
  const maxDepth = depths.reduce((a, b) => Math.max(a, b), 0);
  if (maxDepth <= 0) throw new Error('silhouette is empty: the mosaic needs a dark shape to tile');
  const anchorAt = ({ x, y }: Vec2): Anchor => ({
    x,
    y,
    depth: depthAt(x, y),
    rho: outerRadii(small, x, y),
  });
  const lattice: Anchor[] = [];
  // About 24 steps along each side, per axis, so a thin strip
  // (300 × 3 px) still gets a row of anchors instead of none.
  const stepX = Math.max(1, Math.round(small.width / 24));
  const stepY = Math.max(1, Math.round(small.height / 24));
  for (let y = Math.min(stepY >> 1, small.height - 1); y < small.height; y += stepY) {
    for (let x = Math.min(stepX >> 1, small.width - 1); x < small.width; x += stepX) {
      if (depthAt(x, y) >= 0.2 * maxDepth) lattice.push(anchorAt({ x: x + 0.5, y: y + 0.5 }));
    }
  }
  const read = {
    small,
    toOrig: silhouette.width / small.width,
    depths,
    anchorAt,
    lattice,
    axis: axisOf(small),
  };
  READ.set(silhouette, read);
  return read;
}

/** How far from the middle the lamp stands in a silhouette that is alike left and right, 0 to 1; 0 in any other. */
export function offAxis(silhouette: Mask, at: Vec2): number {
  const axis = axisOf(silhouette);
  return axis ? Math.min(1, Math.abs(at.x - axis.x) / axis.half) : 0;
}

/**
 * How soft the softest part of the picture will be with B round this lamp at a scale, as a share of
 * the board's longer side. What a part is, is the same as where the shadow is measured
 * (`softestPart`), but the outline is taken only where the rays from the lamp first leave the
 * picture. `every` takes one ray in so many, for a first look.
 */
function softPart(
  scene: Scene,
  lamp: LampCandidate,
  every = 1,
): (rho: Float64Array, s: number) => number {
  const long = longSide(scene.board);
  const ends = Array.from(lamp.b, (b, k) => ({
    k,
    b,
    x: b * Math.cos(binAngle(FIT_BINS, k)),
    y: b * Math.sin(binAngle(FIT_BINS, k)),
  })).filter(({ k, b }) => b > 0 && k % every === 0);
  // A part is many rays wide: its middle may be on every fourth.
  const middles = ends.filter(({ k }) => k % 4 === 0);
  const parts = middles.map((p) =>
    ends
      .map((q) => ({ k: q.k, w: partWeight(((p.x - q.x) ** 2 + (p.y - q.y) ** 2) / long ** 2) }))
      .filter(({ w }) => w > 0.01),
  );
  const soft = new Float64Array(FIT_BINS);
  return (rho, s) => {
    for (const { k, b } of ends) soft[k] = expectedSoftness(scene.lamp, (rho[k] ?? 0) * s, b);
    let most = 0;
    for (const part of parts) {
      let n = 0;
      let sum = 0;
      for (const { k, w } of part) {
        // Where B is absent or ends at the lamp nothing is drawn, which is counted already.
        if (!((rho[k] ?? 0) > 0)) continue;
        n += w;
        sum += w * (soft[k] ?? 0);
      }
      if (n > 0) most = Math.max(most, sum / n);
    }
    return Math.min(1, most / long);
  };
}

const fitScratchQ = new Float64Array(FIT_BINS);
const fitScratchR = new Float64Array(FIT_BINS);

function scoreFit(
  lamp: LampCandidate,
  anchor: Anchor,
  rho: number,
  keepOut: number,
  /** How far from the lamp a tile that ends at this radius can throw its shadow. */
  reach: (r: number) => number,
  lz: number,
  margin: number,
  /** The largest scale allowed. The caller leaves out the anchors that hide the bulb only above it. */
  most: number,
): FitScore | null {
  const q = fitScratchQ;
  let nq = 0;
  let sContain = Number.POSITIVE_INFINITY;
  for (let k = 0; k < FIT_BINS; k++) {
    const rb = anchor.rho[k] ?? 0;
    if (rb <= 0) continue;
    const b = lamp.b[k] ?? Number.NaN;
    const bb = Number.isNaN(b) ? 0 : b;
    q[nq++] = bb / rb;
    // Margin, and keep the cone at B's edge above h_min so no tile stands
    // where it cannot be printed.
    const lim = Math.min(bb - margin, bb * (1 - (MIN_PIECE_HEIGHT_MM + 0.5) / lz));
    sContain = Math.min(sContain, lim / rb);
  }
  if (nq < FIT_BINS / 2) return null;
  const sTarget = Math.min(most, rho * selectPercentile(q, nq, 50));
  const sLamp = keepOut / Math.max(anchor.depth, 1e-9);
  if (!(sTarget > 0)) return null;
  let s: number;
  let penalty = 0;
  if (sLamp <= sContain) s = Math.min(Math.max(sTarget, sLamp), sContain, most);
  else {
    // Cannot fit with the lamp clear: the smallest B that clears the glass.
    s = sLamp;
    penalty = 1;
  }
  let over = 0;
  let tot = 0;
  let far = 0;
  let drawn = 0;
  const ratios = fitScratchR;
  let nr = 0;
  for (let k = 0; k < FIT_BINS; k++) {
    const rb = (anchor.rho[k] ?? 0) * s;
    if (rb <= 0) continue;
    const b = lamp.b[k] ?? Number.NaN;
    const bb = Number.isNaN(b) ? 0 : b;
    tot += rb * rb;
    over += Math.max(0, rb * rb - Math.max(0, bb) ** 2);
    if (bb / rb > MAX_FIT_RATIO) far++;
    drawn += Math.min(bb, reach(rb)) ** 2;
    ratios[nr++] = rb / Math.max(bb, 1e-9);
  }
  const overhang = over / Math.max(tot, 1e-9);
  const score =
    -Math.abs(Math.log(s / sTarget)) -
    4 * overhang -
    penalty -
    (2 * far) / FIT_BINS -
    UNDRAWN_COST * (1 - drawn / Math.max(lamp.area, 1e-9));
  return {
    score,
    s,
    overhang,
    rho: selectPercentile(ratios, nr, 50),
    roomMm: anchor.depth * sContain,
  };
}

/**
 * Spec §6.1: scale and place B so its outline sits at about ρ of the
 * picture's radius all round, inside the picture by 5 mm, with the lamp deep
 * enough inside B to clear the glass. Grid search over B's anchor point and,
 * with `moveLamp`, over lamp positions in the picture (the auto lamp is
 * chosen for scatter; a mosaic also needs B to fit round it). B's scale
 * follows from the rest in closed form. The person may name the anchor and
 * the most B may be across.
 */
export function fitSilhouette(
  scene: Scene,
  grid: GridSpec,
  target: Mask,
  silhouette: Mask,
  options: {
    readonly clusterSize?: number;
    readonly moveLamp: boolean;
    /** Whether how soft the edge will be counts (`SOFT_COST`). */
    readonly weighsEdge?: boolean;
    /** The largest tile the printer takes: how tall one may be bounds how far it reaches. */
    readonly maxPieceMm?: PieceLimit;
    /** The most B's dark part may be across, along its longer side. */
    readonly maxSizeMm?: number;
    /** The point of B's image that stays on the lamp, instead of the best one. */
    readonly anchor?: Vec2;
  },
): SilhouetteFit {
  const rho = options.clusterSize ?? DEFAULT_MOSAIC_CLUSTER_SIZE;
  const softCost = options.weighsEdge ? SOFT_COST : 0;
  const sideCost = options.weighsEdge ? OFF_AXIS_COST.weighed : OFF_AXIS_COST.plain;
  const keepOut = keepOutRadius(scene);
  const lz = scene.lamp.heightMm;
  const tallest = maxPieceHeight(scene, options.maxPieceMm);
  const reach = (r: number): number =>
    (r * lz) / Math.max(lz - Math.min(tallest, glassClearHeight(scene, r)), 1e-9);
  const unit = coarseScale(grid.board);
  const margin = FIT_MARGIN_MM * unit;
  /** What a lamp loses per mm from the one the caller chose, so ties stay put. */
  const pullPerMm = 0.002 / unit;

  const { small, toOrig, depths, anchorAt, lattice, axis } = readSilhouette(silhouette);
  const extent = silhouetteExtent(silhouette);
  /** How far B is across at a scale, mm. */
  const across = (s: number): number => (s / toOrig) * Math.max(extent.width, extent.height);
  const { maxSizeMm } = options;
  let anchors = lattice;
  if (options.anchor) {
    const { width, height } = grid.board;
    const at = lampInSilhouette(silhouette, options.anchor, scene, Math.max(width, height));
    anchors = [anchorAt({ x: at.x / toOrig, y: at.y / toOrig })];
  }
  // Lamp candidates on a coarse copy of the picture.
  const coarse = gridAtResolution(grid.board, lampPitchFor(grid.board));
  const cmask = resampleMask(target, coarse.width, coarse.height);
  const clear = colourDistance(cmask);
  const lamps: LampCandidate[] = [];
  // A band the lamp just fits in can vanish on the coarse copy; the solver's
  // own raster still has it.
  const given =
    lampCandidate(coarse, cmask, clear, scene.lamp.x, scene.lamp.y) ??
    lampCandidate(grid, target, colourDistance(target), scene.lamp.x, scene.lamp.y);
  if (given) lamps.push(given);
  if (options.moveLamp) {
    const cdt = distanceTransform(cmask);
    const px = mmPerPixel(coarse);
    const step = Math.max(1, Math.round((LAMP_LATTICE_MM * unit) / px));
    for (let y = step >> 1; y < coarse.height; y += step) {
      for (let x = step >> 1; x < coarse.width; x += step) {
        if (
          (cdt.data[y * coarse.width + x] ?? 0) * px < keepOut ||
          boardEdgeDistance(coarse, x, y) < lampEdgeMargin(scene)
        )
          continue;
        const w = pixelToWorld(coarse, x, y);
        const c = lampCandidate(coarse, cmask, clear, w.x, w.y);
        if (c) lamps.push(c);
      }
    }
  }

  type Best = { lamp: LampCandidate; anchor: Anchor; fit: FitScore; score: number } | null;
  interface Found {
    readonly best: Best;
    readonly ranked: readonly LampCandidate[];
    readonly roomMm: number;
  }
  const sideOf = ({ x }: Vec2): number =>
    axis ? Math.min(1, Math.abs(x - axis.x) / axis.half) : 0;
  const pullOf = (lamp: LampCandidate): number =>
    pullPerMm * Math.hypot(lamp.x - scene.lamp.x, lamp.y - scene.lamp.y);
  /** The best of these lamps and anchors with B at a scale of `most` at the largest. */
  const search = (
    ls: readonly LampCandidate[],
    as: readonly Anchor[],
    most = Number.POSITIVE_INFINITY,
  ): Found => {
    const score = (lamp: LampCandidate, anchor: Anchor): FitScore | null =>
      scoreFit(lamp, anchor, rho, keepOut, reach, lz, margin, most);
    // Coarse to fine: every lamp against every fourth anchor, then the most
    // promising lamps against all of them. The score is smooth in the
    // anchor, so the shortlist holds the winner.
    let ranked = ls;
    if (ls.length > FIT_SHORTLIST) {
      const some = as.length > FEW_ANCHORS ? as.filter((_, i) => i % 4 === 0) : as;
      ranked = ls
        .map((lamp) => {
          let top = Number.NEGATIVE_INFINITY;
          let soft = 0;
          for (const anchor of some) {
            const fit = score(lamp, anchor);
            const side = fit ? fit.score - sideCost * sideOf(anchor) : top;
            if (!fit || side <= top) continue;
            top = side;
            if (softCost > 0) soft = softPart(scene, lamp, 4)(anchor.rho, fit.s);
          }
          return { lamp, top: top - pullOf(lamp) - softCost * soft };
        })
        .sort((a, b) => b.top - a.top)
        .map((x) => x.lamp);
    }
    let best: Best = null;
    let roomMm = 0;
    for (const lamp of ranked.slice(0, FIT_SHORTLIST)) {
      const pull = pullOf(lamp);
      const soft = softPart(scene, lamp);
      // No anchor can make up for what this lamp does not see.
      if (best && UNDRAWN_COST * (lamp.visible - 1) - pull <= best.score) continue;
      for (const anchor of as) {
        const fit = score(lamp, anchor);
        if (!fit) continue;
        roomMm = Math.max(roomMm, fit.roomMm);
        let total = fit.score - pull - sideCost * sideOf(anchor);
        if (best && total <= best.score) continue;
        if (softCost > 0) total -= softCost * soft(anchor.rho, fit.s);
        if (!best || total > best.score) best = { lamp, anchor, fit, score: total };
      }
    }
    return { best, ranked, roomMm };
  };

  let found = search(lamps, anchors);
  let limited: SilhouetteLimit | undefined;
  // A limit B keeps to by itself changes nothing.
  if (maxSizeMm !== undefined && found.best && across(found.best.fit.s) > maxSizeMm) {
    const asked = maxSizeMm / across(1);
    // Only the anchors where a B that small still hides the bulb, or its deepest point.
    const hidesAt = ({ depth }: Anchor): number => keepOut / Math.max(depth, 1e-9);
    let within: readonly Anchor[] = anchors.filter((a) => hidesAt(a) <= asked);
    if (within.length === 0)
      within = options.anchor
        ? anchors
        : [anchorAt(nearestDeep(small, depths, { x: 0, y: 0 }, Number.POSITIVE_INFINITY))];
    // The bulb is hidden before the limit is kept.
    const most = Math.max(asked, Math.min(...within.map(hidesAt)));
    found = search(lamps, within, most);
    const free = found.best && search([found.best.lamp], anchors).best;
    if (found.best && free)
      limited = {
        maxMm: maxSizeMm,
        ...(most > asked ? { leastMm: across(most) } : {}),
        freeMm: across(free.fit.s),
      };
  }
  const { best, ranked, roomMm } = found;
  if (!best) {
    // No lamp position sees the picture all round: centre B on the scene's lamp.
    const anchor = anchors.reduce((a, b) => (b.depth > a.depth ? b : a));
    return {
      placement: {
        lamp: { x: scene.lamp.x, y: scene.lamp.y },
        anchor: { x: anchor.x * toOrig, y: anchor.y * toOrig },
        mmPerPx: keepOut / anchor.depth / toOrig,
      },
      clusterSize: rho,
      overhang: 1,
      lampMoved: false,
      ranked: [],
      lampOffPicture: true,
    };
  }
  return {
    placement: {
      lamp: { x: best.lamp.x, y: best.lamp.y },
      anchor: { x: best.anchor.x * toOrig, y: best.anchor.y * toOrig },
      mmPerPx: best.fit.s / toOrig,
    },
    clusterSize: best.fit.rho,
    overhang: best.fit.overhang,
    lampMoved: best.lamp.x !== scene.lamp.x || best.lamp.y !== scene.lamp.y,
    ranked: ranked.map(({ x, y }) => ({ x, y })),
    ...(limited ? { limited } : {}),
    // A hair of slack: at exactly the keep-out the fit is still a good one.
    ...(roomMm < keepOut - 0.01
      ? {
          tooThin: {
            depthMm: roomMm,
            neededMm: keepOut,
            scaleNeeded: keepOut / Math.max(roomMm, 1),
          },
        }
      : {}),
  };
}

/** Rasterise B onto the grid under a placement. */
export function placeSilhouette(grid: GridSpec, silhouette: Mask, p: SilhouettePlacement): Mask {
  const out = createMask(grid.width, grid.height);
  for (let py = 0; py < grid.height; py++) {
    for (let px = 0; px < grid.width; px++) {
      const w = pixelToWorld(grid, px, py);
      const u = Math.floor(p.anchor.x + (w.x - p.lamp.x) / p.mmPerPx);
      const v = Math.floor(p.anchor.y - (w.y - p.lamp.y) / p.mmPerPx);
      if (u < 0 || v < 0 || u >= silhouette.width || v >= silhouette.height) continue;
      // The board's own edge is B's edge too: a tile cannot hang off it.
      if (px === 0 || py === 0 || px === grid.width - 1 || py === grid.height - 1) continue;
      if (silhouette.data[v * silhouette.width + u] === 1) out.data[py * grid.width + px] = 1;
    }
  }
  return out;
}

/** Area of the placed silhouette lying off the board, mm². */
function offBoardArea(grid: GridSpec, silhouette: Mask, p: SilhouettePlacement): number {
  const hw = grid.board.width / 2;
  const hh = grid.board.height / 2;
  let n = 0;
  for (let v = 0; v < silhouette.height; v++) {
    const y = p.lamp.y + (p.anchor.y - v - 0.5) * p.mmPerPx;
    for (let u = 0; u < silhouette.width; u++) {
      if (silhouette.data[v * silhouette.width + u] !== 1) continue;
      const x = p.lamp.x + (u + 0.5 - p.anchor.x) * p.mmPerPx;
      if (Math.abs(x) > hw || Math.abs(y) > hh) n++;
    }
  }
  return n * p.mmPerPx * p.mmPerPx;
}

// ---------------------------------------------------------------------------
// Heights
// ---------------------------------------------------------------------------

/** Every ray's crossings with a ring; the largest is where the ray leaves it. */
function exitRadius(ring: Ring, ox: number, oy: number, ux: number, uy: number): number {
  let best = -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a.x - ox) * ey - (a.y - oy) * ex) / den;
    const u = ((a.x - ox) * uy - (a.y - oy) * ux) / den;
    if (u >= 0 && u < 1 && t >= 0 && t > best) best = t;
  }
  return best;
}

/**
 * Rays per profile bin when looking for each ray's outermost tile. Odd, so
 * the bin-centre ray — the one the profile and the tests are judged on — is
 * one of them.
 */
const RIM_SUBRAYS = 5;

interface RimScan {
  /** Per tile: is it the outermost on some ray? */
  readonly rim: boolean[];
  /** Per tile: the largest cone height at the points where it is outermost. */
  readonly exitCone: number[];
  /** First-run bins whose centre ray meets no tile. */
  readonly bare: number;
  /** Per first-run bin: its centre ray has an outermost tile (1) or not (0). */
  readonly covered: Int32Array;
}

/** Of `n` rays from `(ox, oy)`, ray k at angle (k + ½)·2π/n, the first and last that can meet `ring` (not wrapped). */
function rayRange(ring: Ring, ox: number, oy: number, n: number): [number, number] {
  let at = 0;
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  let prev: Vec2 | undefined;
  for (const p of [...ring, ...ring.slice(0, 1)]) {
    const d = { x: p.x - ox, y: p.y - oy };
    // The bearing followed round the outline, so it never jumps by a turn.
    at = prev
      ? at + Math.atan2(prev.x * d.y - prev.y * d.x, prev.x * d.x + prev.y * d.y)
      : Math.atan2(d.y, d.x);
    lo = Math.min(lo, at);
    hi = Math.max(hi, at);
    prev = d;
  }
  if (hi - lo >= 2 * Math.PI - 0.1) return [0, n - 1];
  const perRad = n / (2 * Math.PI);
  return [Math.floor(lo * perRad - 0.5) - 1, Math.ceil(hi * perRad - 0.5) + 1];
}

function scanRim(scene: Scene, profile: PolarProfile, rings: readonly Ring[]): RimScan {
  const rim = rings.map(() => false);
  const exitCone = rings.map(() => 0);
  const covered = new Int32Array(profile.bins);
  const { x: ox, y: oy } = profile.center;
  let bare = 0;
  const n = profile.bins * RIM_SUBRAYS;
  const uxs = new Float64Array(n);
  const uys = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const th = ((k + 0.5) * 2 * Math.PI) / n;
    uxs[k] = Math.cos(th);
    uys[k] = Math.sin(th);
  }
  // Tile by tile, over only the rays its outline can meet.
  const outT = new Float64Array(n).fill(-1);
  const outI = new Int32Array(n).fill(-1);
  rings.forEach((ring, i) => {
    const [from, to] = rayRange(ring, ox, oy, n);
    for (let j = from; j <= to; j++) {
      const k = ((j % n) + n) % n;
      const t = exitRadius(ring, ox, oy, uxs[k] ?? 0, uys[k] ?? 0);
      if (t > (outT[k] ?? 0)) {
        outT[k] = t;
        outI[k] = i;
      }
    }
  });
  for (let k = 0; k < n; k++) {
    const ux = uxs[k] ?? 0;
    const uy = uys[k] ?? 0;
    const bestT = outT[k] ?? -1;
    const bestI = outI[k] ?? -1;
    const isCentre = k % RIM_SUBRAYS === RIM_SUBRAYS >> 1;
    if (bestI < 0) {
      const bin = Math.floor(k / RIM_SUBRAYS);
      if (isCentre && (profile.runs[bin]?.length ?? 0) > 0) bare++;
      continue;
    }
    rim[bestI] = true;
    if (isCentre) covered[Math.floor(k / RIM_SUBRAYS)] = 1;
    const cone = coneHeight(scene, profile, ox + (bestT - 1e-3) * ux, oy + (bestT - 1e-3) * uy);
    exitCone[bestI] = Math.max(exitCone[bestI] ?? 0, cone);
  }
  return { rim, exitCone, bare, covered };
}

/** The narrowest dimension `h ≤ 3·w` is judged against — the same as `rules.ts`. */
function ruleWidth(ring: Ring): number {
  return footprintWidth(ring, isConvex(ring) ? 0 : inradius(ring));
}

function flat(z0: number): TopPlane {
  return { z0, gx: 0, gy: 0 };
}

/** A plane through `c` at height `h`, tilted `tiltDeg` towards `dir`, its slope times `ease`. */
function tilted(c: Vec2, h: number, tiltDeg: number, dir: number, ease: number): TopPlane {
  const g = Math.tan((tiltDeg * Math.PI) / 180) * ease;
  const gx = g * Math.cos(dir);
  const gy = g * Math.sin(dir);
  return { z0: h - gx * c.x - gy * c.y, gx, gy };
}

// ---------------------------------------------------------------------------
// Solve
// ---------------------------------------------------------------------------

/** How many tiles this silhouette, placed so, takes on this printer. */
export function tilesNeeded(
  scene: Scene,
  grid: GridSpec,
  silhouette: Mask,
  placement: SilhouettePlacement,
  options: { readonly pieces: number; readonly maxPieceMm?: PieceLimit },
): number {
  const scale = Math.max(grid.board.width, grid.board.height) / REFERENCE_BOARD_MM;
  const cut = tileScale(scale, options.maxPieceMm, options.pieces);
  const area = areaToTile(
    grid,
    placeSilhouette(grid, silhouette, placement),
    placement.lamp,
    socketRadius(scene),
  );
  return tileCountFor(area, options.pieces, cut, (scale / cut) ** 2);
}

/**
 * Solve mosaic mode. `target`/`grid` are the filtered picture and solver
 * raster the profile was built from; `silhouette` is B in its own image
 * coordinates, any size or aspect.
 */
export function solveMosaic(
  scene: Scene,
  grid: GridSpec,
  target: Mask,
  profile: PolarProfile,
  silhouette: Mask,
  options: MosaicOptions,
  rng: Rng,
): MosaicResult {
  const notes: string[] = [];
  const limit = options.maxPieceMm;
  const lamp = { x: profile.center.x, y: profile.center.y };
  const placement = {
    ...(options.placement ??
      fitSilhouette(scene, grid, target, silhouette, {
        ...(options.clusterSize !== undefined ? { clusterSize: options.clusterSize } : {}),
        moveLamp: false,
        ...(limit ? { maxPieceMm: limit } : {}),
      }).placement),
    lamp,
  };
  const placed = placeSilhouette(grid, silhouette, placement);
  const overhang = overhangShare(grid, target, placed, offBoardArea(grid, silhouette, placement));
  if (overhang > 0.002)
    notes.push(`silhouette overhangs the picture: ${(100 * overhang).toFixed(1)} % of it`);

  const scale = Math.max(scene.board.width, scene.board.height) / REFERENCE_BOARD_MM;
  const cut = tileScale(scale, limit, options.pieces);
  const tiling = tileSilhouette({
    grid,
    silhouette: placed,
    lamp,
    socketMm: socketRadius(scene),
    gapMm: options.gapMm,
    tileCount: tileCountFor(
      areaToTile(grid, placed, lamp, socketRadius(scene)),
      options.pieces,
      cut,
      (scale / cut) ** 2,
    ),
    scale: cut,
    ...(limit ? { maxSize: { width: limit.width, depth: limit.depth } } : {}),
    rng,
    coneAt: (x, y) => coneHeight(scene, profile, x, y),
  });
  if (tiling.dropped > 0)
    notes.push(`${String(tiling.dropped)} tile offcuts too small to print were left out`);

  // Rim first: the outermost tile on every ray draws. The rest is relief.
  const scan = scanRim(scene, profile, tiling.rings);
  const tops = new TileTops(
    scene,
    profile,
    tiling.rings,
    maxPieceHeight(scene, limit),
    Math.max(1, cut),
  );
  coneTopRim(tops, scan);
  layRelief(tops, scan, options.gapMm, rng);

  const { kept, dropped: ruleDrops } = keepSound(scene, profile, tops, overhang, limit);
  if (ruleDrops > 0) notes.push(`${String(ruleDrops)} tiles broke a build rule and were left out`);
  const cov = coverage(
    grid,
    tiling.inB,
    kept,
    lamp,
    tiling.keepOutMm,
    options.gapMm / 2 + 0.75 * coarseScale(scene.board),
  );
  notes.push(
    `${String(kept.length)} tiles, B covered ${(100 * cov.tiled).toFixed(0)} % (${(100 * cov.exceptGaps).toFixed(1)} % except gaps)`,
  );
  const achieved = achievedCluster(profile, grid, placed);
  const drawn = outlineDrawn(scene, profile, kept, scan);
  if (drawn.bare > 0) notes.push(`${String(drawn.bare)} outline bins have no tile on their ray`);
  if (drawn.short > 0)
    notes.push(
      `${String(drawn.short)} outline bins fall short: their rim tile could not stand to the cone`,
    );

  return {
    pieces: kept,
    report: {
      infeasibleBins: drawn.short + drawn.bare,
      droppedFeatures: laterRuns(profile, drawn.runStride),
      silhouetteOverhang: overhang,
      notes,
    },
    clusterSize: achieved.rho ?? options.clusterSize ?? DEFAULT_MOSAIC_CLUSTER_SIZE,
    silhouette: placed,
    coverage: cov,
    binCoverage: { runStride: drawn.runStride, counts: drawn.counts },
    ruleDrops,
    openShare: achieved.openShare,
  };
}

/** Share of the silhouette, `offBoardMm2` of it cut off by the board's edge, that lies outside the picture. */
function overhangShare(grid: GridSpec, target: Mask, placed: Mask, offBoardMm2: number): number {
  const mm = mmPerPixel(grid);
  let all = 0;
  let out = 0;
  for (let i = 0; i < placed.data.length; i++) {
    if (placed.data[i] !== 1) continue;
    all++;
    if (target.data[i] !== 1) out++;
  }
  // What the board's edge cut off hangs over the picture as much as the rest:
  // left out of the count, a silhouette twice the board's size looked fine.
  const cropped = offBoardMm2 / (mm * mm);
  return all + cropped > 0 ? (out + cropped) / (all + cropped) : 0;
}

/** Where B ends nearer the lamp than this share of its usual reach, light gets past it: no tile that near can stand tall enough. */
const OPEN_UNDER = 0.4;

/**
 * Achieved ρ: the silhouette's outer radius over the outline's, median over
 * the bins, null where they never meet; and the share of bins B leaves open.
 */
function achievedCluster(
  profile: PolarProfile,
  grid: GridSpec,
  placed: Mask,
): { rho: number | null; openShare: number } {
  const mm = mmPerPixel(grid);
  const lamp = profile.center;
  const ratios: number[] = [];
  let bins = 0;
  for (let k = 0; k < profile.bins; k++) {
    const b = profile.runs[k]?.[0]?.b;
    if (b === undefined) continue;
    bins++;
    const th = binAngle(profile.bins, k);
    let last = 0;
    for (let r = 0; r < b + 20 * coarseScale(grid.board); r += mm / 2) {
      const px = Math.floor((lamp.x + r * Math.cos(th) + grid.board.width / 2) / mm);
      const py = Math.floor((grid.board.height / 2 - lamp.y - r * Math.sin(th)) / mm);
      if (px < 0 || py < 0 || px >= grid.width || py >= grid.height) break;
      if (placed.data[py * grid.width + px] === 1) last = r;
    }
    if (last > 0) ratios.push(last / b);
  }
  if (ratios.length === 0) return { rho: null, openShare: 1 };
  const rho = percentile(ratios, 50);
  const closed = ratios.filter((q) => q >= OPEN_UNDER * rho).length;
  return { rho, openShare: 1 - closed / bins };
}

/** The silhouette's area outside the socket disc, mm²: what the tiles share. */
function areaToTile(grid: GridSpec, placed: Mask, lamp: Vec2, socketMm: number): number {
  const mm = mmPerPixel(grid);
  let sum = 0;
  for (let i = 0; i < placed.data.length; i++) {
    if (placed.data[i] !== 1) continue;
    const w = pixelToWorld(grid, i % grid.width, Math.floor(i / grid.width));
    if (Math.hypot(w.x - lamp.x, w.y - lamp.y) >= socketMm) sum += mm * mm;
  }
  return sum;
}

/** The tiles' tops while they are being chosen; all follow the cone at first. */
class TileTops {
  readonly count: number;
  readonly planes: TopPlane[];
  /** Mean height and slope of each top chosen, to compare neighbours by. */
  readonly means: Float64Array;
  readonly grads: Vec2[];
  /** Tallest each tile may stand. */
  readonly limits: Float64Array;
  private readonly samples: { x: number; y: number }[][];
  /**
   * Where each tile's top is at those points when only the cone and the glass
   * hold it down: a plane is judged against these, since a tile under the cone
   * stands lower than its plane says.
   */
  private readonly caps: Float64Array[];

  /** `unit`: scale of the lengths that shape a top, 1 for tiles up to the usual size. */
  constructor(
    readonly scene: Scene,
    profile: PolarProfile,
    readonly rings: readonly Ring[],
    tallest: number,
    readonly unit: number,
  ) {
    const n = rings.length;
    this.count = n;
    this.planes = new Array<TopPlane>(n).fill(null);
    this.means = new Float64Array(n);
    this.grads = Array.from({ length: n }, () => ({ x: 0, y: 0 }));
    this.limits = Float64Array.from(
      rings,
      (ring) => Math.min(tallest, MAX_HEIGHT_TO_WIDTH * ruleWidth(ring)) - 0.2,
    );
    const pieces = rings.map((_, i) => this.piece(i));
    this.samples = pieces.map((piece) => footprintSamples(piece, unit));
    this.caps = pieces.map((piece, i) =>
      Float64Array.from(this.samples[i] ?? [], (q) =>
        pieceTopHeight(scene, profile, piece, q.x, q.y),
      ),
    );
  }

  piece(i: number): Piece {
    return {
      id: i,
      footprint: this.rings[i] ?? [],
      role: 'tile',
      plane: this.planes[i] ?? null,
      minHeightMm: MIN_PIECE_HEIGHT_MM,
    };
  }

  /** Highest tile `i` can reach under the cone and the glass. */
  reach(i: number): number {
    let top = 0;
    for (const h of this.caps[i] ?? []) top = Math.max(top, h);
    return top;
  }

  /** Mean top, highest and lowest point of tile `i` under `plane`. */
  look(i: number, plane: TopPlane): { mean: number; max: number; min: number } {
    const pts = this.samples[i] ?? [];
    const cap = this.caps[i];
    let sum = 0;
    let max = 0;
    let min = Number.POSITIVE_INFINITY;
    pts.forEach((q, k) => {
      const h = Math.max(
        MIN_PIECE_HEIGHT_MM,
        Math.min(cap?.[k] ?? 0, planeHeight(plane, q.x, q.y)),
      );
      sum += h;
      max = Math.max(max, h);
      min = Math.min(min, h);
    });
    return { mean: sum / Math.max(1, pts.length), max, min };
  }

  choose(i: number, plane: TopPlane, grad: Vec2 = { x: 0, y: 0 }): void {
    this.planes[i] = plane;
    this.means[i] = this.look(i, plane).mean;
    this.grads[i] = grad;
  }
}

/**
 * Rim tiles are cone-topped. One whose inner part would rise past a build
 * limit is capped flat, no lower than the cone where it is outermost — all the
 * drawing needs.
 */
function coneTopRim(tops: TileTops, scan: RimScan): void {
  for (let i = 0; i < tops.count; i++) {
    if (!scan.rim[i]) continue;
    const limit = tops.limits[i] ?? 0;
    const tooTall = tops.look(i, null).max > limit;
    tops.choose(
      i,
      tooTall
        ? flat(Math.max(MIN_PIECE_HEIGHT_MM, Math.min(limit, (scan.exitCone[i] ?? 0) + 0.05)))
        : null,
    );
  }
}

/** By tile, the others within `reach` of it. */
function neighboursOf(rings: readonly Ring[], reach: number): number[][] {
  const boxes = rings.map((ring) => bounds(ring));
  const out: number[][] = rings.map(() => []);
  for (let i = 0; i < rings.length; i++) {
    for (let j = i + 1; j < rings.length; j++) {
      const bi = boxes[i];
      const bj = boxes[j];
      const ri = rings[i];
      const rj = rings[j];
      if (!bi || !bj || !ri || !rj || !boundsOverlap(bi, bj, reach) || ringDistance(ri, rj) > reach)
        continue;
      out[i]?.push(j);
      out[j]?.push(i);
    }
  }
  return out;
}

/**
 * Inner tiles: spec §6.3 relief as in photo 4 — most flat at their own level,
 * one in four a tilted plane, each unlike every neighbour already laid, so no
 * two read as one. A flush pair does: neighbours must differ by 1.5 mm in mean
 * height or by a tilt's few degrees. Tilted planes stay inside the build
 * limits, and any top is under the cone anyway.
 */
function layRelief(tops: TileTops, scan: RimScan, gapMm: number, rng: Rng): void {
  const { scene, unit } = tops;
  // Relief grows with the tiles as far as the lamp's height leaves room for it.
  const rise = Math.max(1, Math.min(unit, scene.lamp.heightMm / DEFAULT_LAMP_HEIGHT_MM));
  const nearLamp = 1.5 * (scene.lamp.glassDiameterMm / 2);
  const neighbours = neighboursOf(tops.rings, gapMm + 1);
  const done = scan.rim.slice();
  /** How far a top is from tile `j`'s, in units of "visibly different" (≥ 1 is). */
  const apart = (mean: number, g: Vec2, j: number): number => {
    const gj = tops.grads[j] ?? g;
    return Math.max(
      Math.abs(mean - (tops.means[j] ?? 0)) / (1.5 * rise),
      (Math.hypot(g.x - gj.x, g.y - gj.y) * unit) / (0.15 * rise),
    );
  };
  for (let i = 0; i < tops.count; i++) {
    if (scan.rim[i]) continue;
    const c = centroid(tops.rings[i] ?? []);
    const limit = tops.limits[i] ?? 0;
    if (Math.hypot(c.x - scene.lamp.x, c.y - scene.lamp.y) < nearLamp) {
      // The flat disc round the lamp: low, where the cone is tall.
      tops.choose(i, flat(Math.min(uniform(rng, 3, 5) * rise, limit)));
      done[i] = true;
      continue;
    }
    // A level above the cone is no level at all — the tile follows the cone
    // — so levels are drawn below the highest the cone allows it.
    const top = Math.max(MIN_PIECE_HEIGHT_MM + 1, Math.min(16 * rise, tops.reach(i), limit));
    const bottom = Math.min(6 * rise, top - 1);
    let best: { plane: TopPlane; g: Vec2; score: number } | null = null;
    for (let tries = 0; tries < 30; tries++) {
      let plane: TopPlane;
      let g = { x: 0, y: 0 };
      if (rng() < 0.25) {
        plane = tilted(
          c,
          uniform(rng, Math.min(8 * rise, top), Math.min(14 * rise, top)),
          uniform(rng, 10, 25),
          uniform(rng, 0, 2 * Math.PI),
          rise / unit,
        );
        g = { x: plane?.gx ?? 0, y: plane?.gy ?? 0 };
      } else plane = flat(uniform(rng, bottom, top));
      const look = tops.look(i, plane);
      if (look.max > limit || look.min < MIN_PIECE_HEIGHT_MM + 0.3) continue;
      let score = Number.POSITIVE_INFINITY;
      for (const j of neighbours[i] ?? [])
        if (done[j]) score = Math.min(score, apart(look.mean, g, j));
      if (!best || score > best.score) best = { plane, g, score };
      if (score >= 1) break;
    }
    // No candidate stood within the limits: a flat top at the limit always does.
    if (best) tops.choose(i, best.plane, best.g);
    else tops.choose(i, flat(Math.max(MIN_PIECE_HEIGHT_MM, Math.min(10 * rise, limit))));
    done[i] = true;
  }
}

/** Check every tile against the build rules once more, independently, and leave out what fails. */
function keepSound(
  scene: Scene,
  profile: PolarProfile,
  tops: TileTops,
  overhang: number,
  limit: PieceLimit | undefined,
): { kept: Piece[]; dropped: number } {
  const kept: Piece[] = [];
  for (let i = 0; i < tops.count; i++) {
    const p = tops.piece(i);
    const leaves = footprintSamples(p, tops.unit).some((s) => !runAt(profile, s.x, s.y));
    const broken = buildRuleViolations(scene, profile, p, {
      allowOverhang: leaves || overhang > 0.002,
      ...(limit ? { maxPieceMm: limit } : {}),
    });
    if (broken.length === 0) kept.push({ ...p, id: kept.length });
  }
  return { kept, dropped: tops.count - kept.length };
}

/** What a mosaic cannot draw: the picture past the silhouette's own outline, on later runs. */
function laterRuns(profile: PolarProfile, stride: number): DroppedFeature[] {
  const out: DroppedFeature[] = [];
  for (let k = 1; k < stride; k++) {
    let n = 0;
    for (const runs of profile.runs) if (runs[k]) n++;
    if (n > 0)
      out.push({
        run: k + 1,
        bins: n,
        uncoveredBins: n,
        reason: 'a mosaic draws only the outline round B',
      });
  }
  return out;
}

/**
 * Which outline bins the tiles draw. From the finished pieces, not from the
 * scan: a rim tile capped by a build rule, or one dropped by the re-check,
 * falls short of the cone and its bins must say so. Under a point source a bin
 * is drawn when some tile's shadow reaches b₁ on its centre ray. `bare` bins
 * have no tile there at all, `short` ones one that is too low.
 */
function outlineDrawn(
  scene: Scene,
  profile: PolarProfile,
  pieces: readonly Piece[],
  scan: RimScan,
): { runStride: number; counts: Int32Array; short: number; bare: number } {
  let runStride = 1;
  for (const runs of profile.runs) runStride = Math.max(runStride, runs.length);
  const shadow = analyticPointShadow(scene, profile, pieces);
  const counts = new Int32Array(profile.bins * runStride);
  let short = 0;
  let bare = 0;
  for (let k = 0; k < profile.bins; k++) {
    const b = profile.runs[k]?.[0]?.b;
    if (b === undefined) continue;
    if (
      (shadow.reach[k * shadow.runStride] ?? 0) >=
      b - COVER_TOLERANCE_MM * coarseScale(scene.board)
    )
      counts[k * runStride] = 1;
    else if ((scan.covered[k] ?? 0) > 0) short++;
    else bare++;
  }
  return { runStride, counts, short, bare };
}

/**
 * Coverage of B by footprints, on the grid: plain, and counting pixels within
 * `reach` mm of a footprint as covered (so gaps and the edge margin count).
 */
function coverage(
  grid: GridSpec,
  inB: Uint8Array,
  pieces: readonly Piece[],
  lamp: Vec2,
  keepOut: number,
  reach: number,
): MosaicCoverage {
  const m = createMask(grid.width, grid.height);
  for (const p of pieces) {
    forEachPixelInRing(grid, p.footprint, (i) => {
      m.data[i] = 1;
      return true;
    });
  }
  const inv = createMask(grid.width, grid.height);
  for (let i = 0; i < inv.data.length; i++) inv.data[i] = m.data[i] === 1 ? 0 : 1;
  const dist = distanceTransform(inv);
  const mm = mmPerPixel(grid);
  let total = 0;
  let tiled = 0;
  let near = 0;
  for (let i = 0; i < inB.length; i++) {
    if (inB[i] !== 1) continue;
    const w = pixelToWorld(grid, i % grid.width, Math.floor(i / grid.width));
    if (Math.hypot(w.x - lamp.x, w.y - lamp.y) < keepOut) continue;
    total++;
    if (m.data[i] === 1) tiled++;
    if ((dist.data[i] ?? 0) * mm <= reach) near++;
  }
  return { tiled: total > 0 ? tiled / total : 0, exceptGaps: total > 0 ? near / total : 0 };
}
