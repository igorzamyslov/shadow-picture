/**
 * Judging a finished solve: is the result a picture, and if not, why?
 *
 * The solver always hands back its best attempt. Whether that is worth
 * building, and what to change if not, is decided here from measured numbers,
 * so the interface never has to guess a cause from a score.
 */

import { type ScoredMetrics } from './metrics';
import { type SilhouetteFit } from './mosaic';
import { LAMP_HEADROOM_MM, minLampHeight, socketRadius } from './scene';
import { longSide } from './scale';
import {
  MAX_BLOCKS,
  RIM_INNER,
  TALLEST_SHARE,
  USUAL_CLUSTER,
  bestLampForOutline,
  gapRange,
  maxLampForBed,
} from './sizes';
import {
  type PieceLimit,
  type PolarProfile,
  type Scene,
  type SolveReason,
  type SolveStatus,
} from './types';

/** With less of the picture than this in view, its scores measure a sliver. */
const MIN_VISIBLE_SHARE = 0.05;
/** Under this overlap, or over this lit share, the shadow is not the picture. */
const MIN_IOU = 0.5;
const MAX_LIT_SHARE = 0.5;
/**
 * And under this overlap, or over this lit share, nobody would call it well
 * drawn. In the stress cases (`docs/plan/round-3.md`) what the solver does well
 * lies above 0.9 and below 7 %, and thin pictures it does as well as can be
 * (bird-thin: 0.89, 6.2 %) stay on the good side.
 */
const GOOD_IOU = 0.85;
const GOOD_LIT_SHARE = 0.1;
/**
 * Highest lamp, as a multiple of the outline's median radius b, that solves
 * well. A rim block at ρ·b must rise to Lz·(1 − ρ), and `h ≤ 3 × width` stops
 * it. Measured on head, disc and bird at 250–800 mm boards and ρ 0.45–0.7:
 * overlap holds to about 1.2 b and falls away soon after.
 */
const MAX_LAMP_PER_RADIUS = 1.2;
/** Directions out of reach (share) before the lamp's height is blamed for them. */
const REACH_SHARE = 0.05;
/**
 * A picture far too small makes any lamp look too high: from this enlargement
 * on, its size is to blame, unless the lamp is this much over its best.
 */
const FAR_TOO_SMALL = 1.5;
const FAR_TOO_HIGH = 1.25;
/** Shadow beyond the picture (share of it) that a lamp too high for a narrow one makes. */
const WIDE_SPILL = 0.1;
/** How far over the best height for a narrow picture the lamp may be. */
const NARROW_SLACK = 1.3;
/**
 * A picture narrower at its widest than this share of its reach is a line, and
 * blocks standing on it cannot shade it end to end. Measured on rings, arcs
 * and bars at 400 mm to 10 m: the overlap is 0.8–0.9 at 6 % and 0.9 or more
 * from 8 % on.
 */
const LINE_WIDTH = 0.08;
/** Directions the silhouette leaves open (share) before that is blamed. */
const OPEN_SHARE = 0.05;
/**
 * Penumbra over outline radius from which the glow is worth a word: the bird
 * has lost its beak by then and the 12-point star its tips.
 */
const MAX_PENUMBRA_SHARE = 0.35;
/** Share of the picture lost to (or gained from) filtering worth reporting. */
const FINE_DETAIL_SHARE = 0.15;
const OVERHANG_SHARE = 0.002;

export interface JudgeInput {
  readonly scene: Scene;
  readonly profile: PolarProfile;
  readonly metrics: ScoredMetrics;
  readonly infeasibleBins: number;
  /** ρ the pieces were placed at. */
  readonly clusterSize: number;
  /** ρ as asked for; larger ones are used where the printer cannot make blocks tall enough. */
  readonly clusterAsked: number;
  /** The printer's limits, when given. */
  readonly bed?: PieceLimit;
  readonly gapMm: number;
  /** Mosaic: share of the directions in which the silhouette ends close to the lamp; absent for a scatter. */
  readonly openShare?: number;
  /** The whole board is dark. */
  readonly allDark: boolean;
  /** Width of the shadow's edge and the median outline radius it was taken at. */
  readonly penumbraMm: number;
  readonly outlineMm: number;
  readonly filterRadiusMm: number;
  /** Width of the picture at its widest and how far it reaches, mm; worked out only for a poor result. */
  readonly strokeMm: () => { readonly widthMm: number; readonly reachMm: number };
  readonly mergeGapMm: number;
  /** Set when the picture is too small round the lamp. */
  readonly scaleNeeded?: number;
  readonly straysOverBudget?: number;
  readonly ruleDrops: number;
  /** Blocks the cluster asked for would take, and the size that would do with the most allowed; set when it is over that. */
  readonly tooMany?: { readonly blocks: number; readonly neededPieceMm: number };
  readonly fit?: SilhouetteFit;
  readonly overhang?: number;
}

export interface Verdict {
  readonly status: SolveStatus;
  readonly reasons: readonly SolveReason[];
}

