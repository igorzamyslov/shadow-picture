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
  lampGate,
  prefilterTarget,
} from './profile';
import { type GridSpec, type Mask, distanceTransform, gridAtResolution, mmPerPixel, resampleMask } from './raster';
import { type JudgeInput, judge } from './reasons';
import { mulberry32 } from './random';
import { type ScatterResult, solveScatter } from './scatter';
import { coarseScale, metricsPitchFor, solverPitchFor } from './scale';
import { MIN_PIECE_HEIGHT_MM, keepOutRadius, penumbraMm, validateScene } from './scene';
import { clusterAt, clusterForHeight, clusterRange, compactness, maxPieceHeight, pictureRadius } from './sizes';
import { DEFAULT_SHADOW_SAMPLES, renderShadow } from './simulate';
import {
  type Assembly,
  type DroppedFeature,
  type Metrics,
  type Piece,
  type PieceLimit,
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
  /**
   * ρ: the cluster is the picture shrunk about the lamp by this factor. One
   * outside `clusterRange` for the picture is brought to its nearer end; the
   * assembly's `clusterSize` says what was used.
   */
  readonly clusterSize: number;
  /**
   * The cluster size as a place in `clusterRange`, 0 the most compact and 1 the
   * most spread (`clusterAt`); goes before `clusterSize` when given. The range
   * is known only once the lamp has its place, so the caller cannot do this sum.
   */
  readonly clusterPosition?: number;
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
  /**
   * The largest block the printer can make (the usable bed, any margin already
   * taken off). When set, no block's extent along the board's x or y nor its
   * height exceeds it; the design uses more blocks instead, whatever the
   * `pieces` dial says, which stays relative.
   */
  readonly maxPieceMm?: PieceLimit;
  /** Solver raster pitch, mm; from the board's size when absent (`solverPitchFor`). Finer is more exact and slower. */
  readonly solverMmPerPx?: number;
  /** Pitch of the simulation the metrics are scored on, mm; from the board's size when absent (`metricsPitchFor`). */
  readonly metricsMmPerPx?: number;
  /** Emitter samples for scoring; never fewer than 32 (amendment 9). */
  readonly metricsSamples?: number;
}

export const DEFAULT_CLUSTER_SIZE = 0.55;
export const DEFAULT_PIECES = 0.5;
export const DEFAULT_GAP_MM = 1;
/** Solver pitch up to a 400 mm board; {@link solverPitchFor} gives it for any. */
export const DEFAULT_SOLVER_MM_PER_PX = 0.5;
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
 * Both floors are for a 400 mm board and grow with a larger one.
 */
export function filterParams(scene: Scene, grid: GridSpec, target: Mask, rho: number): FilterParams {
  const coarse = coarseScale(grid.board);
  const b = outlineRadius(scene, grid, target);
  const pen = penumbraMm(scene, rho, b);
  return { filterRadiusMm: Math.max(pen * 0.25, 1.5 * coarse), mergeGapMm: Math.max(10 * coarse, pen), penumbraMm: pen, outlineMm: b };
}

