/**
 * Cutting the silhouette B into mosaic tiles (spec §6.2).
 *
 * B can be any shape — a heart is not convex, a Death Star with its trench is
 * two pieces — and there is no polygon boolean library in the repo. So tiles
 * are cut on the raster: every tile starts as a convex *cell* (a polygon cut
 * from straight lines) plus the set of B's pixels it owns. A tile is its
 * pixels inside the cell shrunk by half the gap, traced back to a polygon and
 * clipped to that shrunk cell, so every straight cut comes out exact and two
 * tiles are never closer than the gap (both sit ≥ g/2 inside their own cells,
 * and the line that split them lies between).
 *
 * Only one cut geometry throws light where it must not: a gap meeting B's
 * outline nearly along a ray from the lamp. A ray running inside the gap for
 * longer than the rim tile is deep slips past the rim and draws a light spoke
 * through the picture. Every cut is therefore checked where it meets B's edge.
 */

import { traceRings } from './contour';
import {
  area,
  bounds,
  boundsOverlap,
  clipHalfPlane,
  clipToConvex,
  convexHull,
  convexInradius,
  inradius,
  insetConvex,
  isSimple,
  pointInRing,
  ringDistance,
  simplify,
  toCounterClockwise,
} from './polygon';
import {
  type GridSpec,
  type Mask,
  createMask,
  distanceTransform,
  forEachPixelInRing,
  mmPerPixel,
  pixelToWorld,
} from './raster';
import { type Rng, uniform } from './random';
import { MAX_HEIGHT_TO_WIDTH, MIN_AREA_MM2, MIN_INRADIUS_MM } from './rules';
import { coarseScale } from './scale';
import { type Ring, type Vec2 } from './types';

/** A gap may meet B's edge no closer to the ray from the lamp than this. */
const MIN_RIM_CUT_ANGLE_DEG = 22;
/** Tiles stay this far inside B, so tracing slop never pokes past its edge. */
const EDGE_MARGIN_MM = 0.5;
/** Douglas–Peucker tolerance for traced tile outlines, after smoothing. */
const TRACE_TOLERANCE_MM = 0.1;
/** Spec §6.2: a cut may not leave a piece thinner than this (inradius), at the usual tile size. */
const MIN_CUT_INRADIUS_MM = 4;
/**
 * Where the dial asks for tiles so small that two 4 mm-inradius halves no
 * longer fit in one (a 17 mm cell cannot be cut), the floor eases down with
 * the tile size, never below this: the printable minimum with the gap.
 */
const MIN_CUT_INRADIUS_FLOOR_MM = 3;
/** Wedges of a tile thinner than twice this are trimmed off it. */
const OPEN_RADIUS_MM = 2;
const SPLIT_CANDIDATES = 40;
/** Valid cuts compared before one is taken. */
const SPLIT_ENOUGH = 5;

export interface TilingInput {
  readonly grid: GridSpec;
  /** B on the solver grid. */
  readonly silhouette: Mask;
  readonly lamp: Vec2;
  /** No tile inside this radius of the lamp, mm. */
  readonly socketMm: number;
  readonly gapMm: number;
  /** Tiles to aim for. */
  readonly tileCount: number;
  /** Tile sizes are specified at a 400 mm board and multiplied by this. */
  readonly scale: number;
  /** Largest extent a tile may have along x and y, mm; larger ones are cut on. */
  readonly maxSize?: { readonly width: number; readonly depth: number };
  readonly rng: Rng;
  /** Cone height at a board point: rim tiles on B's outline must be wide enough to stand that tall. */
  readonly coneAt?: (x: number, y: number) => number;
}

export interface Tiling {
  readonly rings: Ring[];
  /** Pixels a tile could occupy: B shrunk by the edge margin, minus the socket disc. */
  readonly avail: Uint8Array;
  /** Pixels of B. */
  readonly inB: Uint8Array;
  /** Tile regions dropped as too small or too thin after cutting. */
  readonly dropped: number;
  /** Radius of the socket disc no tile may enter, mm. */
  readonly keepOutMm: number;
}

/** A tile outline with the pixels and convex clip it came from, for repairs. */
interface Draft {
  readonly ring: Ring;
  readonly pix: readonly number[];
  readonly clip: Ring;
}

interface Cell {
  /** Convex, counter-clockwise. */
  readonly poly: Ring;
  /** Grid indices of the pixels this cell owns. */
  readonly pix: number[];
  /** No further cut was found for it. */
  final?: boolean;
}

