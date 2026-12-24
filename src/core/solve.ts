/**
 * The single entry point: picture in, assembly out.
 *
 * Order matters and is fixed by the physics: the lamp position decides the
 * polar profile, the profile decides how hard to filter the picture (via the
 * penumbra at the outline's typical radius), and only then can pieces be cut.
 */

import {
  DEFAULT_MOSAIC_CLUSTER_SIZE,
  type MosaicOptions,
  type MosaicSolver,
  type TileStyle,
  fitSilhouette,
  solveMosaic,
} from './mosaic';
import { computeMetrics } from './metrics';
import { rasterizeAssembly } from './heightfield';
import {
  buildProfile,
  chooseLamp,
  firstRunRadii,
  lampGate,
  percentile,
  prefilterTarget,
} from './profile';
import { type GridSpec, type Mask, distanceTransform, gridAtResolution, mmPerPixel, resampleMask } from './raster';
import { type JudgeInput, judge } from './reasons';
import { mulberry32 } from './random';
import { type ScatterResult, solveScatter } from './scatter';
import { keepOutRadius, penumbraMm, validateScene } from './scene';
import { DEFAULT_SHADOW_SAMPLES, renderShadow } from './simulate';
import {
  type Assembly,
  type DroppedFeature,
  type Metrics,
  type Piece,
  type PolarProfile,
  type Scene,
  type SilhouettePlacement,
  type SolveMode,
  type SolveReport,
} from './types';

export interface SolveOptions {
  readonly scene: Scene;
  /** Dark = 1. Covers the whole board; any resolution with the board's aspect. */
  readonly target: Mask;
  /** Mosaic mode's face-on picture B, same raster convention as `target`. */
  readonly silhouette?: Mask;
  /** Few (0) ↔ many (1) pieces. */
  readonly pieces: number;
  /** ρ: the cluster is the picture shrunk about the lamp by this factor. */
  readonly clusterSize: number;
  readonly gapMm: number;
  readonly seed: number;
  /** Choose the lamp position from the picture (spec §4) instead of `scene.lamp`. */
  readonly autoLamp: boolean;
  readonly tileStyle?: TileStyle;
  /**
   * Mosaic only: ρ the silhouette is fitted at. `clusterSize` is the scatter
   * dial (spec §10); a mosaic sits larger in its picture, as in photos 3–6.
   */
  readonly mosaicClusterSize?: number;
  /** Solver raster pitch, mm. Finer is more exact and slower. */
  readonly solverMmPerPx?: number;
  /** Pitch of the simulation the metrics are scored on, mm. */
  readonly metricsMmPerPx?: number;
  /** Emitter samples for scoring; never fewer than 32 (amendment 9). */
  readonly metricsSamples?: number;
}

export const DEFAULT_CLUSTER_SIZE = 0.55;
export const DEFAULT_PIECES = 0.5;
export const DEFAULT_GAP_MM = 1;
export const DEFAULT_SOLVER_MM_PER_PX = 0.5;
/**
 * 0.5 mm halves the simulator's residual bias but costs ~0.5–0.8 s more per
 * solve (Node, 32 emitter samples), over the interactive budget.
 */
export const DEFAULT_METRICS_MM_PER_PX = 1;
/** Narrowest gap the solver will cut: below this, neighbours fuse when printed and placed. */
export const MIN_SOLVE_GAP_MM = 0.6;

/** Sensible options for a target on a scene; spread and override as needed. */
export function defaultSolveOptions(scene: Scene, target: Mask): SolveOptions {
  return {
    scene,
    target,
    pieces: DEFAULT_PIECES,
    clusterSize: DEFAULT_CLUSTER_SIZE,
    gapMm: DEFAULT_GAP_MM,
    seed: 1,
    autoLamp: true,
  };
}

export interface FilterParams {
  readonly filterRadiusMm: number;
  readonly mergeGapMm: number;
  readonly penumbraMm: number;
  /** Median radius of the outline round the lamp, which the penumbra was taken at. */
  readonly outlineMm: number;
}

/**
 * Amendments 3–4: filter at a quarter of the penumbra a rim chip throws at
 * the outline's median radius (never below 1.5 mm) and merge runs closer than
 * the penumbra (never below 10 mm). Detail finer than that cannot survive the
 * lamp. A quarter, not half or a third: a wider opening rounds off sharp tips
 * (beaks, wing ends, a star's points) that the rim chips can still reach, and
 * that rounding was most of what stayed lit on a thin picture. A seventh was
 * tried and lost the star: its points then ask for chips too slim to stand.
 */
