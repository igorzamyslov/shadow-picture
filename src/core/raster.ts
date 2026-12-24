/**
 * Raster helpers: masks, world↔pixel grids, polygon rasterisation, morphology,
 * exact distance transforms and disc convolution.
 *
 * Rasters are an implementation detail of the solver. Nothing rasterised
 * survives into the exported geometry — tiles are always smooth polygons — so
 * grid resolution costs accuracy, never blockiness.
 */

import { type Ring, type Vec2, type BoardExtents } from './types';

export interface RasterImage {
  readonly width: number;
  readonly height: number;
  /** RGBA, length `width * height * 4`. */
  readonly data: Uint8ClampedArray;
}

/** A binary mask. `1` means inside / dark / material. */
export interface Mask {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** A scalar field over the same pixel layout as a {@link Mask}. */
export interface Field {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

/**
 * Maps a pixel grid onto a region of the board plane.
 *
 * Pixel `(0, 0)` is the top-left corner of the region, so `v` runs top-down to
 * match image conventions while world `+y` runs up.
 */
export interface GridSpec {
  readonly width: number;
  readonly height: number;
  readonly board: BoardExtents;
}

const REC_709_R = 0.2126;
const REC_709_G = 0.7152;
const REC_709_B = 0.0722;

/** RGBA → binary mask by luminance threshold. Transparent counts as white. */
export function binarize(image: RasterImage, threshold: number): Mask {
  const { width, height, data } = image;
  const count = width * height;
  if (data.length < count * 4) {
    throw new Error(`Image data length ${String(data.length)} < expected ${String(count * 4)}`);
  }
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const k = i * 4;
    const a = data[k + 3] ?? 0;
    const luminance =
      a === 0
        ? 255
        : REC_709_R * (data[k] ?? 0) + REC_709_G * (data[k + 1] ?? 0) + REC_709_B * (data[k + 2] ?? 0);
    out[i] = luminance < threshold ? 1 : 0;
  }
  return { width, height, data: out };
}

export function aspectRatio(size: { width: number; height: number }): number {
  return size.width / size.height;
}

export function createMask(width: number, height: number): Mask {
  return { width, height, data: new Uint8Array(width * height) };
}

export function createField(width: number, height: number): Field {
  return { width, height, data: new Float32Array(width * height) };
}

export function maskGet(mask: Mask, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) return false;
  return (mask.data[y * mask.width + x] ?? 0) === 1;
}

export function countTrue(mask: Mask): number {
  let n = 0;
  for (const v of mask.data) if (v === 1) n++;
  return n;
}

/** Nearest-neighbour resample onto a new pixel size. */
export function resampleMask(mask: Mask, width: number, height: number): Mask {
  const out = createMask(width, height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(Math.floor(((y + 0.5) / height) * mask.height), mask.height - 1);
    for (let x = 0; x < width; x++) {
      const sx = Math.min(Math.floor(((x + 0.5) / width) * mask.width), mask.width - 1);
      out.data[y * width + x] = mask.data[sy * mask.width + sx] ?? 0;
    }
  }
  return out;
}

/**
 * A grid covering the board at roughly `targetLongSide` pixels on its longer
 * axis, with pixels kept square so distances in pixels are isotropic.
 */
export function gridForBoard(board: BoardExtents, targetLongSide: number): GridSpec {
  const long = Math.max(board.width, board.height);
  const scale = targetLongSide / long;
  return {
    width: Math.max(4, Math.round(board.width * scale)),
    height: Math.max(4, Math.round(board.height * scale)),
    board,
  };
}

/** Millimetres per pixel. Pixels are square by construction of {@link gridForBoard}. */
export function mmPerPixel(spec: GridSpec): number {
  return spec.board.width / spec.width;
}

/** World point → fractional pixel coordinates. */
export function worldToPixel(spec: GridSpec, p: Vec2): Vec2 {
  return {
    x: ((p.x + spec.board.width / 2) / spec.board.width) * spec.width,
    y: ((spec.board.height / 2 - p.y) / spec.board.height) * spec.height,
  };
}

