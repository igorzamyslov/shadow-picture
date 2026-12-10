/**
 * Scoring a solved assembly against its target (spec §8, amendment 9).
 *
 * Everything is scored on board not covered by a footprint — you cannot see
 * shadow under a piece. The headline is how much of the picture beyond the
 * cluster stays lit, because the first-run outline error alone hides missing
 * strays and cracks between chips.
 */

import { type Heightfield } from './heightfield';
import { perimeter } from './polygon';
import { binOfDirection, percentile } from './profile';
import { type Field } from './raster';
import { type Metrics, type Piece, type PolarProfile, type RunCoverage, type Scene } from './types';

/** Rim chips sit at ρ·b·(1 ± 15 %); the cluster zone is its outer bound. */
export const CLUSTER_ZONE_FACTOR = 1.15;
/** Perimeter shells (3 × 0.4 mm) and top/bottom skins assumed by the estimate. */
const SHELL_MM = 1.2;
const SKIN_MM = 0.8;
const INFILL = 0.15;
const PLA_G_PER_MM3 = 1.24e-3;

export interface MetricsInput {
  readonly scene: Scene;
  readonly profile: PolarProfile;
  readonly pieces: readonly Piece[];
  /** Heightfield and shadow field on the same grid. */
  readonly hf: Heightfield;
  readonly field: Field;
  readonly clusterSize: number;
  /** Per-(bin, run) cover counts from the solver, if it kept them. */
  readonly coverage?: { readonly runStride: number; readonly counts: Int32Array };
  readonly infeasibleBins: number;
  readonly droppedFeatures: number;
}

export function computeMetrics(input: MetricsInput): Metrics {
  const { profile, pieces, hf, field, clusterSize: rho } = input;
  const { grid } = hf;
  const px = grid.board.width / grid.width;
  const px2 = px * px;
  const cx = profile.center.x;
  const cy = profile.center.y;
  let stride = 1;
  for (const r of profile.runs) stride = Math.max(stride, r.length);

  let tOut = 0;
  let dOut = 0;
  let unionOut = 0;
  let spill = 0;
  let zoneT = 0;
  let zoneLit = 0;
  const runArea = new Float64Array(stride);
  const runDark = new Float64Array(stride);

  for (let py = 0; py < grid.height; py++) {
    const wy = grid.board.height / 2 - (py + 0.5) * px;
    for (let pxi = 0; pxi < grid.width; pxi++) {
      const i = py * grid.width + pxi;
      if ((hf.ids[i] ?? -1) >= 0) continue;
      const wx = -grid.board.width / 2 + (pxi + 0.5) * px;
      const dx = wx - cx;
      const dy = wy - cy;
      const r = Math.sqrt(dx * dx + dy * dy);
      const bin = binOfDirection(profile.bins, dx, dy);
      const runs = profile.runs[bin] ?? [];
      let k = -1;
      for (let j = 0; j < runs.length; j++) {
        const run = runs[j];
        if (run && r >= run.a && r <= run.b) {
          k = j;
          break;
        }
      }
      const b1 = runs[0]?.b;
      const inZone = b1 !== undefined && (runs[0]?.a ?? 1) < 1e-6 && r <= rho * b1 * CLUSTER_ZONE_FACTOR;
      const dark = (field.data[i] ?? 0) >= 0.5;
      const inT = k >= 0;
      if (inZone) {
        if (!inT && dark) spill++;
        if (inT) {
          zoneT++;
          if (!dark) zoneLit++;
        }
        continue;
      }
      if (inT) {
        tOut++;
        if (dark) dOut++;
        runArea[k] = (runArea[k] ?? 0) + 1;
        if (dark) runDark[k] = (runDark[k] ?? 0) + 1;
      } else if (dark) spill++;
      if (inT || dark) unionOut++;
    }
  }

  const errs = outlineErrors(profile, hf, field);
  const runCoverage: RunCoverage[] = [];
  for (let k = 0; k < stride; k++) {
    let present = 0;
    let covered = 0;
    for (let b = 0; b < profile.bins; b++) {
      if (!profile.runs[b]?.[k]) continue;
      present++;
      if (input.coverage && (input.coverage.counts[b * input.coverage.runStride + k] ?? 0) > 0) covered++;
    }
    const area = runArea[k] ?? 0;
    runCoverage.push({
      run: k + 1,
      bins: present,
      binsCovered: covered,
      targetMm2: area * px2,
      darkFraction: area > 0 ? (runDark[k] ?? 0) / area : 1,
    });
  }

  const pixCount = new Float64Array(pieces.length);
  const hSum = new Float64Array(pieces.length);
  let tallest = 0;
  let volume = 0;
  for (let i = 0; i < hf.heights.length; i++) {
    const id = hf.ids[i] ?? -1;
    if (id < 0) continue;
    const h = hf.heights[i] ?? 0;
    pixCount[id] = (pixCount[id] ?? 0) + 1;
    hSum[id] = (hSum[id] ?? 0) + h;
    tallest = Math.max(tallest, h);
    volume += h * px2;
  }
  let filament = 0;
  pieces.forEach((p, id) => {
    const n = pixCount[id] ?? 0;
    if (n === 0) return;
    const a = n * px2;
    const hMean = (hSum[id] ?? 0) / n;
    const solid = a * hMean;
    const shell = Math.min(solid, perimeter(p.footprint) * hMean * SHELL_MM + 2 * a * SKIN_MM);
    filament += shell + INFILL * (solid - shell);
  });

  const lit = (tOut - dOut) * px2;
  return {
    litBeyondClusterMm2: lit,
    litBeyondClusterPct: tOut > 0 ? (100 * (tOut - dOut)) / tOut : 0,
    runCoverage,
    outlineErrorMeanMm: errs.length > 0 ? errs.reduce((s, e) => s + e, 0) / errs.length : 0,
    outlineErrorP95Mm: errs.length > 0 ? percentile(errs, 95) : 0,
    spill: tOut > 0 ? spill / tOut : 0,
    iouBeyondCluster: unionOut > 0 ? dOut / unionOut : 1,
    coverageBeyondCluster: tOut > 0 ? dOut / tOut : 1,
    innerLeak: zoneT > 0 ? zoneLit / zoneT : 0,
    pieces: pieces.length,
    tallestMm: tallest,
    volumeMm3: volume,
    filamentMm3: filament,
    filamentGrams: filament * PLA_G_PER_MM3,
    infeasibleBins: input.infeasibleBins,
    droppedFeatures: input.droppedFeatures,
  };
}

