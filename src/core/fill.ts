/**
 * The inner fill: low chips packed between the rim and the lamp, which draw
 * nothing and make the cluster the heap of offcuts it should look like.
 */

import { chipLength, isNearRotationallySymmetric, makeChip } from './chips';
import { type Candidate, type Cluster } from './cluster';
import { area, bounds, centroid, closestPair, distanceToSegment, pointInRing } from './polygon';
import { binOfDirection } from './profile';
import { uniform } from './random';
import {
  type GridSpec,
  type Mask,
  createMask,
  distanceTransform,
  gridAtResolution,
  mmPerPixel,
  pixelToWorld,
  shrinkDistance,
  worldToPixel,
} from './raster';
import { MIN_INRADIUS_MM } from './rules';
import { DEFAULT_LAMP_HEIGHT_MM, socketRadius } from './scene';
import { type Ring, type TopPlane, type Vec2 } from './types';

/** Pitch of the free-space raster the inner fill packs into. */
const FILL_PITCH_MM = 1;
/** Chip shapes tried per hole; the largest that fits is kept. */
const INNER_TRIES = 12;
const CORE_SHARE = 0.3;

/** Inclusive pixel bounds. */
interface PixelBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A window of a board grid: same pixels, offset, so a small zone costs only its own size. */
interface SubGrid {
  readonly width: number;
  readonly height: number;
  readonly pitch: number;
  world(px: number, py: number): Vec2;
  /** Fractional pixel coordinates of a world point, as `worldToPixel`. */
  pixel(p: Vec2): Vec2;
}

function subGrid(grid: GridSpec, minX: number, minY: number, maxX: number, maxY: number): SubGrid {
  const a = worldToPixel(grid, { x: minX, y: maxY });
  const b = worldToPixel(grid, { x: maxX, y: minY });
  const x0 = Math.max(0, Math.floor(a.x));
  const y0 = Math.max(0, Math.floor(a.y));
  const x1 = Math.min(grid.width - 1, Math.ceil(b.x));
  const y1 = Math.min(grid.height - 1, Math.ceil(b.y));
  return {
    width: Math.max(1, x1 - x0 + 1),
    height: Math.max(1, y1 - y0 + 1),
    pitch: mmPerPixel(grid),
    world: (px, py) => pixelToWorld(grid, px + x0, py + y0),
    pixel: (p) => {
      const q = worldToPixel(grid, p);
      return { x: q.x - x0, y: q.y - y0 };
    },
  };
}

/** The same plane moved with a footprint, so the tilt stays put on the chip. */
function shiftPlane(plane: { z0: number; gx: number; gy: number }, from: Ring, to: Ring): TopPlane {
  const a = from[0];
  const b = to[0];
  if (!a || !b) return plane;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return { z0: plane.z0 - plane.gx * dx - plane.gy * dy, gx: plane.gx, gy: plane.gy };
}

/**
 * Low chips filling the cluster (amendment 7). Photos 1 and 7 are a heap of
 * chunky offcuts, near-touching right up to the bulb; dropping chips at
 * random spots left gaps as wide as the pieces and an empty ring round the
 * lamp. So the fill packs: each new chip goes into the largest hole left in
 * the zone between the socket and ρ·b₁ (a distance transform of the free
 * space on a raster of 1 mm, or a 25th of a chip), is tried at several sizes
 * and turns and the largest that fits is kept, then slid to 1–3 mm from its
 * nearest neighbour.
 * Tops are low planes tilted in random directions, always under the cone.
 */