/** Everything the cutters need to know about the grid, precomputed once. */
class Raster {
  readonly w: number;
  readonly h: number;
  readonly mm: number;
  private readonly x0: number;
  private readonly y0: number;
  constructor(readonly grid: GridSpec) {
    this.w = grid.width;
    this.h = grid.height;
    this.mm = mmPerPixel(grid);
    this.x0 = -grid.board.width / 2;
    this.y0 = grid.board.height / 2;
  }
  x(i: number): number {
    return this.x0 + ((i % this.w) + 0.5) * this.mm;
  }
  y(i: number): number {
    return this.y0 - (Math.floor(i / this.w) + 0.5) * this.mm;
  }
  index(x: number, y: number): number {
    const px = Math.floor((x - this.x0) / this.mm);
    const py = Math.floor((this.y0 - y) / this.mm);
    if (px < 0 || py < 0 || px >= this.w || py >= this.h) return -1;
    return py * this.w + px;
  }
}

/** Pixel-set statistics: centroid and principal axes, in world mm. */
function moments(r: Raster, pix: readonly number[]): { c: Vec2; e1: Vec2; s1: number; s2: number } {
  let sx = 0;
  let sy = 0;
  for (const i of pix) {
    sx += r.x(i);
    sy += r.y(i);
  }
  const n = Math.max(1, pix.length);
  const c = { x: sx / n, y: sy / n };
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const i of pix) {
    const dx = r.x(i) - c.x;
    const dy = r.y(i) - c.y;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  xx /= n;
  yy /= n;
  xy /= n;
  const phi = 0.5 * Math.atan2(2 * xy, xx - yy);
  const e1 = { x: Math.cos(phi), y: Math.sin(phi) };
  const tr = (xx + yy) / 2;
  const det = Math.sqrt(Math.max(0, ((xx - yy) / 2) ** 2 + xy * xy));
  return { c, e1, s1: Math.sqrt(tr + det), s2: Math.sqrt(Math.max(0, tr - det)) };
}

/** A pixel set as a mask on its bounding window (one empty pixel of border). */
function windowMask(r: Raster, pix: readonly number[]): { mask: Mask; x0: number; y0: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const i of pix) {
    const px = i % r.w;
    const py = Math.floor(i / r.w);
    minX = Math.min(minX, px);
    maxX = Math.max(maxX, px);
    minY = Math.min(minY, py);
    maxY = Math.max(maxY, py);
  }
  const x0 = minX - 1;
  const y0 = minY - 1;
  const mask = createMask(maxX - minX + 3, maxY - minY + 3);
  for (const i of pix) mask.data[(Math.floor(i / r.w) - y0) * mask.width + (i % r.w) - x0] = 1;
  return { mask, x0, y0 };
}

/** Inradius of a pixel set, mm (largest distance from a pixel centre to the outside, less half a pixel). */
function pixelInradius(r: Raster, pix: readonly number[]): number {
  if (pix.length === 0) return 0;
  const { mask } = windowMask(r, pix);
  // Big sets — the early cuts — are judged on a
  // half-resolution copy that keeps a block only if all four pixels are set:
  // never larger than the truth, within a pixel of it, and a quarter of the
  // distance-transform work that dominated the tiling time.
  if (pix.length > COARSE_INRADIUS_PX) {
    const w = Math.ceil(mask.width / 2);
    const h = Math.ceil(mask.height / 2);
    const half = createMask(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = (xx: number, yy: number): number =>
          xx < mask.width && yy < mask.height ? (mask.data[yy * mask.width + xx] ?? 0) : 0;
        half.data[y * w + x] =
          at(2 * x, 2 * y) & at(2 * x + 1, 2 * y) & at(2 * x, 2 * y + 1) & at(2 * x + 1, 2 * y + 1);
      }
    }
    const dt = distanceTransform(half);
    let m = 0;
    for (const v of dt.data) if (v > m) m = v;
    return Math.max(0, (m - 0.5) * 2 * r.mm);
  }
  const dt = distanceTransform(mask);
  let m = 0;
  for (const v of dt.data) if (v > m) m = v;
  return (m - 0.5) * r.mm;
}
/**
 * Share of a pixel set's convex hull that it fills (1 for a convex piece). A
 * piece joined by a neck, or with an arm, fills little of it: such pieces
 * fail the height-to-width rule locally and are lost whole.
 */
function solidity(r: Raster, pix: readonly number[]): number {
  if (pix.length === 0) return 0;
  // Only each row's two ends can be hull vertices.
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const i of pix) {
    if (i < top) top = i;
    if (i > bottom) bottom = i;
  }
  top = Math.floor(top / r.w);
  bottom = Math.floor(bottom / r.w);
  const los = new Int32Array(bottom - top + 1).fill(r.w);
  const his = new Int32Array(bottom - top + 1).fill(-1);
  for (const i of pix) {
    const x = i % r.w;
    const k = (i - x) / r.w - top;
    if (x < (los[k] ?? 0)) los[k] = x;
    if (x > (his[k] ?? 0)) his[k] = x;
  }
  const pts: Vec2[] = [];
  for (let k = 0; k < los.length; k++) {
    const row = top + k;
    const lo = los[k] ?? 0;
    const hi = his[k] ?? -1;
    if (hi < 0) continue;
    pts.push(
      { x: lo, y: row - 0.5 },
      { x: lo, y: row + 0.5 },
      { x: hi + 1, y: row - 0.5 },
      { x: hi + 1, y: row + 0.5 },
    );
  }
  const hull = area(convexHull(pts));
  return hull > 0 ? Math.min(1, pix.length / hull) : 1;
}
/** Pixel sets above this size get their inradius from a half-resolution copy. */
const COARSE_INRADIUS_PX = 6000;

