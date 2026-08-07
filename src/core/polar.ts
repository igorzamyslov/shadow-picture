/**
 * Cut the target into annular sectors about the bulb axis.
 *
 * This is the decomposition the physics asks for. Scaling about the bulb axis
 * preserves angles, so a piece whose base is an arc sector `[r0, r0+t] × [θ1,
 * θ2]`, standing from the board up to magnification `m`, sweeps exactly the
 * annular sector `[r0, m·(r0+t)] × [θ1, θ2]`. Radial coverage therefore comes
 * out seamless by construction — the gaps that plagued a pebble partition can
 * only appear between angular neighbours, and blur closes those.
 *
 * The consequence for piece count is the good part: one sector, however long
 * radially, needs exactly one piece. Merging angular neighbours that want the
 * same radial run then collapses a smooth shape into a handful of wide arcs.
 */

import { type GridSpec, type Mask, mmPerPixel, worldToPixel } from './raster';
import { type Ring, type Vec2 } from './types';

/** One merged run: an angular wedge wanting shadow over a radial interval. */
export interface Sector {
  readonly thetaStart: number;
  readonly thetaEnd: number;
  /** Inner radius the shadow must start at, in mm. */
  readonly innerRadius: number;
  /** Outer radius the shadow must reach, in mm. */
  readonly outerRadius: number;
}

export interface PolarOptions {
  /** Angular bins to sample. Finer follows the outline better and merges less. */
  readonly angularBins?: number;
  /**
   * Radial endpoints are snapped to this grid before merging, in mm. Coarser
   * merges more aggressively — fewer, wider pieces — at the cost of following
   * the outline less exactly. Blur hides an error of about this size.
   */
  readonly radialQuantMm?: number;
  /** Widest single piece, in radians. Stops one arc swallowing a whole ring. */
  readonly maxSectorRadians?: number;
  /** Ignore runs shorter than this, in mm. */
  readonly minRunMm?: number;
  /** Start sampling from this radius outward, in mm. */
  readonly minRadiusMm?: number;
}

const DEFAULTS: Required<PolarOptions> = {
  angularBins: 180,
  radialQuantMm: 6,
  maxSectorRadians: Math.PI / 5,
  minRunMm: 4,
  minRadiusMm: 0,
};

/**
 * Sample the target along one ray and return the radial intervals where it is
 * dark.
 */
function runsAlongRay(
  grid: GridSpec,
  target: Mask,
  axis: Vec2,
  theta: number,
  minRadius: number,
  maxRadius: number,
  stepMm: number,
): { start: number; end: number }[] {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const runs: { start: number; end: number }[] = [];
  let open: number | null = null;
  for (let r = minRadius; r <= maxRadius; r += stepMm) {
    const p = worldToPixel(grid, { x: axis.x + r * cos, y: axis.y + r * sin });
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    const dark =
      x >= 0 && y >= 0 && x < grid.width && y < grid.height && target.data[y * grid.width + x] === 1;
    if (dark && open === null) open = r;
    if (!dark && open !== null) {
      runs.push({ start: open, end: r });
      open = null;
    }
  }
  if (open !== null) runs.push({ start: open, end: maxRadius });
  return runs;
}

/**
 * Decompose the target into merged annular sectors.
 *
 * Each angular bin's dark runs are snapped to a radial grid, then consecutive
 * bins carrying an identical snapped run are merged into one sector. Snapping
 * is what makes merging possible at all: without it, two neighbouring rays over
 * a smooth curve differ by a fraction of a millimetre and nothing ever matches.
 */