export function fillCluster(s: Cluster, budget: number): void {
  const unit = s.unit(s.chip);
  const board = gridAtResolution(s.scene.board, FILL_PITCH_MM * unit);
  // The zone is a small part of the board: work in a window round it, so
  // the distance transform and the scans each pass are over that alone.
  let reach = 0;
  for (let b = 0; b < s.bins; b++) {
    const r1 = s.run(b, 0);
    if (r1 && s.needsRim(b)) reach = Math.max(reach, s.rho * r1.b);
  }
  const fg = subGrid(board, s.cx - reach - 2 * unit, s.cy - reach - 2 * unit, s.cx + reach + 2 * unit, s.cy + reach + 2 * unit);
  const pitch = mmPerPixel(board);
  const socket = socketRadius(s.scene);
  const free = createMask(fg.width, fg.height);
  for (let py = 0; py < fg.height; py++) {
    for (let px = 0; px < fg.width; px++) {
      const w = fg.world(px, py);
      const r = Math.hypot(w.x - s.cx, w.y - s.cy);
      if (r < socket || r > reach) continue;
      const bin = binOfDirection(s.bins, w.x - s.cx, w.y - s.cy);
      const r1 = s.run(bin, 0);
      if (!r1 || !s.needsRim(bin) || r > s.rho * r1.b) continue;
      free.data[py * fg.width + px] = 1;
    }
  }
  for (const p of s.placed) blockRing(free, fg, p.piece.footprint, s.gap);
  const coreCap = Math.floor(CORE_SHARE * budget);
  let core = s.placed.filter((p) => isCore(s, p.piece.footprint)).length;
  const field = distanceTransform(free);
  const dt = field.data;
  // Distances only ever shrink, so a pixel too shallow to be a spot in the
  // smallest hole still worth filling stays out for good.
  const smallest = MIN_INRADIUS_MM * unit;
  const least = 0.85 * ((smallest + s.gap) / pitch + 0.5);
  let live: number[] = [];
  for (let i = 0; i < dt.length; i++) if ((dt[i] ?? 0) >= least) live.push(i);
  for (let guard = 0; guard < 6 * budget + 60 && s.placed.length < budget; guard++) {
    let max = 0;
    live = live.filter((i) => {
      const v = dt[i] ?? 0;
      if (v > max) max = v;
      return v >= least;
    });
    // The hole must hold a chip of inradius ≥ 2 mm (more where chips are
    // large: crumbs between them are only work) plus the gap all round.
    const hole = (max - 0.5) * pitch;
    if (hole < smallest + s.gap) break;
    // Any spot nearly as deep as the deepest, so the fill is not a lattice.
    const spots = live.filter((i) => (dt[i] ?? 0) >= 0.85 * max);
    const spot = spots[Math.floor(s.rng() * spots.length)] ?? 0;
    const radius = ((dt[spot] ?? 0) - 0.5) * pitch;
    const centre = fg.world(spot % fg.width, Math.floor(spot / fg.width));
    let best: Candidate | null = null;
    for (let k = 0; k < INNER_TRIES; k++) {
      // Big first; the hole's width caps the chip's, its length is free so a
      // long chip can lie along an elongated hole.
      const len = chipLength(s.rng, s.chip, s.size * 0.92 ** Math.floor(k / 3));
      const width = Math.min(len / (1.5 + 1.5 * s.rng() ** 2), 2 * (radius - s.gap) - uniform(s.rng, 0, 1.5) * unit);
      if (width < (2 * MIN_INRADIUS_MM + 0.5) * unit) continue;
      const ring = makeChip(s.rng, centre, uniform(s.rng, 0, Math.PI), Math.max(len, width * 1.5), width, unit);
      if (isNearRotationallySymmetric(ring)) continue;
      if (isCore(s, ring) && core >= coreCap) continue;
      const c = s.evaluate(ring, 'inner', innerPlane(s, ring), 0);
      if (c && (!best || area(c.ring) > area(best.ring))) best = c;
    }
    if (!best) {
      // Nothing fits here: close this spot so the next pass looks elsewhere.
      shrinkDistance(field, free, blockDisc(free, fg, centre, Math.max(2 * pitch, 0.5 * radius)), max);
      continue;
    }
    const moved = nestle(s, best.ring);
    if (moved !== best.ring) {
      const c = best.plane ? s.evaluate(moved, 'inner', shiftPlane(best.plane, best.ring, moved), 0) : null;
      if (c) best = c;
    }
    if (isCore(s, best.ring)) core++;
    s.place(best);
    const idx = s.placed.length - 1;
    s.grow(idx, s.growCap(idx), s.nearGap());
    shrinkDistance(field, free, blockRing(free, fg, s.placed[idx]?.piece.footprint ?? best.ring, s.gap), max);
  }
}