/** Median distance from the lamp to the picture's outline, before any filtering. */
function outlineRadius(scene: Scene, grid: GridSpec, target: Mask): number {
  return pictureRadius(buildProfile(grid, target, scene.lamp, { bins: 180, filterRadiusMm: 0, rStepMm: coarseScale(grid.board) }));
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
    readonly code: 'scene' | 'cluster-size' | 'piece-limit' | 'picture-empty' | 'silhouette-empty',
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
  /** Achieved ρ. */
  readonly clusterSize: number;
  /** ρ the pieces were to be placed at, and the penumbra worked out at. */
  readonly solvedAt: number;
  /** The same as the options asked for it, before the lamp and the printer had their say. */
  readonly asked: number;
  /** Pitch the pieces are rasterised at for the simulation. */
  readonly solidPitch: number;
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
  const asked = options.clusterSize;
  if (!(asked > 0 && asked < 1)) throw new SolveInputError('cluster-size', 'cluster size must be a share between 0 and 1');
  const limit = options.maxPieceMm;
  if (limit && !(limit.width > 0 && limit.depth > 0 && limit.height > MIN_PIECE_HEIGHT_MM)) {
    throw new SolveInputError('piece-limit', 'the largest block the printer takes must have a size');
  }
  const notes: string[] = [];
  let scene = options.scene;
  const grid = gridAtResolution(scene.board, options.solverMmPerPx ?? solverPitchFor(scene.board));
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

  const metricsPitch = options.metricsMmPerPx ?? metricsPitchFor(scene.board);
  const metricsSamples = Math.max(DEFAULT_SHADOW_SAMPLES, options.metricsSamples ?? DEFAULT_SHADOW_SAMPLES);
  const allDark = !raw.data.includes(0);
  const finish = (r: Finished): Assembly => {
    const { profile, pieces, report } = r;
    const { clusterSize } = r;
    // The repair pass already simulated these very pieces at this pitch.
    const reuse = r.shadow?.mmPerPx === metricsPitch && r.shadow.samples === metricsSamples ? r.shadow : null;
    const hf = reuse ? reuse.view : rasterizeAssembly(scene, profile, pieces, metricsPitch);
    const solids = reuse ? reuse.hf : r.solidPitch < metricsPitch ? rasterizeAssembly(scene, profile, pieces, r.solidPitch) : hf;
    const field = reuse ? reuse.field : renderShadow(scene, solids, hf.grid, { samples: metricsSamples });
    const scored = computeMetrics({
      scene,
      profile,
      pieces,
      hf,
      field,
      solids,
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
      clusterSize: r.solvedAt,
      clusterAsked: r.asked,
      ...(limit ? { bedHeightMm: limit.height } : {}),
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
        clusterSize: asked,
      };
    }
    scene = { ...scene, lamp: { ...scene.lamp, x: choice.x, y: choice.y } };
    notes.push(
      `lamp at (${choice.x.toFixed(1)}, ${choice.y.toFixed(1)}) mm, star-shaped ${(100 * choice.visibleFraction).toFixed(0)} %`,
    );
  }

  // Mosaic: B must fit round the lamp, so the lamp may move before the
  // profile is taken about it.
  // Only the height the printer allows bounds a mosaic's: its tiles are as
  // wide as the silhouette makes them.
  const mosaicAsked = options.mosaicClusterSize ?? DEFAULT_MOSAIC_CLUSTER_SIZE;
  const mosaicRho = Math.max(mosaicAsked, Math.min(0.95, clusterForHeight(scene.lamp.heightMm, maxPieceHeight(scene, limit))));
  const fit = options.silhouette
    ? fitSilhouette(scene, grid, raw, options.silhouette, { clusterSize: mosaicRho, moveLamp: options.autoLamp })
    : null;
  if (fit) {
    scene = { ...scene, lamp: { ...scene.lamp, x: fit.placement.lamp.x, y: fit.placement.lamp.y } };
    if (fit.lampMoved) {
      notes.push(`lamp moved to (${fit.placement.lamp.x.toFixed(1)}, ${fit.placement.lamp.y.toFixed(1)}) mm so the silhouette fits round it`);
    }
  }

  const outline = outlineRadius(scene, grid, raw);
  const range = clusterRange(scene, outline, limit);
  const position = options.clusterPosition;
  const placed =
    position !== undefined && Number.isFinite(position) ? clusterAt(range, position) : null;
  const rho = placed ?? Math.min(range.max, Math.max(range.min, asked));
  /**
   * The ρ any printer could make; the printer is to blame only for what lies
   * above it. A place on the dial asks for no size of its own, so there the
   * printer is to blame once it spreads the cluster past the usual one.
   */
  const unbounded = clusterRange(scene, outline);
  const wanted =
    placed !== null && position !== undefined
      ? Math.max(clusterAt(unbounded, position), Math.min(placed, DEFAULT_CLUSTER_SIZE))
      : Math.max(asked, unbounded.min);
  if (placed === null && rho !== asked && !fit) notes.push(`cluster size ${asked.toFixed(2)} does not work here; using ${rho.toFixed(2)}`);
  const fp = filterParams(scene, grid, raw, fit ? mosaicRho : rho);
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
      ...(limit ? { maxPieceMm: limit } : {}),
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
      asked: mosaicAsked,
      solidPitch: metricsPitch,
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

  // Shadows of a compact cluster are magnified the more, and with them the
  // steps of its raster, so the pieces are drawn finer than the shadow.
  const solidPitch = metricsPitch * compactness(rho);
  const res = solveScatter(
    scene,
    grid,
    filtered,
    profile,
    {
      clusterSize: rho,
      pieces: pieceDial,
      gapMm,
      ...(limit ? { maxPieceMm: limit } : {}),
      repair: { target: raw, mmPerPx: metricsPitch, samples: metricsSamples, solidMmPerPx: solidPitch },
    },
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
    clusterSize: rho,
    solvedAt: rho,
    asked: wanted,
    solidPitch,
    ...(res.shadow ? { shadow: res.shadow } : {}),
  });
}