/**
 * The outline passes near the lamp and runs far off: what a lamp fit for the
 * board's length throws past the near sides is more than what stays lit.
 */
function spillsWide(m: ScoredMetrics): boolean {
  return m.spill > WIDE_SPILL && m.spill > m.litBeyondClusterPct / 100;
}

/** The lamp heights this picture works at with this printer, whole mm; null if there are none. */
function lampHeightRange(i: JudgeInput): { min: number; max: number } | null {
  const { scene, outlineMm: b, metrics: m } = i;
  const min = Math.ceil(
    minLampHeight(scene.lamp.glassDiameterMm, scene.lamp.emitterAxialMm, socketRadius(scene)),
  );
  let max = MAX_LAMP_PER_RADIUS * b;
  if (i.bed) max = Math.min(max, maxLampForBed(i.bed, i.openShare !== undefined));
  if (spillsWide(m)) max = Math.min(max, NARROW_SLACK * bestLampForOutline(b));
  max = Math.floor(max);
  return max >= min ? { min, max } : null;
}

/** The glow, if it is too large, with each single change that would answer it. */
function glowReason(i: JudgeInput): SolveReason | null {
  const { emitterLateralMm: lat, emitterAxialMm: ax, heightMm: lz } = i.scene.lamp;
  const b = i.outlineMm;
  const rho = i.clusterSize;
  const allowed = MAX_PENUMBRA_SHARE * b;
  if (b <= 0 || i.penumbraMm <= allowed) return null;
  // `penumbraMm` = lat·side + ax·b·side/Lz, solved for each of the three.
  const side = 1 / rho - 1;
  const glowHeight = Math.floor(((allowed - lat * side) * lz) / (b * side));
  const glowWidth = Math.floor((allowed - (ax * b * side) / lz) / side);
  const lampHeight = Math.ceil((ax * b * side) / Math.max(allowed - lat * side, 1e-9));
  const range = lampHeightRange(i);
  return {
    code: 'glow-too-large',
    penumbraMm: i.penumbraMm,
    ...(glowHeight >= 1 ? { maxGlowHeightMm: glowHeight } : {}),
    ...(glowWidth >= 1 ? { maxGlowWidthMm: glowWidth } : {}),
    ...(allowed > lat * side && range && lampHeight <= range.max
      ? { minLampHeightMm: Math.max(range.min, lampHeight) }
      : {}),
  };
}

/** The printer, if blocks as tall as this lamp asks for do not fit it. */
function printerReason(i: JudgeInput, outOfReach: boolean): SolveReason | null {
  const bed = i.bed?.height;
  const { heightMm: lz } = i.scene.lamp;
  // Under the lamp's own headroom a taller printer would change nothing.
  if (bed === undefined || bed >= lz - LAMP_HEADROOM_MM) return null;
  // The share of the lamp's height the tallest rim blocks take at the ρ asked
  // for; more where the outline is steep, seen in blocks cut off at the bed.
  const cutOff = i.infeasibleBins > 0 && i.metrics.tallestMm >= bed - 0.1;
  const usual = 1 - RIM_INNER * i.clusterAsked;
  const share = cutOff ? Math.max(usual, TALLEST_SHARE) : usual;
  const needed = share * lz;
  if (needed <= bed || !(cutOff || outOfReach || i.clusterSize > i.clusterAsked)) return null;
  return {
    code: 'printer-too-low',
    bedHeightMm: bed,
    neededBedHeightMm: Math.ceil(needed),
    maxLampHeightMm: Math.floor(bed / share),
  };
}

/** The picture, if it is a line rather than an area. */
function thinReason(i: JudgeInput): (SolveReason & { code: 'picture-too-thin' }) | null {
  const { widthMm, reachMm } = i.strokeMm();
  const minWidthMm = Math.ceil(LINE_WIDTH * reachMm);
  return widthMm > 0 && widthMm < minWidthMm
    ? { code: 'picture-too-thin', widthMm, minWidthMm }
    : null;
}

/**
 * A lamp too high or too low and a picture too small, the likelier cause
 * first: each is worked out from what the design needs, and re-solving with
 * the change it names is how the limits here were checked.
 */
function lampAndSizeReasons(
  i: JudgeInput,
  shows: boolean,
  thin: (SolveReason & { code: 'picture-too-thin' }) | null,
): SolveReason[] {
  if (!shows) return [];
  const { heightMm } = i.scene.lamp;
  const scale = i.scaleNeeded ?? 1;
  const small: SolveReason[] = scale > 1 ? [{ code: 'picture-too-small', scaleNeeded: scale }] : [];
  // Blocks reach up to the lamp less its headroom, and must reach the cone at
  // the usual cluster's inner side.
  const minHeightMm = Math.ceil(LAMP_HEADROOM_MM / (RIM_INNER * USUAL_CLUSTER));
  if (heightMm < minHeightMm) return [{ code: 'lamp-too-low', heightMm, minHeightMm }, ...small];
  const range = lampHeightRange(i);
  // The outline of a line is wherever the line happens to pass, and says
  // nothing about the lamp; a lower one helps only a broad one that spills.
  const outlineTells = !thin || (spillsWide(i.metrics) && thin.widthMm >= thin.minWidthMm / 2);
  if (
    !outlineTells ||
    !range ||
    heightMm <= range.max ||
    (scale >= FAR_TOO_SMALL && heightMm < FAR_TOO_HIGH * range.max)
  )
    return small;
  return [
    { code: 'lamp-too-high', heightMm, minHeightMm: range.min, maxHeightMm: range.max },
    ...small,
  ];
}