/**
 * Per first-run bin, where the simulated shadow (≥ 50 %) actually ends along
 * the ray versus `b₁`. The march starts just past the outermost footprint so a
 * lit gap inside the cluster does not count as the outline.
 */
export function outlineErrors(profile: PolarProfile, hf: Heightfield, field: Field): number[] {
  const { grid } = hf;
  const px = grid.board.width / grid.width;
  const step = px / 2;
  const hw = grid.board.width / 2;
  const hh = grid.board.height / 2;
  const look = (x: number, y: number): { inb: boolean; dark: boolean; foot: boolean } => {
    const ix = Math.floor((x + hw) / px);
    const iy = Math.floor((hh - y) / px);
    if (ix < 0 || iy < 0 || ix >= grid.width || iy >= grid.height) return { inb: false, dark: false, foot: false };
    const i = iy * grid.width + ix;
    return { inb: true, dark: (field.data[i] ?? 0) >= 0.5, foot: (hf.ids[i] ?? -1) >= 0 };
  };
  const errs: number[] = [];
  for (let b = 0; b < profile.bins; b++) {
    const run = profile.runs[b]?.[0];
    if (!run || run.a > 1e-6) continue;
    const th = ((b + 0.5) * 2 * Math.PI) / profile.bins;
    const ux = Math.cos(th);
    const uy = Math.sin(th);
    const at = (r: number): { inb: boolean; dark: boolean; foot: boolean } =>
      look(profile.center.x + r * ux, profile.center.y + r * uy);
    let rOut = 0;
    for (let r = 0; r < run.b; r += step) if (at(r).foot) rOut = r;
    let r = rOut + 1;
    let s = at(r);
    let R: number;
    if (!s.inb || (!s.dark && !s.foot)) R = rOut;
    else {
      for (;;) {
        s = at(r + step);
        if (!s.inb || (!s.dark && !s.foot)) break;
        r += step;
      }
      R = r;
    }
    errs.push(Math.abs(R - run.b));
  }
  return errs;
}