/** A low top tilted 4–18° in a random direction, 4–12 mm high at the centroid (at the usual chip size). */
function innerPlane(s: Cluster, ring: Ring): TopPlane {
  const c = centroid(ring);
  // Relief grows with the chips, as far as the lamp's height leaves room for
  // it; a tilt must not outrun it, or the low side of a wide chip is a sheet.
  const unit = s.unit(s.chip);
  const rise = Math.max(1, Math.min(unit, s.lz / DEFAULT_LAMP_HEIGHT_MM));
  const h0 = uniform(s.rng, 4, 12) * rise;
  const tilt = (uniform(s.rng, 4, 18) * Math.PI) / 180;
  const dir = uniform(s.rng, 0, 2 * Math.PI);
  const slope = (Math.tan(tilt) * rise) / unit;
  const gx = slope * Math.cos(dir);
  const gy = slope * Math.sin(dir);
  return { z0: h0 - gx * c.x - gy * c.y, gx, gy };
}

/** Mark free-space pixels within `pad` of a footprint as taken; returns the box they lie in. */
function blockRing(free: Mask, fg: SubGrid, ring: Ring, pad: number): PixelBox {
  const box = bounds(ring);
  const pitch = fg.pitch;
  const p0 = fg.pixel({ x: box.minX - pad - pitch, y: box.maxY + pad + pitch });
  const p1 = fg.pixel({ x: box.maxX + pad + pitch, y: box.minY - pad - pitch });
  const reach = pad + pitch / 2;
  const x0 = Math.max(0, Math.floor(p0.x));
  const y0 = Math.max(0, Math.floor(p0.y));
  const x1 = Math.min(fg.width - 1, Math.ceil(p1.x));
  const y1 = Math.min(fg.height - 1, Math.ceil(p1.y));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const i = py * fg.width + px;
      if (free.data[i] !== 1) continue;
      const w = fg.world(px, py);
      if (pointInRing(ring, w)) {
        free.data[i] = 0;
        continue;
      }
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k];
        const b = ring[(k + 1) % ring.length];
        if (a && b && distanceToSegment(w, a, b) < reach) {
          free.data[i] = 0;
          break;
        }
      }
    }
  }
  return { x0, y0, x1, y1 };
}

function blockDisc(free: Mask, fg: SubGrid, c: Vec2, radius: number): PixelBox {
  const n = Math.ceil(radius / fg.pitch) + 1;
  const p = fg.pixel(c);
  for (let dy = -n; dy <= n; dy++) {
    for (let dx = -n; dx <= n; dx++) {
      const x = Math.floor(p.x) + dx;
      const y = Math.floor(p.y) + dy;
      if (x < 0 || y < 0 || x >= fg.width || y >= fg.height) continue;
      const w = fg.world(x, y);
      if (Math.hypot(w.x - c.x, w.y - c.y) <= radius) free.data[y * fg.width + x] = 0;
    }
  }
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  return { x0: x - n, y0: y - n, x1: x + n, y1: y + n };
}

/** Inside half the cluster radius on its own ray — the "core" of spec §5.2. */
function isCore(s: Cluster, ring: Ring): boolean {
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p.x / ring.length;
    y += p.y / ring.length;
  }
  const hit = s.run(binOfDirection(s.bins, x - s.cx, y - s.cy), 0);
  if (!hit) return false;
  return Math.hypot(x - s.cx, y - s.cy) < 0.5 * s.rho * hit.b;
}

/** Slide a chip towards its nearest placed neighbour until 1–3 mm apart. */
function nestle(s: Cluster, ring: Ring): Ring {
  let nearest: { d: number; from: Vec2; to: Vec2 } | null = null;
  for (const p of s.placed) {
    const c = closestPair(ring, p.piece.footprint);
    if (!nearest || c.d < nearest.d) nearest = c;
  }
  if (!nearest || nearest.d <= 3 || nearest.d > 60 * s.unit(s.chip)) return ring;
  const want = uniform(s.rng, Math.max(s.gap, 1), 3);
  const move = nearest.d - want;
  const ux = (nearest.to.x - nearest.from.x) / nearest.d;
  const uy = (nearest.to.y - nearest.from.y) / nearest.d;
  return ring.map((p) => ({ x: p.x + ux * move, y: p.y + uy * move }));
}
