/**
 * The single entry point: picture in, assembly out.
 *
 * Order matters and is fixed by the physics: the lamp position decides the
 * polar profile, the profile decides how hard to filter the picture (via the
 * penumbra at the outline's typical radius), and only then can pieces be cut.
 */

import {
  type SilhouetteFit,
  fitSilhouette,
  silhouetteExtent,
  solveMosaic,
  tilesNeeded,
} from './mosaic';
import { computeMetrics } from './metrics';
import { rasterizeAssembly } from './heightfield';
import { buildProfile, chooseLamp, lampGate, prefilterTarget, spreadOut } from './profile';
import {
  type GridSpec,
  type Mask,
  distanceTransform,
  gridAtResolution,
  mmPerPixel,
  resampleMask,
  strokeAndReach,
} from './raster';
import { type JudgeInput, judge } from './reasons';
import { mulberry32 } from './random';
import { type ScatterResult, blocksToFill, solveScatter } from './scatter';
import { coarseScale, longSide, metricsPitchFor, solverPitchFor } from './scale';
import { MIN_PIECE_HEIGHT_MM, keepOutRadius, penumbraMm, validateScene } from './scene';
import {
  DEFAULT_GAP_MM,
  DEFAULT_MOSAIC_CLUSTER_SIZE,
  MAX_BLOCKS,
  MIN_SOLVE_GAP_MM,
  USUAL_CLUSTER,
  clusterAt,
  clusterForHeight,
  clusterRange,
  compactness,
  defaultGapFor,
  maxPieceHeight,
  pictureRadius,
} from './sizes';
import { DEFAULT_SHADOW_SAMPLES, renderShadow } from './simulate';
import {
  type Assembly,
  type Metrics,
  type Piece,
  type PieceLimit,
  type PolarProfile,
  type Scene,
  type SilhouettePlacement,
  type SolveMode,
  type SolveReason,
  type SolveReport,
  type Vec2,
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
  /** Least distance between blocks, and a mosaic's crack, mm; from the board's size when absent (`defaultGapFor`). */
  readonly gapMm?: number;
  readonly seed: number;
  /** Choose the lamp position from the picture (spec §4) instead of `scene.lamp`. */
  readonly autoLamp: boolean;
  /**
   * Mosaic only: ρ the silhouette is fitted at. `clusterSize` is the scatter
   * dial (spec §10); a mosaic sits larger in its picture, as in photos 3–6.
   */
  readonly mosaicClusterSize?: number;
  /** Mosaic only: the most the silhouette's dark part may be across, mm. As large as suits the picture when absent. */
  readonly silhouetteMaxMm?: number;
  /**
   * Mosaic only: the point of the silhouette's image, in its pixels, that the lamp stands at. The
   * best one when absent; the nearest that hides the bulb when this one cannot.
   */
  readonly silhouetteLamp?: Vec2;
  /**
   * Mosaic only: whether the silhouette is fitted with an eye to how soft the shadow's edge will
   * be. Either way may come out better, so `solveWell` compares the two.
   */
  readonly weighsEdge?: boolean;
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

export const DEFAULT_CLUSTER_SIZE = USUAL_CLUSTER;
export const DEFAULT_PIECES = 0.5;
export { DEFAULT_GAP_MM, MIN_SOLVE_GAP_MM };

/** Sensible options for a target on a scene; spread and override as needed. */
export function defaultSolveOptions(scene: Scene, target: Mask): SolveOptions {
  return {
    scene,
    target,
    pieces: DEFAULT_PIECES,
    clusterSize: DEFAULT_CLUSTER_SIZE,
    gapMm: defaultGapFor(longSide(scene.board)),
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
export function filterParams(
  scene: Scene,
  grid: GridSpec,
  target: Mask,
  rho: number,
): FilterParams {
  const coarse = coarseScale(grid.board);
  const b = outlineRadius(scene, grid, target);
  const pen = penumbraMm(scene, rho, b);
  return {
    filterRadiusMm: Math.max(pen * 0.25, 1.5 * coarse),
    mergeGapMm: Math.max(10 * coarse, pen),
    penumbraMm: pen,
    outlineMm: b,
  };
}

/** Median distance from the lamp to the picture's outline, before any filtering. */
function outlineRadius(scene: Scene, grid: GridSpec, target: Mask): number {
  return pictureRadius(
    buildProfile(grid, target, scene.lamp, {
      bins: 180,
      filterRadiusMm: 0,
      rStepMm: coarseScale(grid.board),
    }),
  );
}

function emptyProfile(scene: Scene): PolarProfile {
  return {
    bins: 720,
    center: { x: scene.lamp.x, y: scene.lamp.y },
    runs: Array.from({ length: 720 }, () => []),
  };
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
    | 'outlineMm'
    | 'filterRadiusMm'
    | 'mergeGapMm'
    | 'fit'
    | 'ruleDrops'
    | 'straysOverBudget'
    | 'tooMany'
    | 'openShare'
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
  edgeSoftnessMm: 0,
  edgeSoftnessP90Mm: 0,
  softestPartMm: 0,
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

/** The options checked and brought to the solver's terms; every step below works from this. */
interface Job {
  readonly options: SolveOptions;
  readonly mode: SolveMode;
  /** Solver raster, and the user's picture on it. */
  readonly grid: GridSpec;
  readonly raw: Mask;
  readonly pieces: number;
  readonly gapMm: number;
  readonly limit: PieceLimit | undefined;
  readonly metricsPitch: number;
  readonly metricsSamples: number;
  /** Diagnostics, added to by every step. */
  readonly notes: string[];
}

export function solve(options: SolveOptions): Assembly {
  const job = readOptions(options);
  const lit = options.autoLamp ? placeLamp(job) : options.scene;
  if (!lit) return noLampRoom(job);
  // Mosaic: B must fit round the lamp, so the lamp may move before the
  // profile is taken about it.
  const fitted = options.silhouette ? fitB(job, lit, options.silhouette) : null;
  return fitted ? solveAsMosaic(job, fitted) : solveAsScatter(job, lit);
}

/** Places nearer to each other than this share of the longer side come out alike. */
const SPOTS_APART = 1 / 12;

/** A place for the lamp and, for a mosaic, a way to fit the silhouette round it. */
export interface Try extends Vec2 {
  readonly weighsEdge?: boolean;
}

export const placedAt = (options: SolveOptions, { x, y, weighsEdge }: Try): SolveOptions => ({
  ...options,
  autoLamp: false,
  scene: { ...options.scene, lamp: { ...options.scene.lamp, x, y } },
  ...(weighsEdge === undefined ? {} : { weighsEdge }),
});

/**
 * What is worth trying, the likeliest first: up to `count` places for the lamp, well away from each
 * other, or the one it is held at; with a silhouette, up to `count` for each of the two ways to fit
 * it. Judged by geometry alone, which is quick but only a guess at the shadow. Empty when no place
 * hides the glass.
 */
export function worthTrying(options: SolveOptions, count: number): Try[] {
  const job = readOptions(options);
  const { scene, silhouette, autoLamp } = options;
  const choice = autoLamp ? chooseLamp(job.grid, job.raw, scene) : scene.lamp;
  if (!choice) return [];
  const apart = (places: readonly Vec2[]): Vec2[] => {
    const mm = SPOTS_APART * longSide(scene.board);
    const wide = spreadOut(places, count, mm);
    // Where the glass hides in a small part of the picture only, they stand closer.
    return wide.length < count ? spreadOut([...wide, ...places], count, mm / 2) : wide;
  };
  if (!silhouette) return apart('ranked' in choice ? [choice, ...choice.ranked] : [choice]);
  const fitted = (o: SolveOptions, { x, y }: Vec2): SilhouetteFit =>
    fitB({ ...job, options: o, notes: [] }, { ...scene, lamp: { ...scene.lamp, x, y } }, silhouette)
      .fit;
  const ways = [false, true].map((weighsEdge) => {
    if (!autoLamp) return [{ x: choice.x, y: choice.y, weighsEdge }];
    const { placement, ranked } = fitted({ ...options, weighsEdge }, choice);
    return apart([placement.lamp, choice, ...ranked]).map(({ x, y }) => ({ x, y, weighsEdge }));
  });
  const tries: Try[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    for (const way of ways) {
      const next = way[i];
      if (!next) continue;
      // Often the two ways come to the same.
      const { placement } = fitted(placedAt(options, next), next);
      const key = JSON.stringify(placement);
      if (!seen.has(key)) tries.push(next);
      seen.add(key);
    }
  }
  return tries;
}

/** Refuse what cannot be solved at all, and clamp the dials. */
function readOptions(options: SolveOptions): Job {
  const { scene, silhouette, maxPieceMm: limit } = options;
  const errors = validateScene(scene);
  if (errors.length > 0) throw new SolveInputError('scene', `invalid scene: ${errors.join('; ')}`);
  if (!(options.clusterSize > 0 && options.clusterSize < 1)) {
    throw new SolveInputError('cluster-size', 'cluster size must be a share between 0 and 1');
  }
  if (limit && !(limit.width > 0 && limit.depth > 0 && limit.height > MIN_PIECE_HEIGHT_MM)) {
    throw new SolveInputError(
      'piece-limit',
      'the largest block the printer takes must have a size',
    );
  }
  const grid = gridAtResolution(scene.board, options.solverMmPerPx ?? solverPitchFor(scene.board));
  const raw =
    options.target.width === grid.width && options.target.height === grid.height
      ? options.target
      : resampleMask(options.target, grid.width, grid.height);
  if (silhouette && !silhouette.data.includes(1)) {
    throw new SolveInputError(
      'silhouette-empty',
      'silhouette is empty: the mosaic needs a dark shape to tile',
    );
  }
  // Nothing dark: every score would be vacuously perfect, so say so instead.
  if (!raw.data.includes(1))
    throw new SolveInputError(
      'picture-empty',
      'the picture is empty: nothing dark to cast a shadow of',
    );
  const notes: string[] = [];
  // UI dials can hand over NaN or out-of-range values; clamp, never pass on.
  const pieces = Number.isFinite(options.pieces)
    ? Math.min(1, Math.max(0, options.pieces))
    : DEFAULT_PIECES;
  const askedGap = options.gapMm ?? defaultGapFor(longSide(scene.board));
  const gapMm = Number.isFinite(askedGap)
    ? Math.max(MIN_SOLVE_GAP_MM, askedGap)
    : defaultGapFor(longSide(scene.board));
  if (gapMm !== askedGap)
    notes.push(`gap ${String(askedGap)} mm is not printable; using ${gapMm.toFixed(1)} mm`);
  return {
    options,
    mode: silhouette ? 'mosaic' : 'scatter',
    grid,
    raw,
    pieces,
    gapMm,
    limit,
    metricsPitch: options.metricsMmPerPx ?? metricsPitchFor(scene.board),
    metricsSamples: Math.max(
      DEFAULT_SHADOW_SAMPLES,
      options.metricsSamples ?? DEFAULT_SHADOW_SAMPLES,
    ),
    notes,
  };
}

/** The scene with the lamp at the picture's best spot; null when no spot hides the glass. */
function placeLamp(job: Job): Scene | null {
  const { scene } = job.options;
  const choice = chooseLamp(job.grid, job.raw, scene);
  if (!choice) return null;
  job.notes.push(
    `lamp at (${choice.x.toFixed(1)}, ${choice.y.toFixed(1)}) mm, star-shaped ${(100 * choice.visibleFraction).toFixed(0)} %`,
  );
  return { ...scene, lamp: { ...scene.lamp, x: choice.x, y: choice.y } };
}

/** The result of a solve that found nowhere to put the lamp. */
function noLampRoom(job: Job): Assembly {
  const { options, grid, raw, notes } = job;
  notes.push('no lamp position: the picture has no spot wide enough to clear the glass');
  let deepest = 0;
  for (const d of distanceTransform(raw).data) if (d > deepest) deepest = d;
  return unsolved(job, options.scene, options.clusterSize, {
    code: 'no-lamp-room',
    widestRadiusMm: deepest * mmPerPixel(grid),
    neededRadiusMm: keepOutRadius(options.scene),
  });
}

/** A result without pieces, for the reason given: the whole picture stays lit. */
function unsolved(job: Job, scene: Scene, clusterSize: number, reason: SolveReason): Assembly {
  let area = 0;
  for (const v of job.raw.data) area += v * mmPerPixel(job.grid) ** 2;
  return {
    scene,
    pieces: [],
    mode: job.mode,
    metrics: { ...NOTHING_CAST, litBeyondClusterMm2: area },
    report: { infeasibleBins: 0, droppedFeatures: [], notes: job.notes },
    status: 'unsuitable',
    reasons: [reason],
    profile: emptyProfile(scene),
    clusterSize,
  };
}

/** Simulate the pieces, score them against the picture and judge the result. */
function finish(job: Job, scene: Scene, r: Finished): Assembly {
  const { grid, raw, limit, metricsPitch, metricsSamples } = job;
  const { profile, pieces, report, clusterSize } = r;
  // The repair pass already simulated these very pieces at this pitch.
  const reuse =
    r.shadow?.mmPerPx === metricsPitch && r.shadow.samples === metricsSamples ? r.shadow : null;
  const hf = reuse ? reuse.view : rasterizeAssembly(scene, profile, pieces, metricsPitch);
  const solids = reuse
    ? reuse.hf
    : r.solidPitch < metricsPitch
      ? rasterizeAssembly(scene, profile, pieces, r.solidPitch)
      : hf;
  const field = reuse
    ? reuse.field
    : renderShadow(scene, solids, hf.grid, { samples: metricsSamples });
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
    ...(limit ? { bed: limit } : {}),
    allDark: !raw.data.includes(0),
    strokeMm: () => {
      const { widthPx, reachPx } = strokeAndReach(raw);
      const mm = mmPerPixel(grid);
      return { widthMm: widthPx * mm, reachMm: reachPx * mm };
    },
    ...(report.lampGate ? { scaleNeeded: report.lampGate.scaleNeeded } : {}),
    ...(report.silhouetteOverhang !== undefined ? { overhang: report.silhouetteOverhang } : {}),
  });
  const { visibleShare: _v, lostShare: _l, filledShare: _f, ...metrics } = scored;
  return {
    scene,
    pieces,
    mode: job.mode,
    metrics,
    report,
    status,
    reasons,
    shadow: { field, mmPerPx: metricsPitch, samples: metricsSamples },
    profile,
    clusterSize,
    ...(r.placement ? { placement: r.placement } : {}),
  };
}

/** The picture as a cluster of size ρ round this lamp can draw it, and its polar profile. */
function readPicture(
  job: Job,
  scene: Scene,
  rho: number,
): { filtered: Mask; profile: PolarProfile; judging: Omit<FilterParams, 'penumbraMm'> } {
  const { grid, raw, notes } = job;
  const fp = filterParams(scene, grid, raw, rho);
  const filtered = prefilterTarget(grid, raw, fp.filterRadiusMm);
  const profile = buildProfile(grid, filtered, scene.lamp, {
    filterRadiusMm: 0,
    mergeGapMm: fp.mergeGapMm,
  });
  notes.push(
    `penumbra ≈ ${fp.penumbraMm.toFixed(1)} mm; picture filtered at ${fp.filterRadiusMm.toFixed(1)} mm`,
  );
  const { penumbraMm: _blur, ...judging } = fp;
  return { filtered, profile, judging };
}

/** A mosaic's silhouette set in the picture, and the lamp where that put it. */
interface FittedB {
  readonly scene: Scene;
  readonly silhouette: Mask;
  readonly fit: SilhouetteFit;
  /** ρ it was fitted at, and the one asked for. */
  readonly rho: number;
  readonly asked: number;
}

function fitB(job: Job, lit: Scene, silhouette: Mask): FittedB {
  const { options, grid, raw, limit, notes } = job;
  // Only the height the printer allows bounds a mosaic's: its tiles are as
  // wide as the silhouette makes them.
  const asked = options.mosaicClusterSize ?? DEFAULT_MOSAIC_CLUSTER_SIZE;
  const rho = Math.max(
    asked,
    Math.min(0.95, clusterForHeight(lit.lamp.heightMm, maxPieceHeight(lit, limit))),
  );
  const fit = fitSilhouette(lit, grid, raw, silhouette, {
    clusterSize: rho,
    moveLamp: options.autoLamp,
    weighsEdge: options.weighsEdge ?? false,
    ...(options.silhouetteMaxMm === undefined ? {} : { maxSizeMm: options.silhouetteMaxMm }),
    ...(options.silhouetteLamp ? { anchor: options.silhouetteLamp } : {}),
    ...(limit ? { maxPieceMm: limit } : {}),
  });
  const { x, y } = fit.placement.lamp;
  if (fit.lampMoved)
    notes.push(
      `lamp moved to (${x.toFixed(1)}, ${y.toFixed(1)}) mm so the silhouette fits round it`,
    );
  return { scene: { ...lit, lamp: { ...lit.lamp, x, y } }, silhouette, fit, rho, asked };
}

function solveAsMosaic(job: Job, { scene, silhouette, fit, rho, asked }: FittedB): Assembly {
  const { options, grid, limit } = job;
  const needed = tilesNeeded(scene, grid, silhouette, fit.placement, {
    pieces: job.pieces,
    ...(limit ? { maxPieceMm: limit } : {}),
  });
  if (limit && needed > MAX_BLOCKS) {
    job.notes.push(`about ${String(needed)} tiles needed, at most ${String(MAX_BLOCKS)} are cut`);
    return unsolved(job, scene, rho, {
      code: 'too-many-blocks',
      maxBlocks: MAX_BLOCKS,
      ...tooMany(needed, limit),
    });
  }
  const { filtered, profile, judging } = readPicture(job, scene, rho);
  const { width, height } = silhouetteExtent(silhouette);
  const { mmPerPx } = fit.placement;
  const res = solveMosaic(
    scene,
    grid,
    filtered,
    profile,
    silhouette,
    {
      pieces: job.pieces,
      gapMm: job.gapMm,
      clusterSize: rho,
      placement: fit.placement,
      ...(limit ? { maxPieceMm: limit } : {}),
    },
    mulberry32(options.seed),
  );
  return finish(job, scene, {
    profile,
    pieces: res.pieces,
    report: {
      infeasibleBins: res.report.infeasibleBins ?? 0,
      droppedFeatures: res.report.droppedFeatures ?? [],
      ...(res.report.silhouetteOverhang !== undefined
        ? { silhouetteOverhang: res.report.silhouetteOverhang }
        : {}),
      mosaicCoverage: res.coverage,
      silhouetteMm: { width: width * mmPerPx, height: height * mmPerPx },
      notes: [...job.notes, ...(res.report.notes ?? [])],
    },
    judging: { ...judging, fit, ruleDrops: res.ruleDrops, openShare: res.openShare },
    coverage: { runStride: res.binCoverage.runStride, coverage: res.binCoverage.counts },
    clusterSize: res.clusterSize,
    solvedAt: rho,
    asked,
    solidPitch: job.metricsPitch,
    placement: fit.placement,
  });
}

/** What to say of a design of `blocks` blocks: as their size goes up, their number falls with its square. */
function tooMany(blocks: number, limit: PieceLimit): { blocks: number; neededPieceMm: number } {
  return {
    blocks: Math.round(blocks),
    neededPieceMm: Math.ceil(Math.min(limit.width, limit.depth) * Math.sqrt(blocks / MAX_BLOCKS)),
  };
}

/** The cluster size to solve at, and what stood in the way of the one asked for. */
interface ClusterChoice {
  readonly rho: number;
  /** The one the options meant before the printer had its say. */
  readonly asked: number;
  readonly tooMany?: { readonly blocks: number; readonly neededPieceMm: number };
}

/**
 * The cluster size asked for or, where that would take more blocks than a
 * design may have, the largest that does not: a compact cluster draws as well.
 */
function chooseCluster(job: Job, scene: Scene): ClusterChoice {
  const { limit } = job;
  const outline = outlineRadius(scene, job.grid, job.raw);
  const range = clusterRange(scene, outline, limit);
  const choice = clusterAskedFor(job, range, clusterRange(scene, outline));
  if (!limit) return choice;
  const blocks = blocksToFill(choice.rho * outline, job.pieces, limit);
  if (blocks <= MAX_BLOCKS) return choice;
  const rho = Math.max(range.min, choice.rho * Math.sqrt(MAX_BLOCKS / blocks));
  job.notes.push(
    `about ${blocks.toFixed(0)} blocks needed, at most ${String(MAX_BLOCKS)} are placed; cluster size ${rho.toFixed(2)}`,
  );
  return { rho, asked: choice.asked, tooMany: tooMany(blocks, limit) };
}

/**
 * The options' cluster size within `range`. `unbounded` is the range on any
 * printer: ours is to blame only for what lies above that.
 */
function clusterAskedFor(
  job: Job,
  range: { readonly min: number; readonly max: number },
  unbounded: { readonly min: number; readonly max: number },
): { rho: number; asked: number } {
  const { options } = job;
  const position = options.clusterPosition;
  if (position !== undefined && Number.isFinite(position)) {
    const rho = clusterAt(range, position);
    // A place on the dial asks for no size of its own, so there the printer is
    // to blame once it spreads the cluster past the usual one.
    return {
      rho,
      asked: Math.max(clusterAt(unbounded, position), Math.min(rho, DEFAULT_CLUSTER_SIZE)),
    };
  }
  const { clusterSize } = options;
  const rho = Math.min(range.max, Math.max(range.min, clusterSize));
  if (rho !== clusterSize)
    job.notes.push(
      `cluster size ${clusterSize.toFixed(2)} does not work here; using ${rho.toFixed(2)}`,
    );
  return { rho, asked: Math.max(clusterSize, unbounded.min) };
}

function solveAsScatter(job: Job, scene: Scene): Assembly {
  const { options, grid, raw, limit, metricsPitch, notes } = job;
  const { rho, asked, tooMany: over } = chooseCluster(job, scene);
  const { filtered, profile, judging } = readPicture(job, scene, rho);
  // Amendment 6, softened: a picture too small round the lamp is still
  // solved — rim chips are clamped clear of the socket — but the user is told
  // how much to enlarge it for a clean result.
  const gate = lampGate(profile, scene, rho);
  // No ray from the lamp meets the filtered picture: no enlargement helps.
  const surrounded = Number.isFinite(gate.scaleNeeded);
  const lampWarning = gate.pass || !surrounded ? undefined : { scaleNeeded: gate.scaleNeeded };
  if (!surrounded) {
    notes.push(
      'no ray from the lamp meets the picture (or what does is finer than the penumbra): move the lamp onto the dark area',
    );
  } else if (!gate.pass) {
    notes.push(
      `picture small around the lamp: rim pieces crowd the glass — enlarge ×${gate.scaleNeeded.toFixed(2)} for a clean result`,
    );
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
      pieces: job.pieces,
      gapMm: job.gapMm,
      ...(limit ? { maxPieceMm: limit } : {}),
      repair: {
        target: raw,
        mmPerPx: metricsPitch,
        samples: job.metricsSamples,
        solidMmPerPx: solidPitch,
      },
    },
    mulberry32(options.seed),
  );
  return finish(job, scene, {
    profile,
    pieces: res.pieces,
    report: {
      infeasibleBins: res.infeasibleBins,
      infeasible: infeasibleList(res),
      droppedFeatures: res.droppedFeatures,
      ...(lampWarning ? { lampGate: lampWarning } : {}),
      repairBoards: res.repairBoards,
      notes: [...notes, ...res.notes],
    },
    judging: {
      ...judging,
      ruleDrops: res.ruleDrops,
      straysOverBudget: res.straysOverBudget,
      ...(over ? { tooMany: over } : {}),
    },
    coverage: res,
    clusterSize: rho,
    solvedAt: rho,
    asked,
    solidPitch,
    ...(res.shadow ? { shadow: res.shadow } : {}),
  });
}