export function filterParams(scene: Scene, grid: GridSpec, target: Mask, rho: number): FilterParams {
  const quick = buildProfile(grid, target, scene.lamp, { bins: 180, filterRadiusMm: 0, rStepMm: 1 });
  const b1: number[] = [];
  for (const v of firstRunRadii(quick)) if (!Number.isNaN(v)) b1.push(v);
  const b = b1.length > 0 ? percentile(b1, 50) : 0;
  const pen = penumbraMm(scene, rho, b);
  return { filterRadiusMm: Math.max(pen * 0.25, 1.5), mergeGapMm: Math.max(10, pen), penumbraMm: pen, outlineMm: b };
}

function emptyProfile(scene: Scene): PolarProfile {
  return { bins: 720, center: { x: scene.lamp.x, y: scene.lamp.y }, runs: Array.from({ length: 720 }, () => []) };
}

function infeasibleList(res: ScatterResult): { bin: number; run: number }[] {
  const out: { bin: number; run: number }[] = [];
  res.infeasible.forEach((v, i) => {
    if (v === 1) out.push({ bin: Math.floor(i / res.runStride), run: i % res.runStride });
  });
  return out;
}

/** Input that cannot be solved at all; `code` says which, for wording a fix. */
export class SolveInputError extends Error {
  constructor(
    readonly code: 'scene' | 'cluster-size' | 'picture-empty' | 'silhouette-empty',
    message: string,
  ) {
    super(message);
    this.name = 'SolveInputError';
  }
}

/** What a mode's solver hands to the scoring at the end of `solve`. */
interface Finished {
  readonly profile: PolarProfile;
  readonly pieces: readonly Piece[];
  readonly report: SolveReport;
  readonly judging: Pick<
    JudgeInput,
    'penumbraMm' | 'outlineMm' | 'filterRadiusMm' | 'mergeGapMm' | 'fit' | 'ruleDrops' | 'straysOverBudget'
  >;
  readonly coverage: { readonly runStride: number; readonly coverage: Int32Array };
  /** Achieved ρ, when it is not the one asked for. */
  readonly clusterSize?: number;
  /** ρ the penumbra was worked out at, when it is not the scatter dial's. */
  readonly solvedAt?: number;
  readonly placement?: SilhouettePlacement;
  readonly shadow?: ScatterResult['shadow'];
}

/** The metrics of a solve that placed nothing: all of the picture is lit. */
const NOTHING_CAST: Metrics = {
  litBeyondClusterMm2: 0,
  litBeyondClusterPct: 100,
  runCoverage: [],
  outlineErrorMeanMm: 0,
  outlineErrorP95Mm: 0,
  spill: 0,
  iouBeyondCluster: 0,
  coverageBeyondCluster: 0,
  innerLeak: 0,
  pieces: 0,
  tallestMm: 0,
  volumeMm3: 0,
  filamentMm3: 0,
  filamentGrams: 0,
  infeasibleBins: 0,
  droppedFeatures: 0,
};