/** Pixel centre → world point. */
export function pixelToWorld(spec: GridSpec, px: number, py: number): Vec2 {
  return {
    x: ((px + 0.5) / spec.width - 0.5) * spec.board.width,
    y: (0.5 - (py + 0.5) / spec.height) * spec.board.height,
  };
}

/**
 * Scanline-fill a ring into a mask, OR-ing into whatever is already there.
 *
 * Even-odd rule, sampling at pixel centres. Callers wanting antialiased
 * coverage should rasterise at a higher resolution and downsample.
 */
export function rasterizeRing(spec: GridSpec, ring: Ring, out: Mask): void {
  const n = ring.length;
  if (n < 3) return;
  const px: number[] = [];
  const py: number[] = [];
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of ring) {
    const q = worldToPixel(spec, p);
    px.push(q.x);
    py.push(q.y);
    if (q.y < minY) minY = q.y;
    if (q.y > maxY) maxY = q.y;
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(spec.height - 1, Math.ceil(maxY));
  const crossings: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    const sampleY = y + 0.5;
    crossings.length = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ay = py[i];
      const by = py[j];
      const ax = px[i];
      const bx = px[j];
      if (ay === undefined || by === undefined || ax === undefined || bx === undefined) continue;
      if (ay > sampleY === by > sampleY) continue;
      const t = (sampleY - ay) / (by - ay);
      crossings.push(ax + t * (bx - ax));
    }
    if (crossings.length < 2) continue;
    crossings.sort((a, b) => a - b);
    for (let c = 0; c + 1 < crossings.length; c += 2) {
      const x0 = crossings[c];
      const x1 = crossings[c + 1];
      if (x0 === undefined || x1 === undefined) continue;
      const from = Math.max(0, Math.ceil(x0 - 0.5));
      const to = Math.min(spec.width - 1, Math.floor(x1 - 0.5));
      const row = y * spec.width;
      for (let x = from; x <= to; x++) out.data[row + x] = 1;
    }
  }
}

/**
 * Visit every pixel whose centre lies inside `ring` (even-odd), without
 * allocating a full-size mask. The visitor returns `false` to stop early, which
 * is what makes rejecting thousands of candidate footprints cheap.
 *
 * Returns `false` if the visitor stopped the walk.
 */
export function forEachPixelInRing(
  spec: GridSpec,
  ring: Ring,
  visit: (index: number, px: number, py: number) => boolean,
): boolean {
  const n = ring.length;
  if (n < 3) return true;
  const px: number[] = [];
  const py: number[] = [];
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of ring) {
    const q = worldToPixel(spec, p);
    px.push(q.x);
    py.push(q.y);
    if (q.y < minY) minY = q.y;
    if (q.y > maxY) maxY = q.y;
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(spec.height - 1, Math.ceil(maxY));
  const crossings: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    const sampleY = y + 0.5;
    crossings.length = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ay = py[i] ?? 0;
      const by = py[j] ?? 0;
      if (ay > sampleY === by > sampleY) continue;
      const ax = px[i] ?? 0;
      const bx = px[j] ?? 0;
      crossings.push(ax + ((sampleY - ay) / (by - ay)) * (bx - ax));
    }
    if (crossings.length < 2) continue;
    crossings.sort((a, b) => a - b);
    for (let c = 0; c + 1 < crossings.length; c += 2) {
      const from = Math.max(0, Math.ceil((crossings[c] ?? 0) - 0.5));
      const to = Math.min(spec.width - 1, Math.floor((crossings[c + 1] ?? 0) - 0.5));
      const row = y * spec.width;
      for (let x = from; x <= to; x++) {
        if (!visit(row + x, x, y)) return false;
      }
    }
  }
  return true;
}

/** A grid over the board at (very nearly) `mmPerPx` millimetres per pixel. */
export function gridAtResolution(board: BoardExtents, mmPerPx: number): GridSpec {
  return gridForBoard(board, Math.max(board.width, board.height) / mmPerPx);
}