export function decomposePolar(
  grid: GridSpec,
  target: Mask,
  axis: Vec2,
  options: PolarOptions = {},
): Sector[] {
  const o = { ...DEFAULTS, ...options };
  const maxRadius = Math.hypot(grid.wall.width, grid.wall.height) / 2;
  const stepMm = Math.max(0.25, mmPerPixel(grid) * 0.7);
  const binWidth = (2 * Math.PI) / o.angularBins;
  const tolerance = Math.max(0.5, o.radialQuantMm);

  /**
   * A sector under construction. Its radii are the running mean of the bins
   * merged into it so far. Matching on a tolerance rather than on snapped
   * equality matters: over a smooth curve two neighbouring rays differ by a
   * fraction of a millimetre, and exact equality almost never holds, so every
   * sector would come out one bin wide.
   */
  interface Open {
    inner: number;
    outer: number;
    count: number;
    startBin: number;
    endBin: number;
  }
  const finished: Sector[] = [];
  let open: Open[] = [];

  const close = (s: Open): void => {
    finished.push({
      thetaStart: s.startBin * binWidth,
      thetaEnd: (s.endBin + 1) * binWidth,
      innerRadius: s.inner,
      outerRadius: s.outer,
    });
  };

  for (let bin = 0; bin < o.angularBins; bin++) {
    const theta = (bin + 0.5) * binWidth;
    const runs = runsAlongRay(grid, target, axis, theta, o.minRadiusMm, maxRadius, stepMm).filter(
      (run) => run.end - run.start >= o.minRunMm,
    );

    const next: Open[] = [];
    const claimed = new Set<number>();
    for (const s of open) {
      // Would *extending* overshoot? Testing the current width instead lets a
      // sector grow one bin past the cap whenever the cap is not a whole
      // number of bins.
      const tooWide = (s.endBin - s.startBin + 2) * binWidth > o.maxSectorRadians;
      let best = -1;
      let bestCost = Infinity;
      if (!tooWide) {
        for (let i = 0; i < runs.length; i++) {
          const run = runs[i];
          if (!run || claimed.has(i)) continue;
          const cost = Math.abs(run.start - s.inner) + Math.abs(run.end - s.outer);
          if (Math.abs(run.start - s.inner) <= tolerance && Math.abs(run.end - s.outer) <= tolerance && cost < bestCost) {
            bestCost = cost;
            best = i;
          }
        }
      }
      const run = best >= 0 ? runs[best] : undefined;
      if (run) {
        claimed.add(best);
        s.inner = (s.inner * s.count + run.start) / (s.count + 1);
        s.outer = (s.outer * s.count + run.end) / (s.count + 1);
        s.count++;
        s.endBin = bin;
        next.push(s);
      } else {
        close(s);
      }
    }
    for (let i = 0; i < runs.length; i++) {
      if (claimed.has(i)) continue;
      const run = runs[i];
      if (!run) continue;
      next.push({ inner: run.start, outer: run.end, count: 1, startBin: bin, endBin: bin });
    }
    open = next;
  }
  for (const s of open) close(s);
  return finished;
}

/** An annular sector as a closed ring, wound counter-clockwise. */
export function sectorRing(
  axis: Vec2,
  innerRadius: number,
  outerRadius: number,
  thetaStart: number,
  thetaEnd: number,
  /** Arc segments per side. Scaled from the arc length by the caller. */
  segments = 6,
): Ring {
  const steps = Math.max(2, segments);
  const out: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = thetaStart + ((thetaEnd - thetaStart) * i) / steps;
    out.push({ x: axis.x + outerRadius * Math.cos(t), y: axis.y + outerRadius * Math.sin(t) });
  }
  // A sector reaching the axis is a pie slice, and its inner arc collapses to a
  // single point. Emitting it once matters: repeated identical vertices leave
  // zero-length edges that stall ear-clipping and leave holes in the printed
  // mesh.
  if (innerRadius <= 1e-6) {
    out.push({ x: axis.x, y: axis.y });
    return out;
  }
  for (let i = steps; i >= 0; i--) {
    const t = thetaStart + ((thetaEnd - thetaStart) * i) / steps;
    out.push({ x: axis.x + innerRadius * Math.cos(t), y: axis.y + innerRadius * Math.sin(t) });
  }
  return out;
}

/** Arc segments enough to keep a sector's curve smooth at the given radius. */
export function segmentsForArc(radius: number, radians: number, chordMm = 3): number {
  return Math.max(2, Math.ceil((radius * Math.abs(radians)) / Math.max(0.5, chordMm)));
}

/** Mid-angle of a sector, for orienting leans and taper. */
export function sectorMidAngle(sector: Sector): number {
  return (sector.thetaStart + sector.thetaEnd) / 2;
}