/** Parameter interval of the line `p + t·d` inside a convex CCW ring. */
function lineInConvex(poly: Ring, p: Vec2, d: Vec2): [number, number] | null {
  let t0 = Number.NEGATIVE_INFINITY;
  let t1 = Number.POSITIVE_INFINITY;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (!a || !b) continue;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const c0 = ex * (p.y - a.y) - ey * (p.x - a.x);
    const c1 = ex * d.y - ey * d.x;
    if (Math.abs(c1) < 1e-15) {
      if (c0 < 0) return null;
      continue;
    }
    const t = -c0 / c1;
    if (c1 > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
  }
  return t0 < t1 && Number.isFinite(t0) && Number.isFinite(t1) ? [t0, t1] : null;
}

const SIN_RIM = Math.sin((MIN_RIM_CUT_ANGLE_DEG * Math.PI) / 180);

class Cutter {
  readonly r: Raster;
  readonly inB: Uint8Array;
  readonly avail: Uint8Array;
  readonly dtB: Float32Array;
  readonly keepOut: number;
  readonly half: number;
  /** Lengths that shape a tile are multiplied by this: 1 for tiles up to the usual size. */
  readonly unit: number;
  /** Lengths that make up for the raster are multiplied by this: 1 up to a 400 mm board. */
  readonly coarse: number;
  /** Thinnest piece a cut may leave: inradius, mm, before the half gap. */
  readonly minCut: number;
  /** Cone height on pixels along B's outline (where rim tiles stand), else 0. */
  private readonly edgeCone: Float32Array | null;
  dropped = 0;
  /** `oversize` by cell: asked of every cell at every cut. */
  private readonly oversizes = new WeakMap<Cell, { x: number; y: number }>();