/** Rasterise a ring into a fresh mask of the grid's size. */
export function ringToMask(spec: GridSpec, ring: Ring): Mask {
  const mask = createMask(spec.width, spec.height);
  rasterizeRing(spec, ring, mask);
  return mask;
}

/** Bounding box of the pixels equal to `value`, grown by `pad` and clipped; null if none. */
function valueBox(
  mask: Mask,
  value: number,
  pad: number,
): { x0: number; y0: number; x1: number; y1: number } | null {
  const { width, height, data } = mask;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let first = -1;
    for (let x = 0; x < width; x++) {
      if (data[row + x] === value) {
        first = x;
        break;
      }
    }
    if (first < 0) continue;
    let last = first;
    for (let x = width - 1; x > first; x--) {
      if (data[row + x] === value) {
        last = x;
        break;
      }
    }
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < 0) return null;
  return {
    x0: Math.max(0, x0 - pad),
    y0: Math.max(0, y0 - pad),
    x1: Math.min(width - 1, x1 + pad),
    y1: Math.min(height - 1, y1 + pad),
  };
}

/**
 * Squared distance, in pixels², from every pixel of the window
 * `[x0, x1] × [y0, y1]` of `mask` to the nearest pixel of the window whose
 * value differs from `inside` (`inside` pixels are the ones measured).
 *
 * With `maxDist`, distances beyond it may come back as any larger number: a
 * caller that only compares with a radius saves most of the work.
 */
function windowDistanceSq(
  mask: Mask,
  inside: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  maxDist = Number.POSITIVE_INFINITY,
): Float64Array {
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const INF = 1e20;
  const sq = new Float64Array(width * height);
  // Along the rows the nearest differing pixel is found by a sweep either way.
  // Kept transposed, so the column pass below reads memory in order.
  const near = new Int32Array(width * height);
  const FAR = 1 << 28;
  for (let y = 0; y < height; y++) {
    const src = (y + y0) * mask.width + x0;
    let run = FAR;
    for (let x = 0; x < width; x++) {
      run = mask.data[src + x] === inside ? run + 1 : 0;
      near[x * height + y] = run;
    }
    run = FAR;
    for (let x = width - 1; x >= 0; x--) {
      run = mask.data[src + x] === inside ? run + 1 : 0;
      const i = x * height + y;
      if (run < (near[i] ?? 0)) near[i] = run;
    }
  }
  // Down the columns, the lower envelope of the parabolas the rows leave
  // (Felzenszwalb & Huttenlocher). Pixels whose row has nothing near enough
  // raise no parabola.
  const cap = Math.min(maxDist, FAR - 1);
  const v = new Int32Array(height);
  const fv = new Float64Array(height);
  const z = new Float64Array(height + 1);
  for (let x = 0; x < width; x++) {
    const col = x * height;
    let k = -1;
    let zeros = 0;
    for (let q = 0; q < height; q++) {
      const g = near[col + q] ?? 0;
      if (g > cap) continue;
      if (g === 0) zeros++;
      const fq = g * g;
      let from = -INF;
      while (k >= 0) {
        const vk = v[k] ?? 0;
        from = (fq + q * q - ((fv[k] ?? 0) + vk * vk)) / (2 * (q - vk));
        if (from > (z[k] ?? 0)) break;
        k--;
        from = -INF;
      }
      k++;
      v[k] = q;
      fv[k] = fq;
      z[k] = from;
    }
    if (zeros === height) continue;
    if (k < 0) {
      for (let q = 0; q < height; q++) sq[q * width + x] = INF;
      continue;
    }
    const last = k;
    z[last + 1] = INF;
    k = 0;
    for (let q = 0; q < height; q++) {
      while (k < last && (z[k + 1] ?? INF) < q) k++;
      const dq = q - (v[k] ?? 0);
      sq[q * width + x] = dq * dq + (fv[k] ?? 0);
    }
  }
  return sq;
}

