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
import { SOCKET_KEEP_OUT_MM } from './scene';
import { type Ring, type Vec2 } from './types';

export type TileStyle = 'shards' | 'masonry';

/** A gap may meet B's edge no closer to the ray from the lamp than this. */
export const MIN_RIM_CUT_ANGLE_DEG = 22;
/** Tiles stay this far inside B, so tracing slop never pokes past its edge. */
const EDGE_MARGIN_MM = 0.5;
/** Douglas–Peucker tolerance for traced tile outlines, after smoothing. */
const TRACE_TOLERANCE_MM = 0.1;
/** Spec §6.2: a cut may not leave a piece thinner than this (inradius). */
const MIN_CUT_INRADIUS_MM = 4;
const SPLIT_CANDIDATES = 40;

export interface TilingInput {
  readonly grid: GridSpec;
  /** B on the solver grid. */
  readonly silhouette: Mask;
  readonly lamp: Vec2;
  readonly gapMm: number;
  readonly style: TileStyle;
  /** Tiles to aim for. */
  readonly tileCount: number;
  /** Board size ÷ 400 mm: tile sizes are specified at a 400 mm board. */
  readonly scale: number;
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
  // Big sets — the early cuts of shards, whole courses — are judged on a
  // half-resolution copy that keeps a block only if all four pixels are set:
  // never larger than the truth, within a pixel of it, and a quarter of the
  // distance-transform work that dominated the tiling time.
  if (pix.length > COARSE_INRADIUS_PX) {
    const w = Math.ceil(mask.width / 2);
    const h = Math.ceil(mask.height / 2);
    const half = createMask(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = (xx: number, yy: number): number => (xx < mask.width && yy < mask.height ? mask.data[yy * mask.width + xx] ?? 0 : 0);
        half.data[y * w + x] = at(2 * x, 2 * y) & at(2 * x + 1, 2 * y) & at(2 * x, 2 * y + 1) & at(2 * x + 1, 2 * y + 1);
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
  /** Cone height on pixels along B's outline (where rim tiles stand), else 0. */
  private readonly edgeCone: Float32Array | null;
  dropped = 0;

  constructor(private readonly input: TilingInput) {
    const r = new Raster(input.grid);
    this.r = r;
    const n = r.w * r.h;
    this.inB = Uint8Array.from(input.silhouette.data);
    this.dtB = distanceTransform(input.silhouette).data;
    this.half = input.gapMm / 2;
    // The socket disc, padded so its traced edge stays clear of the 15 mm rule.
    this.keepOut = SOCKET_KEEP_OUT_MM + Math.max(this.half, 0.8);
    this.avail = new Uint8Array(n);
    // DT counts to the nearest outside pixel *centre*; B's edge is half a pixel nearer.
    const need = EDGE_MARGIN_MM / r.mm + 1;
    for (let i = 0; i < n; i++) {
      if ((this.dtB[i] ?? 0) < need) continue;
      if (Math.hypot(r.x(i) - input.lamp.x, r.y(i) - input.lamp.y) < this.keepOut) continue;
      this.avail[i] = 1;
    }
    const coneAt = input.coneAt;
    if (coneAt) {
      const edge = (EDGE_MARGIN_MM + 2) / r.mm + 1;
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
    return Math.max(MIN_CUT_INRADIUS_MM, h / (2 * MAX_HEIGHT_TO_WIDTH) + 0.5) + this.half;
  }

  /**
   * Split a cell along the line through `p` with normal `nrm`. `null` if it
   * breaks a rule; otherwise the halves and a shape score (higher is better:
   * chunky, balanced, few triangles).
   */
  trySplit(cell: Cell, p: Vec2, nrm: Vec2, minPx: number): { cells: [Cell, Cell]; score: number } | null {
    const a: number[] = [];
    const b: number[] = [];
    for (const i of cell.pix) {
      if ((this.r.x(i) - p.x) * nrm.x + (this.r.y(i) - p.y) * nrm.y >= 0) a.push(i);
      else b.push(i);
    }
    if (a.length < minPx || b.length < minPx) return null;
    const d = { x: -nrm.y, y: nrm.x };
    if (this.radialAtEdge(cell.poly, p, d)) return null;
    const ia = pixelInradius(this.r, a);
    const ib = pixelInradius(this.r, b);
    if (ia < this.needInradius(a) || ib < this.needInradius(b)) return null;
    const pa = clipHalfPlane(cell.poly, p, nrm);
    const pb = clipHalfPlane(cell.poly, p, { x: -nrm.x, y: -nrm.y });
    if (pa.length < 3 || pb.length < 3) return null;
    const mm2 = this.r.mm * this.r.mm;
    // Compactness: inscribed-circle area over area, 1 for a disc.
    const ca = (Math.PI * ia * ia) / (a.length * mm2);
    const cb = (Math.PI * ib * ib) / (b.length * mm2);
    const triangles = (pa.length === 3 ? 1 : 0) + (pb.length === 3 ? 1 : 0);
    const score = Math.min(ca, cb) - 0.3 * triangles - 0.1 * Math.abs(Math.log(a.length / b.length));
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
      for (const comp of this.components(keep)) {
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

  /** Is outline point `p` on B's outer edge — nothing of B farther out along its ray from the lamp? */
  isOuterEdge(p: Vec2): boolean {
    const { lamp } = this.input;
    const rr = Math.hypot(p.x - lamp.x, p.y - lamp.y);
    if (rr < 1e-9) return false;
    const ux = (p.x - lamp.x) / rr;
    const uy = (p.y - lamp.y) / rr;
    const reach = Math.hypot(this.input.grid.board.width, this.input.grid.board.height);
    for (let t = rr + 2; t < reach; t += this.r.mm) {
      if (this.inside(lamp.x + t * ux, lamp.y + t * uy)) return false;
    }
    return true;
  }

  /** A pixel set less its boundary pixels (4-neighbourhood erosion by one). */
  shave(pix: readonly number[]): number[] {
    const set = new Set(pix);
    const w = this.r.w;
    return pix.filter((i) => set.has(i - 1) && set.has(i + 1) && set.has(i - w) && set.has(i + w));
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
    let ring = toCounterClockwise(simplify(runningMean(toCounterClockwise(outer), 2), TRACE_TOLERANCE_MM));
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
  if (out.length > 1 && first && last && Math.hypot(first.x - last.x, first.y - last.y) <= 0.05) out.pop();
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
  const pad = 3;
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
  const minPx = Math.max(MIN_AREA_MM2 * 3, 0.3 * target) / mm2;
  const maxLen = 50 * input.scale;
  const cells = rootCells(cut, pix);

  const holdsLamp = (c: Cell): boolean => pointInRing(c.poly, lamp);
  const split = (cell: Cell): [Cell, Cell] | null => {
    const m = moments(cut.r, cell.pix);
    let best: { cells: [Cell, Cell]; score: number } | null = null;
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
          p = { x: m.c.x + m.e1.x * along - m.e1.y * across, y: m.c.y + m.e1.y * along + m.e1.x * across };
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
      const res = cut.trySplit(cell, p, nrm, minPx);
      if (res && (!best || res.score > best.score)) best = res;
      if (best && k >= SPLIT_CANDIDATES / 2) break;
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
      const pressing = holdsLamp(c) || extent(c) > maxLen;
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
 * Masonry (photo 5): coursed bricks laid over the whole of B — a few degrees
 * off level, joints staggered with ±5° wobble — and simply cut off by B's
 * round edge, ragged, the way the photo's bricks run out to the rim. There is
 * no separate rim course: an even ring of slanted bricks round the outline
 * read as a rosette.
 *
 * Only one thing is adjusted for the light: a crack that meets B's *outer*
 * edge nearly along a ray from the lamp would let a spoke of light through
 * the rim into the picture. A course line doing that (they all do, near the
 * lamp's height at the sides) is skewed for its last brick: it kinks 28–38°
 * at a joint about a course from the edge. A joint doing that (near the top
 * and bottom) is shifted, or failing that slanted.
 */
function masonryCells(cut: Cutter, input: TilingInput): Cell[] {
  const all = cut.availPixels();
  const mm2 = cut.r.mm * cut.r.mm;
  const target = (all.length * mm2) / Math.max(1, input.tileCount);
  // A brick about 2.2 courses long: course height from the area per tile.
  const course = Math.min(24 * input.scale, Math.max(9 * input.scale, Math.sqrt(target / 2.2)));
  const cells: Cell[] = [];
  // Courses laid separately on each piece of B, so each starts with a whole
  // course against its own straight edge (the trench), not a sliver.
  for (const comp of cut.components(all)) cells.push(...courses(cut, comp, course, input));
  return cells;
}

interface Line {
  /** Through `p`, with unit normal `n`; "above" is `(q − p)·n ≥ 0`. */
  readonly p: Vec2;
  readonly n: Vec2;
}

function side(l: Line, x: number, y: number): number {
  return (x - l.p.x) * l.n.x + (y - l.p.y) * l.n.y;
}

/**
 * The last stretch of a course line, from `x0` outwards (`dir` = ±1 in x),
 * replaced by `line`. The course on the side the skew bends towards loses
 * that corner; the other gains it as the end of its own end brick, which
 * starts at a joint at exactly `x0`.
 */
interface EndSkew {
  readonly x0: number;
  readonly dir: number;
  readonly line: Line;
}

/** A course line: its normal points into the course above it. */
interface Boundary {
  readonly base: Line;
  readonly ends: readonly EndSkew[];
}

function aboveBoundary(b: Boundary, x: number, y: number): boolean {
  for (const e of b.ends) if ((x - e.x0) * e.dir > 0) return side(e.line, x, y) >= 0;
  return side(b.base, x, y) >= 0;
}

/**
 * Split `pix` into consecutive bands between `lines` (sorted, each "above"
 * the last) and merge any band too thin to print into its fuller neighbour by
 * dropping the line between them — never a `fixed` one. Returns the
 * surviving lines and, per band between line i and i+1, its pixels.
 */
function bands<T>(
  r: Raster,
  pix: readonly number[],
  lines: T[],
  above: (l: T, x: number, y: number) => boolean,
  need: (part: readonly number[]) => number,
  fixed: (l: T) => boolean = () => false,
): { lines: T[]; parts: number[][] } {
  let ls = [...lines];
  const stuck = new Set<number>();
  // Each pass either stops or drops a line, so this ends.
  for (;;) {
    const parts: number[][] = ls.slice(1).map(() => []);
    for (const i of pix) {
      const x = r.x(i);
      const y = r.y(i);
      let k = 0;
      for (;;) {
        const next = ls[k + 1];
        if (k + 2 >= ls.length || next === undefined || !above(next, x, y)) break;
        k++;
      }
      parts[k]?.push(i);
    }
    let worst = -1;
    let worstGap = 0;
    parts.forEach((part, k) => {
      if (part.length === 0 || stuck.has(k)) return;
      const short = need(part) - pixelInradius(r, part);
      if (short > worstGap) {
        worstGap = short;
        worst = k;
      }
    });
    if (worst < 0 || ls.length <= 2) return { lines: ls, parts };
    // Drop the band's line shared with its fuller neighbour, if it may go.
    const below = parts[worst - 1]?.length ?? -1;
    const aboveN = parts[worst + 1]?.length ?? -1;
    const order = aboveN >= below ? [worst + 1, worst] : [worst, worst + 1];
    const drop = order.find((d) => {
      const l = ls[d];
      return d > 0 && d < ls.length - 1 && l !== undefined && !fixed(l);
    });
    if (drop === undefined) {
      stuck.add(worst);
      continue;
    }
    ls = ls.filter((_, k) => k !== drop);
    stuck.clear();
  }
}

/** Where a line leaves or enters B, walking it across `span` in steps of half a pixel. */
function crossings(cut: Cutter, p: Vec2, d: Vec2, t0: number, t1: number): { q: Vec2; t: number; entering: boolean }[] {
  const out: { q: Vec2; t: number; entering: boolean }[] = [];
  const step = cut.r.mm / 2;
  let prev: boolean | null = null;
  for (let t = t0; t <= t1; t += step) {
    const q = { x: p.x + t * d.x, y: p.y + t * d.y };
    const now = cut.inside(q.x, q.y);
    if (prev !== null && now !== prev) out.push({ q, t, entering: now });
    prev = now;
  }
  return out;
}

/** Does a crack along `d` at `q` run within the rim-cut angle of the lamp's ray? */
function alongRay(lamp: Vec2, q: Vec2, d: Vec2): boolean {
  const dx = q.x - lamp.x;
  const dy = q.y - lamp.y;
  const rr = Math.hypot(dx, dy);
  return rr > 1e-9 && Math.abs(d.x * dy - d.y * dx) / rr < SIN_RIM;
}

/**
 * Coursed bricks over one connected pixel set: courses a little off level,
 * joints staggered with a few degrees of wobble, any course or brick too
 * thin to print (B's edge cuts slivers) merged into its neighbour, and every
 * crack kept off the lamp's rays where it meets B's outer edge.
 */
function courses(cut: Cutter, pix: readonly number[], course: number, input: TilingInput): Cell[] {
  const { r } = cut;
  const { rng, lamp } = input;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  for (const i of pix) {
    minY = Math.min(minY, r.y(i));
    maxY = Math.max(maxY, r.y(i));
    minX = Math.min(minX, r.x(i));
    maxX = Math.max(maxX, r.x(i));
  }
  const big = boxRing(minX - 5, minY - 5, maxX + 5, maxY + 5);
  const cx = (minX + maxX) / 2;
  const need = (part: readonly number[]): number => cut.needInradius(part);
  const level = (y0: number, deg: number): Line => {
    const t = Math.tan((deg * Math.PI) / 180);
    return { p: { x: cx, y: y0 }, n: normalise({ x: -t, y: 1 }) };
  };
  // Course lines tilted ≤ 2.5° so neighbours never meet inside B, laid from
  // whichever end of the piece is a long straight edge (the trench) so a
  // whole course sits against it, not a sliver merged into a slab.
  let rowLo = 0;
  let rowHi = 0;
  for (const i of pix) {
    if (r.y(i) < minY + r.mm / 2) rowLo++;
    if (r.y(i) > maxY - r.mm / 2) rowHi++;
  }
  const down = rowHi > rowLo;
  const ys: number[] = [];
  let y = down ? maxY + 2 * r.mm : minY - 2 * r.mm;
  ys.push(y);
  while (down ? y > minY - 2 * r.mm : y < maxY + 2 * r.mm) {
    y += (down ? -1 : 1) * course * uniform(rng, 0.8, 1.2);
    ys.push(y);
  }
  ys.sort((a, b) => a - b);
  const raw: Line[] = ys.map((yy, k) => level(yy, k === 0 || k === ys.length - 1 ? 0 : uniform(rng, -2.5, 2.5)));
  // Merge thin courses on the plain lines first, then skew the survivors.
  const merged = bands(r, pix, raw, (l, x, yy) => side(l, x, yy) >= 0, need);
  /** Joints a course must have at exactly x (the start of a gained end brick). */
  const gains = new Map<number, number[]>();
  const boundaries: Boundary[] = merged.lines.map((base, k) => {
    if (k === 0 || k === merged.lines.length - 1) return { base, ends: [] };
    const d = { x: base.n.y, y: -base.n.x };
    const ends: EndSkew[] = [];
    for (const c of crossings(cut, base.p, d, minX - 6 - base.p.x, maxX + 6 - base.p.x)) {
      if (!cut.isOuterEdge(c.q) || !alongRay(lamp, c.q, d)) continue;
      const dir = c.entering ? -1 : 1;
      const len = course * uniform(rng, 0.75, 0.95);
      const x0 = c.q.x - dir * len;
      const k0 = { x: x0, y: base.p.y + ((x0 - base.p.x) * -base.n.x) / base.n.y };
      // Bend towards whichever course leaves the skew clear of the rays.
      const beta = uniform(rng, 28, 38) * (Math.PI / 180);
      const first = rng() < 0.5 ? 1 : -1;
      for (const bend of [first, -first]) {
        const sd = rot({ x: dir * d.x, y: dir * d.y }, bend * dir * beta);
        const exit = crossings(cut, k0, sd, 0, 3 * course).find((e) => !e.entering);
        if (exit && alongRay(lamp, exit.q, sd)) continue;
        let n = { x: -sd.y, y: sd.x };
        if (n.y < 0) n = { x: -n.x, y: -n.y };
        ends.push({ x0, dir, line: { p: k0, n } });
        // Bending up, the course below gains the corner; bending down, above.
        const gainer = bend > 0 ? k - 1 : k;
        gains.set(gainer, [...(gains.get(gainer) ?? []), x0]);
        break;
      }
    }
    return { base, ends };
  });

  // Pixels to courses, through the skewed boundaries.
  const layer: number[][] = boundaries.slice(1).map(() => []);
  for (const i of pix) {
    const x = r.x(i);
    const yy = r.y(i);
    let k = 0;
    for (;;) {
      const next = boundaries[k + 1];
      if (k + 2 >= boundaries.length || next === undefined || !aboveBoundary(next, x, yy)) break;
      k++;
    }
    layer[k]?.push(i);
  }

  const ko = cut.keepOut;
  const out: Cell[] = [];
  for (let k = 0; k + 1 < boundaries.length; k++) {
    const lo = boundaries[k];
    const hi = boundaries[k + 1];
    const part = layer[k] ?? [];
    if (!lo || !hi || part.length === 0) continue;
    const midY = (lo.base.p.y + hi.base.p.y) / 2;
    // No joint across the socket disc: the brick there is long and the disc
    // bites it in two, rather than leaving offcuts too small to print.
    const nearDisc = Math.abs(midY - lamp.y) < ko + course;
    const banLo = lamp.x - ko - 0.6 * course;
    const banHi = lamp.x + ko + 0.6 * course;
    const fixedX = gains.get(k) ?? [];
    const strip = clipHalfPlane(clipHalfPlane(big, lo.base.p, lo.base.n), hi.base.p, neg(hi.base.n));
    const joints: (Line & { fixed?: boolean })[] = fixedX.map((x) => ({
      p: { x, y: midY },
      n: { x: 1, y: 0 },
      fixed: true,
    }));
    let x = minX - 5 - uniform(rng, 0, 2.5 * course);
    while (x < maxX + 5) {
      x += course * uniform(rng, 1.2, 3.2);
      if (nearDisc && x > banLo && x < banHi) x = banHi + uniform(rng, 0, 0.5 * course);
      if (fixedX.some((f) => Math.abs(f - x) < 0.7 * course)) continue;
      // Shift a joint that meets the outer edge along a ray; slant it if
      // shifting does not help.
      let joint: Line | null = null;
      for (let tries = 0; tries < 8 && !joint; tries++) {
        const xx = tries < 6 ? x + (tries === 0 ? 0 : uniform(rng, -0.4, 0.4) * course) : x;
        const deg = tries < 6 ? uniform(rng, -5, 5) : (tries === 6 ? 1 : -1) * uniform(rng, 25, 32);
        const cand = { p: { x: xx, y: midY }, n: rot({ x: 1, y: 0 }, deg * (Math.PI / 180)) };
        const d = { x: -cand.n.y, y: cand.n.x };
        const span = lineSpan(strip, cand.p, d);
        const bad = span
          ? crossings(cut, cand.p, d, span[0], span[1]).some((c) => cut.isOuterEdge(c.q) && alongRay(lamp, c.q, d))
          : false;
        if (!bad) joint = cand;
      }
      if (joint) joints.push(joint);
    }
    joints.sort((a, b) => a.p.x - b.p.x);
    const left: Line = { p: { x: minX - 10, y: midY }, n: { x: 1, y: 0 } };
    const right: Line = { p: { x: maxX + 10, y: midY }, n: { x: 1, y: 0 } };
    const res = bands(
      r,
      part,
      [left, ...joints, right],
      (l, px, py) => side(l, px, py) >= 0,
      need,
      (l) => (l as { fixed?: boolean }).fixed === true,
    );
    for (let j = 0; j + 1 < res.lines.length; j++) {
      const a = res.lines[j];
      const b = res.lines[j + 1];
      const own = res.parts[j] ?? [];
      if (!a || !b || own.length === 0) continue;
      let poly = clipHalfPlane(big, a.p, a.n);
      poly = clipHalfPlane(poly, b.p, neg(b.n));
      poly = clipCourseSide(poly, r, own, lo, false);
      poly = clipCourseSide(poly, r, own, hi, true);
      if (poly.length >= 3) out.push({ poly: toCounterClockwise(poly), pix: own });
    }
  }
  return out;
}

function neg(v: Vec2): Vec2 {
  return { x: -v.x, y: -v.y };
}

/**
 * Clip a brick by the course line on one side of it (`upper`: the line above
 * it). The straight line, unless the brick lies wholly past a skew's kink;
 * and the skew too, if any of it lies past the kink — for the course that
 * loses the corner that is both half-planes, for the one that gains it (its
 * end brick starts at the kink) the skew alone. Both are convex.
 */
function clipCourseSide(poly: Ring, r: Raster, own: readonly number[], b: Boundary, upper: boolean): Ring {
  const flip = (n: Vec2): Vec2 => (upper ? neg(n) : n);
  let out = poly;
  let wholly = false;
  for (const e of b.ends) {
    let past = 0;
    for (const i of own) if ((r.x(i) - e.x0) * e.dir > 0) past++;
    if (past === 0) continue;
    out = clipHalfPlane(out, e.line.p, flip(e.line.n));
    if (past === own.length) wholly = true;
  }
  return wholly ? out : clipHalfPlane(out, b.base.p, flip(b.base.n));
}

/** Parameter interval of the line `p + t·d` inside a convex ring (any winding). */
function lineSpan(poly: Ring, p: Vec2, d: Vec2): [number, number] | null {
  return lineInConvex(toCounterClockwise(poly), p, d);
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

function normalise(v: Vec2): Vec2 {
  const l = Math.hypot(v.x, v.y);
  return { x: v.x / l, y: v.y / l };
}

/**
 * Two traced outlines near each other (round the socket, say) can come out a
 * hair closer than the gap. Shave the
 * smaller tile of such a pair a pixel at a time and re-trace it; drop it only
 * if that does not open the gap.
 */
function enforceGaps(cut: Cutter, drafts: Draft[], gap: number): { rings: Ring[]; dropped: number } {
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
  const cells = input.style === 'masonry' ? masonryCells(cut, input) : shardCells(cut, input);
  const raw = cut.tiles(cells);
  const { rings, dropped } = enforceGaps(cut, raw, input.gapMm);
  return { rings, avail: cut.avail, inB: cut.inB, dropped: cut.dropped + dropped, keepOutMm: cut.keepOut };
}