  constructor(private readonly input: TilingInput) {
    const r = new Raster(input.grid);
    this.r = r;
    const n = r.w * r.h;
    this.unit = Math.max(1, input.scale);
    this.coarse = coarseScale(input.grid.board);
    this.inB = Uint8Array.from(input.silhouette.data);
    this.dtB = distanceTransform(input.silhouette).data;
    this.half = input.gapMm / 2;
    // The socket disc, padded so its traced edge stays clear of the rule.
    this.keepOut = input.socketMm + Math.max(this.half, 0.8 * this.coarse);
    this.avail = new Uint8Array(n);
    // DT counts to the nearest outside pixel *centre*; B's edge is half a pixel nearer.
    const margin = EDGE_MARGIN_MM * this.coarse;
    const need = margin / r.mm + 1;
    for (let i = 0; i < n; i++) {
      if ((this.dtB[i] ?? 0) < need) continue;
      if (Math.hypot(r.x(i) - input.lamp.x, r.y(i) - input.lamp.y) < this.keepOut) continue;
      this.avail[i] = 1;
    }
    let nAvail = 0;
    for (let i = 0; i < n; i++) nAvail += this.avail[i] ?? 0;
    const perTile = (nAvail * r.mm * r.mm) / Math.max(1, input.tileCount);
    this.minCut = Math.min(
      MIN_CUT_INRADIUS_MM * this.unit,
      Math.max(MIN_CUT_INRADIUS_FLOOR_MM * input.scale, 0.28 * Math.sqrt(perTile)),
    );
    const coneAt = input.coneAt;
    if (coneAt) {
      const edge = (margin + 2 * this.coarse) / r.mm + 1;
      const cone = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        if (this.avail[i] === 1 && (this.dtB[i] ?? 0) <= edge) cone[i] = coneAt(r.x(i), r.y(i));
      }
      this.edgeCone = cone;
    } else this.edgeCone = null;
  }

  availPixels(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.avail.length; i++) if (this.avail[i] === 1) out.push(i);
    return out;
  }

  inside(x: number, y: number): boolean {
    const i = this.r.index(x, y);
    return i >= 0 && this.inB[i] === 1;
  }

  /**
   * Does the cut line, where it runs through `poly`, meet B's edge too nearly
   * along a ray from the lamp? Edges are found by walking the line on B.
   */
  radialAtEdge(poly: Ring, p: Vec2, d: Vec2): boolean {
    const span = lineInConvex(poly, p, d);
    if (!span) return false;
    const { lamp } = this.input;
    const step = this.r.mm / 2;
    let prev: boolean | null = null;
    for (let t = span[0]; t <= span[1]; t += step) {
      const x = p.x + t * d.x;
      const y = p.y + t * d.y;
      const now = this.inside(x, y);
      if (prev !== null && now !== prev) {
        const dx = x - lamp.x;
        const dy = y - lamp.y;
        const rr = Math.hypot(dx, dy);
        if (rr > 1e-9 && Math.abs(d.x * dy - d.y * dx) / rr < SIN_RIM) return true;
      }
      prev = now;
    }
    return false;
  }

  /**
   * Inradius a piece must keep: the spec's 4 mm, or more for a piece on B's
   * outline where the cone is tall — a rim tile stands at the cone height
   * there and must stay within `h ≤ 3·w` (w ≈ 2·inradius).
   */
  needInradius(pix: readonly number[]): number {
    let h = 0;
    if (this.edgeCone) for (const i of pix) h = Math.max(h, this.edgeCone[i] ?? 0);
    return Math.max(this.minCut, h / (2 * MAX_HEIGHT_TO_WIDTH) + 0.5) + this.half;
  }

  /** Split a cell along the line through `p` with normal `nrm`, whatever comes of it. */
  split(cell: Cell, p: Vec2, nrm: Vec2): [Cell, Cell] {
    const a: number[] = [];
    const b: number[] = [];
    for (const i of cell.pix) {
      if ((this.r.x(i) - p.x) * nrm.x + (this.r.y(i) - p.y) * nrm.y >= 0) a.push(i);
      else b.push(i);
    }
    return [
      { poly: clipHalfPlane(cell.poly, p, nrm), pix: a },
      { poly: clipHalfPlane(cell.poly, p, { x: -nrm.x, y: -nrm.y }), pix: b },
    ];
  }

  /**
   * Split a cell along the line through `p` with normal `nrm`. `null` if it
   * breaks a rule; otherwise the halves and a shape score (higher is better:
   * chunky, balanced, few triangles).
   * `beat` is the score to improve on; a cut that cannot gives null too.
   */
  trySplit(
    cell: Cell,
    p: Vec2,
    nrm: Vec2,
    minPx: number,
    beat: number,
  ): { cells: [Cell, Cell]; score: number } | null {
    const [{ poly: pa, pix: a }, { poly: pb, pix: b }] = this.split(cell, p, nrm);
    if (a.length < minPx || b.length < minPx) return null;
    const d = { x: -nrm.y, y: nrm.x };
    if (this.radialAtEdge(cell.poly, p, d)) return null;
    if (pa.length < 3 || pb.length < 3) return null;
    // The distance transforms below are the cost of a cut. Pixels lie inside
    // their cell's convex outline, so its inradius (cheap) bounds theirs from
    // above: most cut lines leave one half too narrow, and fail here.
    const floor = this.minCut + this.half - this.r.mm;
    const wa = convexInradius(pa);
    const wb = convexInradius(pb);
    if (wa < floor || wb < floor) return null;
    const mm2 = this.r.mm * this.r.mm;
    const triangles = (pa.length === 3 ? 1 : 0) + (pb.length === 3 ? 1 : 0);
    const full = Math.min(solidity(this.r, a), solidity(this.r, b));
    /** Compactness: inscribed-circle area over area, 1 for a disc. */
    const compact = (inr: number, n: number): number => (Math.PI * inr * inr) / (n * mm2);
    const cost = 0.3 * triangles + 0.1 * Math.abs(Math.log(a.length / b.length)) + 2 * (1 - full);
    // By the same bound, a cut that cannot beat the best so far.
    if (
      Math.min(compact(wa + this.r.mm, a.length), compact(wb + this.r.mm, b.length)) - cost <=
      beat
    )
      return null;
    const ia = pixelInradius(this.r, a);
    if (ia < this.needInradius(a)) return null;
    const ib = pixelInradius(this.r, b);
    if (ib < this.needInradius(b)) return null;
    const score = Math.min(compact(ia, a.length), compact(ib, b.length)) - cost;
    return {
      cells: [
        { poly: pa, pix: a },
        { poly: pb, pix: b },
      ],
      score,
    };
  }

  /**
   * Turn finished cells into tile outlines: exact where a cell is clear of
   * B's edge and the socket, traced (and clipped to the inset cell) where not.
   */
  tiles(cells: readonly Cell[]): Draft[] {
    const out: Draft[] = [];
    for (const cell of cells) {
      const inset = insetConvex(cell.poly, this.half);
      if (inset.length < 3) {
        this.dropped++;
        continue;
      }
      const keep = cell.pix.filter((i) => pointInRing(inset, { x: this.r.x(i), y: this.r.y(i) }));
      // A cell clear of B's edge and the socket is its own tile, exactly:
      // straight sides, no tracing.
      if (this.wholly(inset, keep.length)) {
        out.push({ ring: inset, pix: keep, clip: inset });
        continue;
      }
      const own = new Set(cell.pix);
      for (const comp of this.components(this.opened(keep))) {
        // Traced from its pixels the tile would stop up to half a pixel short
        // of the cut, and smoothing pulls it in further — cracks of 1.5 mm
        // where 1.2 was asked for. Traced from its pixels grown two pixels
        // into the rest of the cell instead, the outline overshoots every
        // straight cut, and clipping to the inset cell puts each cut exactly
        // g/2 in: the crack is the gap, no wider. Only B's edge and the
        // socket stay traced.
        const ring = this.trace(this.spread(comp, own, 2), inset) ?? this.trace(comp, inset);
        if (ring) out.push({ ring, pix: comp, clip: inset });
        else this.dropped++;
      }
    }
    return out;
  }

  /**
   * `pix` less any part narrower than 2·`OPEN_RADIUS_MM`: the wedge where a
   * course line or a cut meets B's round edge at a shallow angle. Such a tip
   * stands at the minimum height on a footprint a millimetre wide, which the
   * height-to-width rule turns down — and the whole tile with it.
   */
  private opened(pix: readonly number[]): number[] {
    if (pix.length === 0) return [];
    const { mask, x0, y0 } = windowMask(this.r, pix);
    const rad = (OPEN_RADIUS_MM * this.coarse) / this.r.mm;
    const dt = distanceTransform(mask);
    const core = createMask(mask.width, mask.height);
    let any = false;
    for (let k = 0; k < core.data.length; k++) {
      if ((dt.data[k] ?? 0) >= rad + 0.5) {
        core.data[k] = 1;
        any = true;
      }
    }
    if (!any) return [...pix];
    const away = createMask(mask.width, mask.height);
    for (let k = 0; k < away.data.length; k++) away.data[k] = core.data[k] === 1 ? 0 : 1;
    const reach = distanceTransform(away);
    return pix.filter((i) => {
      const k = (Math.floor(i / this.r.w) - y0) * mask.width + (i % this.r.w) - x0;
      return core.data[k] === 1 || (reach.data[k] ?? 0) <= rad + 0.5;
    });
  }

  /** `pix` grown by `steps` pixels (8-neighbourhood), staying inside `within`. */
  private spread(pix: readonly number[], within: ReadonlySet<number>, steps: number): number[] {
    const set = new Set(pix);
    let front = [...pix];
    const w = this.r.w;
    for (let s = 0; s < steps; s++) {
      const next: number[] = [];
      for (const i of front) {
        for (const d of [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]) {
          const j = i + d;
          if (!set.has(j) && within.has(j)) {
            set.add(j);
            next.push(j);
          }
        }
      }
      front = next;
    }
    return [...set];
  }

  /**
   * Is the convex `poly` wholly available — every pixel in it owned (`owned`
   * of them are), and its outline on available pixels too?
   */
  private wholly(poly: Ring, owned: number): boolean {
    let total = 0;
    const clear = forEachPixelInRing(this.input.grid, poly, (i) => {
      total++;
      return this.avail[i] === 1;
    });
    if (!clear || total !== owned || total === 0) return false;
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k];
      const b = poly[(k + 1) % poly.length];
      if (!a || !b) continue;
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (this.r.mm / 2));
      for (let s = 0; s < steps; s++) {
        const i = this.r.index(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
        if (i < 0 || this.avail[i] !== 1) return false;
      }
    }
    return area(poly) >= MIN_AREA_MM2 && inradius(poly) >= MIN_INRADIUS_MM;
  }
  /** A pixel set less its boundary pixels (4-neighbourhood erosion by one). */
  shave(pix: readonly number[]): number[] {
    const set = new Set(pix);
    const w = this.r.w;
    return pix.filter((i) => set.has(i - 1) && set.has(i + 1) && set.has(i - w) && set.has(i + w));
  }

  /** By how much a cell's pixels outgrow the largest tile allowed, along x and y; ≤ 1 both ways fits. */
  oversize(cell: Cell): { x: number; y: number } {
    const max = this.input.maxSize;
    if (!max || cell.pix.length === 0) return { x: 0, y: 0 };
    const known = this.oversizes.get(cell);
    if (known) return known;
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = -1;
    let y0 = Number.POSITIVE_INFINITY;
    let y1 = -1;
    for (const i of cell.pix) {
      const x = i % this.r.w;
      const y = (i - x) / this.r.w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    // The pixels' own width, and one more for what tracing may add.
    const over = {
      x: ((x1 - x0 + 2) * this.r.mm) / max.width,
      y: ((y1 - y0 + 2) * this.r.mm) / max.depth,
    };
    this.oversizes.set(cell, over);
    return over;
  }

  /** 4-connected components of a pixel set. */
  components(pix: readonly number[]): number[][] {
    if (pix.length === 0) return [];
    const { mask, x0, y0 } = windowMask(this.r, pix);
    const seen = new Uint8Array(mask.data.length);
    const comps: number[][] = [];
    const W = mask.width;
    for (let s = 0; s < mask.data.length; s++) {
      if (mask.data[s] !== 1 || seen[s] === 1) continue;
      const comp: number[] = [];
      const stack = [s];
      seen[s] = 1;
      while (stack.length > 0) {
        const k = stack.pop() ?? 0;
        const kx = k % W;
        const ky = Math.floor(k / W);
        comp.push((ky + y0) * this.r.w + kx + x0);
        for (const nb of [k - 1, k + 1, k - W, k + W]) {
          if (mask.data[nb] === 1 && seen[nb] !== 1) {
            seen[nb] = 1;
            stack.push(nb);
          }
        }
      }
      comps.push(comp);
    }
    return comps;
  }

  /** Trace one connected pixel set to a simple CCW ring, clipped exactly to `clip`. */
  trace(pix: readonly number[], clip: Ring | null): Ring | null {
    const mm2 = this.r.mm * this.r.mm;
    if (pix.length * mm2 < MIN_AREA_MM2) return null;
    const { mask, x0, y0 } = windowMask(this.r, pix);
    const rings = traceRings(mask, (x, y) => pixelToWorld(this.input.grid, x + x0, y + y0));
    let outer: Ring | null = null;
    for (const ring of rings) if (!outer || area(ring) > area(outer)) outer = ring;
    if (!outer) return null;
    // A hole inside a tile cannot be printed as one simple footprint.
    for (const ring of rings) if (ring !== outer && area(ring) > 4 * mm2) return null;
    // Pixel stairs: a short running mean along the traced outline (±2 of its
    // half-pixel steps) irons them out while rounding a corner by under a
    // millimetre; straight cuts come back exact from the clip below.
    let ring = toCounterClockwise(
      simplify(runningMean(toCounterClockwise(outer), 2), TRACE_TOLERANCE_MM * this.coarse),
    );
    if (clip) ring = clipToConvex(ring, clip);
    ring = dedupe(ring);
    if (ring.length < 3 || area(ring) < MIN_AREA_MM2 || !isSimple(ring)) {
      return null;
    }
    if (inradius(ring) < MIN_INRADIUS_MM) {
      return null;
    }
    return ring;
  }
}