/**
 * Exact Euclidean distance transform, in pixels, from every pixel to the
 * nearest `0` pixel. Inside pixels get positive distances, outside get `0`.
 *
 * Felzenszwalb & Huttenlocher's two-pass lower-envelope algorithm: O(n) per
 * row and per column, exact rather than the usual chamfer approximation.
 * Only the inside pixels' bounding box, grown by one, is transformed: the
 * ring round it is all `0` (or the raster's edge), so no nearer `0` lies
 * beyond it — same result, a fraction of the work on a small shape.
 */
export function distanceTransform(mask: Mask): Field {
  const { width, height } = mask;
  const out = createField(width, height);
  const box = valueBox(mask, 1, 1);
  if (!box) return out;
  const sq = windowDistanceSq(mask, 1, box.x0, box.y0, box.x1, box.y1);
  const ww = box.x1 - box.x0 + 1;
  for (let y = box.y0; y <= box.y1; y++) {
    const row = (y - box.y0) * ww - box.x0;
    for (let x = box.x0; x <= box.x1; x++) out.data[y * width + x] = Math.sqrt(sq[row + x] ?? 0);
  }
  return out;
}

/**
 * Bring a distance transform up to date after some pixels inside the box
 * `[x0, x1] × [y0, y1]` turned from `1` to `0`: exactly what
 * `distanceTransform(mask)` would now give, but only the neighbourhood the
 * new zeros can reach is worked out again. `maxDist` is the largest value in
 * `dt`; a pixel further than that from the box has something nearer already.
 */
export function shrinkDistance(
  dt: Field,
  mask: Mask,
  box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number },
  maxDist: number,
): void {
  const pad = Math.ceil(maxDist) + 1;
  const x0 = Math.max(0, box.x0 - pad);
  const y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(mask.width - 1, box.x1 + pad);
  const y1 = Math.min(mask.height - 1, box.y1 + pad);
  if (x1 < x0 || y1 < y0) return;
  const sq = windowDistanceSq(mask, 1, x0, y0, x1, y1);
  const ww = x1 - x0 + 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * mask.width + x;
      const d = Math.sqrt(sq[(y - y0) * ww + x - x0] ?? 0);
      if (d < (dt.data[i] ?? 0)) dt.data[i] = d;
    }
  }
}

/** Morphological erosion by a disc of `radiusPx`, via the distance transform. */
export function erode(mask: Mask, radiusPx: number): Mask {
  if (radiusPx <= 0) return mask;
  const out = createMask(mask.width, mask.height);
  const box = valueBox(mask, 1, 1);
  if (!box) return out;
  const r2 = radiusPx * radiusPx;
  const sq = windowDistanceSq(mask, 1, box.x0, box.y0, box.x1, box.y1, radiusPx);
  const ww = box.x1 - box.x0 + 1;
  for (let y = box.y0; y <= box.y1; y++) {
    const row = (y - box.y0) * ww - box.x0;
    for (let x = box.x0; x <= box.x1; x++) out.data[y * mask.width + x] = (sq[row + x] ?? 0) > r2 ? 1 : 0;
  }
  return out;
}

/**
 * Morphological dilation by a disc of `radiusPx`. Only the dark pixels'
 * bounding box grown by the radius can change, so only it is transformed.
 */
export function dilate(mask: Mask, radiusPx: number): Mask {
  if (radiusPx <= 0) return mask;
  const out = createMask(mask.width, mask.height);
  const box = valueBox(mask, 1, Math.ceil(radiusPx) + 1);
  if (!box) return out;
  const r2 = radiusPx * radiusPx;
  // Distance from each light pixel to the nearest dark one.
  const sq = windowDistanceSq(mask, 0, box.x0, box.y0, box.x1, box.y1, radiusPx);
  const ww = box.x1 - box.x0 + 1;
  for (let y = box.y0; y <= box.y1; y++) {
    const row = (y - box.y0) * ww - box.x0;
    for (let x = box.x0; x <= box.x1; x++) out.data[y * mask.width + x] = (sq[row + x] ?? 0) <= r2 ? 1 : 0;
  }
  return out;
}