export function solve(options: SolveOptions): Assembly {
  const errors = validateScene(options.scene);
  if (errors.length > 0) throw new SolveInputError('scene', `invalid scene: ${errors.join('; ')}`);
  const rho = options.clusterSize;
  if (!(rho > 0.2 && rho < 0.95)) throw new SolveInputError('cluster-size', 'cluster size must be in (0.2, 0.95)');
  const notes: string[] = [];
  let scene = options.scene;
  const grid = gridAtResolution(scene.board, options.solverMmPerPx ?? DEFAULT_SOLVER_MM_PER_PX);
  const raw =
    options.target.width === grid.width && options.target.height === grid.height
      ? options.target
      : resampleMask(options.target, grid.width, grid.height);
  const mode: SolveMode = options.silhouette ? 'mosaic' : 'scatter';
  if (options.silhouette && !options.silhouette.data.includes(1)) {
    throw new SolveInputError('silhouette-empty', 'silhouette is empty: the mosaic needs a dark shape to tile');
  }
  // Nothing dark: every score would be vacuously perfect, so say so instead.
  if (!raw.data.includes(1)) throw new SolveInputError('picture-empty', 'the picture is empty: nothing dark to cast a shadow of');
  // UI dials can hand over NaN or out-of-range values; clamp, never pass on.
  const pieceDial = Number.isFinite(options.pieces) ? Math.min(1, Math.max(0, options.pieces)) : DEFAULT_PIECES;
  const gapMm = Number.isFinite(options.gapMm) ? Math.max(MIN_SOLVE_GAP_MM, options.gapMm) : DEFAULT_GAP_MM;
  if (gapMm !== options.gapMm) notes.push(`gap ${String(options.gapMm)} mm is not printable; using ${gapMm.toFixed(1)} mm`);

  const metricsPitch = options.metricsMmPerPx ?? DEFAULT_METRICS_MM_PER_PX;
  const metricsSamples = Math.max(DEFAULT_SHADOW_SAMPLES, options.metricsSamples ?? DEFAULT_SHADOW_SAMPLES);
  const allDark = !raw.data.includes(0);
  const finish = (r: Finished): Assembly => {
    const { profile, pieces, report } = r;
    const clusterSize = r.clusterSize ?? rho;
    // The repair pass already simulated these very pieces at this pitch.
    const reuse = r.shadow?.mmPerPx === metricsPitch && r.shadow.samples === metricsSamples ? r.shadow : null;
    const hf = reuse ? reuse.hf : rasterizeAssembly(scene, profile, pieces, metricsPitch);
    const field = reuse ? reuse.field : renderShadow(scene, hf, hf.grid, { samples: metricsSamples });
    const scored = computeMetrics({
      scene,
      profile,
      pieces,
      hf,
      field,
      clusterSize,
      coverage: { runStride: r.coverage.runStride, counts: r.coverage.coverage },
      infeasibleBins: report.infeasibleBins,
      droppedFeatures: report.droppedFeatures.length,
      // Scored against what the user drew, not the filtered profile.
      target: raw,
    });
    const { status, reasons } = judge({
      ...r.judging,
      scene,
      profile,
      metrics: scored,
      infeasibleBins: report.infeasibleBins,
      clusterSize: r.solvedAt ?? rho,
      allDark,
      ...(report.lampGate ? { scaleNeeded: report.lampGate.scaleNeeded } : {}),
      ...(report.silhouetteOverhang !== undefined ? { overhang: report.silhouetteOverhang } : {}),
    });
    const { visibleShare: _v, lostShare: _l, filledShare: _f, ...metrics } = scored;
    return {
      scene,
      pieces,
      mode,
      metrics,
      report,
      status,
      reasons,
      shadow: { field, mmPerPx: metricsPitch, samples: metricsSamples },
      profile,
      clusterSize,
      ...(r.placement ? { placement: r.placement } : {}),
    };
  };

  if (options.autoLamp) {
    const choice = chooseLamp(grid, raw, scene);
    if (!choice) {
      notes.push('no lamp position: the picture has no spot wide enough to clear the glass');
      let deepest = 0;
      for (const d of distanceTransform(raw).data) if (d > deepest) deepest = d;
      let area = 0;
      for (const v of raw.data) area += v * mmPerPixel(grid) ** 2;
      const report: SolveReport = { infeasibleBins: 0, droppedFeatures: [], notes };
      return {
        scene,
        pieces: [],
        mode,
        metrics: { ...NOTHING_CAST, litBeyondClusterMm2: area },
        report,
        status: 'unsuitable',
        reasons: [{ code: 'no-lamp-room', widestRadiusMm: deepest * mmPerPixel(grid), neededRadiusMm: keepOutRadius(scene) }],
        profile: emptyProfile(scene),
        clusterSize: rho,
      };
    }
    scene = { ...scene, lamp: { ...scene.lamp, x: choice.x, y: choice.y } };
    notes.push(
      `lamp at (${choice.x.toFixed(1)}, ${choice.y.toFixed(1)}) mm, star-shaped ${(100 * choice.visibleFraction).toFixed(0)} %`,
    );
  }

  // Mosaic: B must fit round the lamp, so the lamp may move before the
  // profile is taken about it.
  const mosaicRho = options.mosaicClusterSize ?? DEFAULT_MOSAIC_CLUSTER_SIZE;
  const fit = options.silhouette
    ? fitSilhouette(scene, grid, raw, options.silhouette, { clusterSize: mosaicRho, moveLamp: options.autoLamp })
    : null;
  if (fit) {
    scene = { ...scene, lamp: { ...scene.lamp, x: fit.placement.lamp.x, y: fit.placement.lamp.y } };
    if (fit.lampMoved) {
      notes.push(`lamp moved to (${fit.placement.lamp.x.toFixed(1)}, ${fit.placement.lamp.y.toFixed(1)}) mm so the silhouette fits round it`);
    }
  }

  const solveRho = fit ? mosaicRho : rho;
  const fp = filterParams(scene, grid, raw, solveRho);
  const filtered = prefilterTarget(grid, raw, fp.filterRadiusMm);
  const profile = buildProfile(grid, filtered, scene.lamp, { filterRadiusMm: 0, mergeGapMm: fp.mergeGapMm });
  notes.push(`penumbra ≈ ${fp.penumbraMm.toFixed(1)} mm; picture filtered at ${fp.filterRadiusMm.toFixed(1)} mm`);

  const judging = {
    penumbraMm: fp.penumbraMm,
    outlineMm: fp.outlineMm,
    filterRadiusMm: fp.filterRadiusMm,
    mergeGapMm: fp.mergeGapMm,
    ...(fit ? { fit } : {}),
  };

  const rng = mulberry32(options.seed);
  if (options.silhouette && fit) {
    const mosaicOptions: MosaicOptions = {
      pieces: pieceDial,
      gapMm,
      tileStyle: options.tileStyle ?? 'shards',
      clusterSize: mosaicRho,
      placement: fit.placement,
    };
    const runMosaic: MosaicSolver = solveMosaic;
    const res = runMosaic(scene, grid, filtered, profile, options.silhouette, mosaicOptions, rng);
    const dropped: readonly DroppedFeature[] = res.report.droppedFeatures ?? [];
    return finish({
      profile,
      pieces: res.pieces,
      report: {
        infeasibleBins: res.report.infeasibleBins ?? 0,
        droppedFeatures: dropped,
        ...(res.report.silhouetteOverhang !== undefined ? { silhouetteOverhang: res.report.silhouetteOverhang } : {}),
        mosaicCoverage: res.coverage,
        notes: [...notes, ...(res.report.notes ?? [])],
      },
      judging: { ...judging, ruleDrops: res.ruleDrops },
      coverage: { runStride: res.binCoverage.runStride, coverage: res.binCoverage.counts },
      clusterSize: res.clusterSize,
      solvedAt: mosaicRho,
      placement: fit.placement,
    });
  }

  // Amendment 6, softened: a picture too small round the lamp is still
  // solved — rim chips are clamped clear of the socket — but the user is told
  // how much to enlarge it for a clean result.
  const gate = lampGate(profile, scene, rho);
  // No ray from the lamp meets the filtered picture: no enlargement helps.
  const surrounded = Number.isFinite(gate.scaleNeeded);
  const lampWarning = gate.pass || !surrounded ? undefined : { scaleNeeded: gate.scaleNeeded };
  if (!gate.pass && surrounded) {
    notes.push(`picture small around the lamp: rim pieces crowd the glass — enlarge ×${gate.scaleNeeded.toFixed(2)} for a clean result`);
  } else if (!surrounded) {
    notes.push('no ray from the lamp meets the picture (or what does is finer than the penumbra): move the lamp onto the dark area');
  }

  const res = solveScatter(
    scene,
    grid,
    filtered,
    profile,
    { clusterSize: rho, pieces: pieceDial, gapMm, repair: { target: raw, mmPerPx: metricsPitch, samples: metricsSamples } },
    rng,
  );
  return finish({
    profile,
    pieces: res.pieces,
    report: {
      infeasibleBins: res.infeasibleBins,
      infeasible: infeasibleList(res),
      droppedFeatures: res.droppedFeatures,
      ...(lampWarning ? { lampGate: lampWarning } : {}),
      notes: [...notes, ...res.notes],
    },
    judging: { ...judging, ruleDrops: res.ruleDrops, straysOverBudget: res.straysOverBudget },
    coverage: res,
    ...(res.shadow ? { shadow: res.shadow } : {}),
  });
}