/** Each vertex replaced by the mean of itself and `k` neighbours either side. */
function runningMean(ring: Ring, k: number): Ring {
  const n = ring.length;
  if (n < 2 * k + 3) return ring;
  return ring.map((_, i) => {
    let x = 0;
    let y = 0;
    for (let d = -k; d <= k; d++) {
      const p = ring[(i + d + n) % n];
      x += p?.x ?? 0;
      y += p?.y ?? 0;
    }
    return { x: x / (2 * k + 1), y: y / (2 * k + 1) };
  });
}

/** Drop consecutive vertices closer than 0.05 mm — clipping leaves pairs. */
function dedupe(ring: Ring): Ring {
  const out: Vec2[] = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.05) out.push(p);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && Math.hypot(first.x - last.x, first.y - last.y) <= 0.05)
    out.pop();
  return out;
}

function boxRing(minX: number, minY: number, maxX: number, maxY: number): Ring {
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

function rot(v: Vec2, a: number): Vec2 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: c * v.x - s * v.y, y: s * v.x + c * v.y };
}

/** One starting cell per connected piece of B, so two halves never share a tile. */
function rootCells(cut: Cutter, pix: readonly number[]): Cell[] {
  const pad = 3 * cut.coarse;
  return cut.components(pix).map((comp) => {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const i of comp) {
      minX = Math.min(minX, cut.r.x(i));
      maxX = Math.max(maxX, cut.r.x(i));
      minY = Math.min(minY, cut.r.y(i));
      maxY = Math.max(maxY, cut.r.y(i));
    }
    return { poly: boxRing(minX - pad, minY - pad, maxX + pad, maxY + pad), pix: comp };
  });
}