/**
 * Convolve a field with a uniform disc of `radiusPx`, normalised to preserve a
 * constant signal. This is the exact soft-shadow operator for a flat occluder
 * under a uniform disc source (CONCEPT.md §2).
 *
 * Implemented with per-row prefix sums: each disc row is a box sum evaluated in
 * O(1), so the whole convolution is O(width · height · radius).
 */
export function discBlur(field: Field, radiusPx: number): Field {
  const { width, height } = field;
  if (radiusPx < 0.5) return { width, height, data: Float32Array.from(field.data) };
  const r = Math.min(radiusPx, Math.max(width, height));
  const rInt = Math.ceil(r);

  // Row prefix sums, with one extra column so `P[x1] - P[x0]` needs no bounds
  // special-casing at the right edge.
  const stride = width + 1;
  const prefix = new Float64Array(stride * height);
  for (let y = 0; y < height; y++) {
    const src = y * width;
    const dst = y * stride;
    let run = 0;
    for (let x = 0; x < width; x++) {
      run += field.data[src + x] ?? 0;
      prefix[dst + x + 1] = run;
    }
  }

  // Half-width of the disc at each row offset, and the total area we divide by.
  const halfWidths = new Int32Array(2 * rInt + 1);
  let discArea = 0;
  for (let dy = -rInt; dy <= rInt; dy++) {
    const inner = r * r - dy * dy;
    const hw = inner > 0 ? Math.floor(Math.sqrt(inner)) : -1;
    halfWidths[dy + rInt] = hw;
    if (hw >= 0) discArea += 2 * hw + 1;
  }
  if (discArea <= 0) return { width, height, data: Float32Array.from(field.data) };

  const out = createField(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = -rInt; dy <= rInt; dy++) {
        const hw = halfWidths[dy + rInt] ?? -1;
        if (hw < 0) continue;
        // Clamp the sampled row to the edge so the board's border does not act
        // as an artificial light source.
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        const base = sy * stride;
        const x0 = Math.max(0, x - hw);
        const x1 = Math.min(width, x + hw + 1);
        sum += (prefix[base + x1] ?? 0) - (prefix[base + x0] ?? 0);
        // Rows clipped by the left/right edge lose samples; replace them with
        // the nearest in-bounds value so constant fields stay constant.
        const missingLeft = x - hw < 0 ? hw - x : 0;
        const missingRight = x + hw + 1 > width ? x + hw + 1 - width : 0;
        if (missingLeft > 0) sum += missingLeft * (field.data[sy * width] ?? 0);
        if (missingRight > 0) sum += missingRight * (field.data[sy * width + width - 1] ?? 0);
      }
      out.data[y * width + x] = sum / discArea;
    }
  }
  return out;
}

/** Convert a mask to a 0/1 field. */
export function maskToField(mask: Mask): Field {
  const out = createField(mask.width, mask.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = mask.data[i] === 1 ? 1 : 0;
  return out;
}

/**
 * Label each `1` pixel with the index of the nearest seed, or `-1` outside the
 * mask. This is a discrete Voronoi partition restricted to the mask, which
 * handles holes and disconnected regions for free.
 */
export function nearestSeedLabels(
  spec: GridSpec,
  mask: Mask,
  seeds: readonly Vec2[],
): Int32Array {
  const out = new Int32Array(mask.width * mask.height).fill(-1);
  if (seeds.length === 0) return out;
  const seedPx = seeds.map((s) => worldToPixel(spec, s));
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      const idx = y * mask.width + x;
      if (mask.data[idx] !== 1) continue;
      let best = -1;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let s = 0; s < seedPx.length; s++) {
        const sp = seedPx[s];
        if (!sp) continue;
        const dx = x + 0.5 - sp.x;
        const dy = y + 0.5 - sp.y;
        const d = dx * dx + dy * dy;
        if (d < bestDist) {
          bestDist = d;
          best = s;
        }
      }
      out[idx] = best;
    }
  }
  return out;
}

/** Extract the pixels carrying `label` as a standalone mask. */
export function labelToMask(labels: Int32Array, label: number, width: number, height: number): Mask {
  const out = createMask(width, height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = labels[i] === label ? 1 : 0;
  return out;
}