export function judge(i: JudgeInput): Verdict {
  const { metrics: m, profile, scene } = i;
  const reasons: SolveReason[] = [];
  const litShare = m.pieces === 0 ? 1 : m.litBeyondClusterPct / 100;
  const hidden = m.pieces > 0 && m.visibleShare < MIN_VISIBLE_SHARE;
  const failed =
    m.pieces === 0 || (!hidden && (m.iouBeyondCluster < MIN_IOU || litShare > MAX_LIT_SHARE));
  const weak = failed || (!hidden && (m.iouBeyondCluster < GOOD_IOU || litShare > GOOD_LIT_SHARE));

  if (i.allDark) reasons.push({ code: 'picture-all-dark' });
  let around = 0;
  for (const runs of profile.runs)
    if ((runs[0]?.a ?? Number.POSITIVE_INFINITY) < socketRadius(scene)) around++;
  // A lamp in a light spot can still work (the middle of a ring): it is only
  // to blame when the result is poor.
  if (i.fit?.lampOffPicture === true || (failed && around < profile.bins / 2))
    reasons.push({ code: 'lamp-off-picture' });
  if (i.fit?.tooThin) reasons.push({ code: 'silhouette-too-thin', ...i.fit.tooThin });
  if (hidden) reasons.push({ code: 'cluster-covers-picture', visibleShare: m.visibleShare });
  if (i.overhang !== undefined && i.overhang > OVERHANG_SHARE)
    reasons.push({ code: 'silhouette-overhang', share: i.overhang });
  // Too small or too high a lamp are said only when it shows: directions out
  // of reach, or a poor result. (The bird is a little small, and solves well.)
  const outOfReach = i.infeasibleBins > REACH_SHARE * profile.bins;
  const shows = outOfReach || weak;
  const printer = printerReason(i, outOfReach);
  if (printer) reasons.push(printer);
  const thin = weak && !hidden ? thinReason(i) : null;
  if (thin) reasons.push(thin);
  reasons.push(...lampAndSizeReasons(i, shows, thin));
  const maxGapMm = gapRange(longSide(scene.board)).max;
  if (weak && i.gapMm > maxGapMm) reasons.push({ code: 'gap-too-wide', gapMm: i.gapMm, maxGapMm });
  if (weak && i.openShare !== undefined && i.openShare > OPEN_SHARE)
    reasons.push({ code: 'silhouette-open', openShare: i.openShare });
  const glow = glowReason(i);
  if (glow) reasons.push(glow);
  if (m.lostShare + m.filledShare > FINE_DETAIL_SHARE) {
    reasons.push({
      code: 'detail-too-fine',
      lostShare: Math.min(1, m.lostShare + m.filledShare),
      // Dark parts thinner than the filter vanish; light ones thinner than
      // the merge gap are filled.
      minWidthMm: m.lostShare >= m.filledShare ? 2 * i.filterRadiusMm : i.mergeGapMm,
    });
  }
  if (i.straysOverBudget !== undefined && i.straysOverBudget > 0) {
    reasons.push({
      code: 'parts-over-budget',
      droppedPieces: i.straysOverBudget,
      keptPieces: m.pieces,
    });
  }
  if (i.tooMany) reasons.push({ code: 'too-many-blocks', maxBlocks: MAX_BLOCKS, ...i.tooMany });
  if (i.ruleDrops > 0) reasons.push({ code: 'pieces-broke-rules', pieces: i.ruleDrops });
  // With lamp, printer and gaps in order, a mosaic is weak where its shape is:
  // no tile of it stands where a block would have to.
  if (weak && reasons.length === 0 && i.openShare !== undefined && m.pieces > 0) {
    reasons.push({
      code: 'silhouette-open',
      openShare: Math.max(i.openShare, i.infeasibleBins / profile.bins),
    });
  }
  if (weak)
    reasons.push({
      code: 'poor-match',
      severity: failed ? 'failed' : 'weak',
      litShare,
      iou: m.pieces === 0 ? 0 : m.iouBeyondCluster,
    });

  const status = hidden
    ? 'not-scorable'
    : failed || i.allDark || i.fit?.tooThin || i.fit?.lampOffPicture === true
      ? 'unsuitable'
      : 'ok';
  return { status, reasons };
}