/**
 * Shards (photo 3): split the biggest piece with a random line roughly across
 * its long axis until there are enough, like a plate dropped on the floor.
 */
function shardCells(cut: Cutter, input: TilingInput): Cell[] {
  const { rng, lamp } = input;
  const pix = cut.availPixels();
  const mm2 = cut.r.mm * cut.r.mm;
  const target = (pix.length * mm2) / Math.max(1, input.tileCount);
  const minPx = Math.max(MIN_AREA_MM2 * 3 * cut.unit ** 2, 0.3 * target) / mm2;
  const maxLen = 50 * input.scale;
  const cells = rootCells(cut, pix);

  const holdsLamp = (c: Cell): boolean => pointInRing(c.poly, lamp);
  const split = (cell: Cell): [Cell, Cell] | null => {
    const m = moments(cut.r, cell.pix);
    let best: { cells: [Cell, Cell]; score: number } | null = null;
    let valid = 0;
    for (let k = 0; k < SPLIT_CANDIDATES; k++) {
      let p: Vec2;
      let nrm: Vec2;
      const lampCell = holdsLamp(cell);
      if (lampCell && k % 4 >= 2) {
        // Across the lamp's ray at some point of the cell. While the cell
        // still reaches B's edge all round the lamp, a cut through the disc
        // meets that edge along a ray wherever it goes (a convex B round the
        // lamp got no cut at all), so the lamp is first fenced in by cuts
        // that pass it by.
        const i = cell.pix[Math.floor(rng() * cell.pix.length)] ?? 0;
        p = { x: cut.r.x(i), y: cut.r.y(i) };
        const rr = Math.hypot(p.x - lamp.x, p.y - lamp.y);
        const radial = rr > 1e-9 ? { x: (p.x - lamp.x) / rr, y: (p.y - lamp.y) / rr } : m.e1;
        nrm = rot(radial, uniform(rng, -0.4, 0.4));
      } else if (lampCell && k % 4 === 0) {
        // A cell wrapped round the socket would make a tile with a hole: cut
        // through the disc, off-centre, so neither side encloses it.
        const u = rot({ x: 1, y: 0 }, uniform(rng, 0, 2 * Math.PI));
        const off = uniform(rng, 0.3, 0.8) * cut.keepOut;
        p = { x: lamp.x + u.x * off, y: lamp.y + u.y * off };
        nrm = u;
      } else {
        // Roughly across the long axis, so pieces stay chunky, never strips.
        // Through the middle when it can; the lamp usually sits there too and
        // a cut through it meets the outline along a ray, so later tries take
        // any point of the cell, and some cut across the lamp's ray instead.
        if (k < SPLIT_CANDIDATES / 4) {
          const along = uniform(rng, -0.3, 0.3) * m.s1;
          const across = uniform(rng, -0.2, 0.2) * m.s2;
          p = {
            x: m.c.x + m.e1.x * along - m.e1.y * across,
            y: m.c.y + m.e1.y * along + m.e1.x * across,
          };
        } else {
          const i = cell.pix[Math.floor(rng() * cell.pix.length)] ?? 0;
          p = { x: cut.r.x(i), y: cut.r.y(i) };
        }
        const edgeCut = k % 2 === 1 ? edgeToEdge(cell.poly, m.e1, rng) : null;
        if (edgeCut) {
          // Joining two non-adjacent sides never saws off a corner, so both
          // halves keep four or more sides — the shards of photo 3, not the
          // triangles random lines make.
          p = edgeCut.p;
          nrm = edgeCut.n;
        } else if (k % 3 === 2) {
          const rr = Math.hypot(p.x - lamp.x, p.y - lamp.y);
          const radial = rr > 1e-9 ? { x: (p.x - lamp.x) / rr, y: (p.y - lamp.y) / rr } : m.e1;
          nrm = rot(radial, uniform(rng, -0.5, 0.5));
        } else nrm = rot(m.e1, uniform(rng, -0.7, 0.7));
      }
      const res = cut.trySplit(cell, p, nrm, minPx, best?.score ?? Number.NEGATIVE_INFINITY);
      if (res) {
        valid++;
        if (!best || res.score > best.score) best = res;
      }
      // Each valid cut costs two distance transforms: the best of a handful
      // is as good as the best of a dozen.
      if (best && (valid >= SPLIT_ENOUGH || k >= SPLIT_CANDIDATES / 2)) break;
    }
    return best ? best.cells : null;
  };
  const extent = (c: Cell): number => {
    const b = bounds(c.poly);
    return Math.max(b.maxX - b.minX, b.maxY - b.minY);
  };

  // Largest first, until the count is met; then anything still too long or
  // still wrapped round the socket.
  for (let guard = 0; guard < 4 * input.tileCount + 50; guard++) {
    let pick = -1;
    let best = 0;
    const want = cells.length < input.tileCount;
    cells.forEach((c, i) => {
      if (c.final) return;
      const over = cut.oversize(c);
      const pressing = holdsLamp(c) || extent(c) > maxLen || over.x > 1 || over.y > 1;
      const size = c.pix.length * (pressing ? 4 : 1);
      if ((want || pressing) && size > best) {
        best = size;
        pick = i;
      }
    });
    const cell = cells[pick];
    if (!cell) break;
    const res = split(cell);
    if (res) cells.splice(pick, 1, ...res);
    else cell.final = true;
  }
  return cells;
}

/**
 * Cut on every cell too large for the printer. The usual cutter leaves a
 * few: a shard no good cut was found for. Good cuts are tried first, then the least
 * bad: a crack that shows a little light beats a tile nobody can print.
 */
function cutToSize(cut: Cutter, cells: readonly Cell[], input: TilingInput): Cell[] {
  if (!input.maxSize) return [...cells];
  const { rng } = input;
  const out: Cell[] = [];
  // Last first off the stack, so the tiles keep the order they were cut in.
  const todo = [...cells].reverse();
  // Every cut takes at least a third off the side it is made on.
  for (let cell = todo.pop(); cell; cell = todo.pop()) {
    const over = cut.oversize(cell);
    if (over.x <= 1 && over.y <= 1) {
      out.push(cell);
      continue;
    }
    const alongX = over.x >= over.y;
    const b = bounds(cell.pix.map((i) => ({ x: cut.r.x(i), y: cut.r.y(i) })));
    const lineAt = (share: number): Vec2 => ({
      x: b.minX + (alongX ? share : 0.5) * (b.maxX - b.minX),
      y: b.minY + (alongX ? 0.5 : share) * (b.maxY - b.minY),
    });
    const across = alongX ? { x: 1, y: 0 } : { x: 0, y: 1 };
    let halves: [Cell, Cell] | null = null;
    for (let k = 0; k < 12 && !halves; k++) {
      halves =
        cut.trySplit(
          cell,
          lineAt(uniform(rng, 0.36, 0.64)),
          rot(across, uniform(rng, -0.25, 0.25)),
          1,
          Number.NEGATIVE_INFINITY,
        )?.cells ?? null;
    }
    halves ??= cut.split(cell, lineAt(uniform(rng, 0.42, 0.58)), across);
    todo.push(...halves);
  }
  return out;
}

/**
 * A line through points on two non-adjacent sides of a convex ring, the sides
 * chosen so the line runs roughly across `axis` (the long axis). `null` for a
 * triangle, which has no such pair.
 */
function edgeToEdge(poly: Ring, axis: Vec2, rng: Rng): { p: Vec2; n: Vec2 } | null {
  const n = poly.length;
  if (n < 4) return null;
  let best: { p: Vec2; n: Vec2; s: number } | null = null;
  for (let tries = 0; tries < 4; tries++) {
    const i = Math.floor(rng() * n);
    const j = (i + 2 + Math.floor(rng() * (n - 3))) % n;
    const a0 = poly[i];
    const a1 = poly[(i + 1) % n];
    const b0 = poly[j];
    const b1 = poly[(j + 1) % n];
    if (!a0 || !a1 || !b0 || !b1) continue;
    const fa = uniform(rng, 0.25, 0.75);
    const fb = uniform(rng, 0.25, 0.75);
    const p = { x: a0.x + fa * (a1.x - a0.x), y: a0.y + fa * (a1.y - a0.y) };
    const q = { x: b0.x + fb * (b1.x - b0.x), y: b0.y + fb * (b1.y - b0.y) };
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1e-9) continue;
    const d = { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
    // Across the long axis: the line's direction nearly normal to it.
    const s = 1 - Math.abs(d.x * axis.x + d.y * axis.y);
    if (!best || s > best.s) best = { p, n: { x: -d.y, y: d.x }, s };
  }
  return best ? { p: best.p, n: best.n } : null;
}

/**
 * Two traced outlines near each other (round the socket, say) can come out a
 * hair closer than the gap. Shave the
 * smaller tile of such a pair a pixel at a time and re-trace it; drop it only
 * if that does not open the gap.
 */
function enforceGaps(
  cut: Cutter,
  drafts: Draft[],
  gap: number,
): { rings: Ring[]; dropped: number } {
  const tiles = drafts.map((d) => ({ ...d, box: bounds(d.ring), alive: true }));
  let dropped = 0;
  const close = (i: number, j: number): boolean => {
    const a = tiles[i];
    const b = tiles[j];
    if (!a || !b || !a.alive || !b.alive || !boundsOverlap(a.box, b.box, gap)) return false;
    // Strictly closer than the gap, less rounding: two straight cuts sit at
    // exactly the gap, and counting that as "too close" shaved and re-traced
    // nearly every tile, widening every crack by a pixel or two.
    return ringDistance(a.ring, b.ring) < gap - 1e-6;
  };
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      for (let attempt = 0; attempt < 3 && close(i, j); attempt++) {
        const ti = tiles[i];
        const tj = tiles[j];
        if (!ti || !tj) break;
        const k = area(ti.ring) < area(tj.ring) ? i : j;
        const t = tiles[k];
        if (!t) break;
        const pix = cut.shave(t.pix);
        const ring = pix.length > 0 ? cut.trace(pix, t.clip) : null;
        if (ring) tiles[k] = { ring, pix, clip: t.clip, box: bounds(ring), alive: true };
        else t.alive = false;
      }
      if (close(i, j)) {
        const ti = tiles[i];
        const tj = tiles[j];
        if (ti && tj) (area(ti.ring) < area(tj.ring) ? ti : tj).alive = false;
      }
    }
  }
  for (const t of tiles) if (!t.alive) dropped++;
  return { rings: tiles.filter((t) => t.alive).map((t) => t.ring), dropped };
}

/** Cut B into tiles. Deterministic for a given `rng` state. */
export function tileSilhouette(input: TilingInput): Tiling {
  const cut = new Cutter(input);
  const cells = cutToSize(cut, shardCells(cut, input), input);
  const raw = cut.tiles(cells);
  const { rings, dropped } = enforceGaps(cut, raw, input.gapMm);
  return {
    rings,
    avail: cut.avail,
    inB: cut.inB,
    dropped: cut.dropped + dropped,
    keepOutMm: cut.keepOut,
  };
}
