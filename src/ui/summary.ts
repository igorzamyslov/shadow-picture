/**
 * The result in plain words: the headline (how well the shadow matches and what it takes to build),
 * the notes that need the person's attention, each with a way out where there is one, and the
 * details behind a disclosure. Every sentence is built from structured fields: the core's verdict
 * (`assembly.status` and `reasons`, worded in `reasonNotes.ts`), the metrics and the report's
 * numbers. The solver's own `report.notes` are diagnostics and are never shown.
 * One noun for what is printed: "blocks". Estimates say "about"; nothing is glossed.
 */

import { type KitSummary } from '../export/index';
import { minLampHeight } from '../core/scene';
import { clusterRange, pictureRadius } from '../core/sizes';
import { type SolveInputError } from '../core/solve';
import { type Assembly, type Metrics, type Piece, type PieceLimit } from '../core/types';
import { type Note, reasonNote } from './reasonNotes';
import { PAPER_NAMES, aboutLength, area, count, mm, percent, weight } from './words';

/** 1.75 mm filament: mm³ per metre. */
const FILAMENT_MM3_PER_M = Math.PI * 0.875 ** 2 * 1000;

/**
 * Under this share of the picture matched, the headline says "only" and names the likely cause.
 * The examples on their default board match 97 to 98 %; a thin picture about 84 %.
 */
export const LOW_MATCH = 0.6;
/** Under this, the blocks cast too little of the picture to be worth printing: Download is blocked. */
export const UNUSABLE_MATCH = 0.2;

export interface DetailRow {
  readonly label: string;
  readonly value: string;
}

export interface Summary {
  readonly tone: 'fit' | 'warn';
  readonly title: string;
  readonly line: string;
  readonly notes: readonly Note[];
  readonly details: readonly DetailRow[];
  /** Set when the result is not worth printing: why Download is blocked. */
  readonly blocked?: string;
}

/** Profile bins → degrees of direction round the lamp. */
const degrees = (bins: number, total: number): string =>
  `${((360 * bins) / Math.max(1, total)).toFixed(0)}°`;

function clusterExtent(pieces: readonly Piece[]): { w: number; h: number } | null {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of pieces) {
    for (const v of p.footprint) {
      x0 = Math.min(x0, v.x);
      x1 = Math.max(x1, v.x);
      y0 = Math.min(y0, v.y);
      y1 = Math.max(y1, v.y);
    }
  }
  return x1 > x0 ? { w: x1 - x0, h: y1 - y0 } : null;
}

/**
 * The parts of the picture away from the main one that no block draws, or draws in part: one note
 * for each kind, however many parts there are.
 */
function separateParts(a: Assembly): Note[] {
  const out: Note[] = [];
  const { bins } = a.profile;
  const dropped = a.report.droppedFeatures;
  // Left out for want of blocks: said by its own reason, with the slider that brings them back.
  const overBudget = a.reasons.some((r) => r.code === 'parts-over-budget');
  const missing = overBudget ? [] : dropped.filter((d) => d.uncoveredBins >= d.bins);
  const partly = dropped.filter((d) => d.uncoveredBins < d.bins);
  const widest = (parts: typeof dropped): string =>
    degrees(Math.max(...parts.map((d) => d.bins)), bins);
  const wide = (parts: typeof dropped): string =>
    parts.length === 1
      ? `It is about ${widest(parts)} wide, seen from the lamp.`
      : `The widest is about ${widest(parts)} wide, seen from the lamp.`;
  const mosaic =
    'The blocks of a silhouette cast one outline, so a part of the picture apart from it cannot be drawn.';
  if (missing.length > 0) {
    const n = missing.length;
    out.push({
      title:
        n === 1
          ? 'A separate part of the picture is left out.'
          : `${String(n)} separate parts of the picture are left out.`,
      text: `${wide(missing)} ${a.mode === 'mosaic' ? mosaic : n === 1 ? 'No block fits there.' : 'No block fits in them.'}`,
    });
  }
  if (partly.length > 0) {
    const n = partly.length;
    const bare = degrees(
      partly.reduce((sum, d) => sum + d.uncoveredBins, 0),
      bins,
    );
    out.push({
      title:
        n === 1
          ? 'A separate part of the picture is only partly drawn.'
          : `${String(n)} separate parts of the picture are only partly drawn.`,
      text: `${wide(partly)} ${a.mode === 'mosaic' ? mosaic : `${bare} of ${n === 1 ? 'it has' : 'them have'} no block.`}`,
    });
  }
  return out;
}

/** Notes that say the same thing, said once. */
export function mergeNotes(notes: readonly Note[]): Note[] {
  const seen = new Set<string>();
  return notes.filter((n) => {
    const key = noteKey(n);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What tells one note from another: its words, so a hidden note is back when its numbers change. */
export const noteKey = (n: Pick<Note, 'title' | 'text'>): string => `${n.title} ${n.text}`;

function notesOf(a: Assembly, inputs: SummaryInputs): Note[] {
  const { report, metrics, profile, reasons } = a;
  const context = {
    // The result's own board, not the setting: a fix pressed twice must ask for the same board twice.
    boardLongMm: Math.max(a.scene.board.width, a.scene.board.height),
    lampHeightMm: a.scene.lamp.heightMm,
    mode: a.mode,
    autoLamp: inputs.autoLamp,
    ownThreshold: inputs.ownThreshold,
    pieces: inputs.pieces,
    clusterPosition: inputs.clusterPosition,
    leastLampHeightMm: Math.ceil(
      minLampHeight(a.scene.lamp.glassDiameterMm, a.scene.lamp.emitterAxialMm),
    ),
  };
  const out: Note[] = [];
  for (const reason of reasons) {
    // The headline says how poor the match is; as a note it only helps when nothing else explains it.
    if (reason.code === 'poor-match' && out.length > 0) continue;
    out.push(reasonNote(reason, context));
  }
  // The same directions out of reach, already explained by their cause.
  const explained = reasons.some(
    (r) => r.code === 'lamp-too-high' || r.code === 'picture-too-small',
  );
  if (report.infeasibleBins > 0 && !explained) {
    out.push({
      title: 'Some of the outline is out of reach.',
      text: `In ${degrees(report.infeasibleBins, profile.bins)} of directions round the lamp no block reaches the outline, so the shadow stops short there.`,
    });
  }
  out.push(...separateParts(a));
  if (a.status !== 'not-scorable' && metrics.tallestMm > 0 && metrics.spill > 0.05) {
    out.push({
      title: 'Some shadow spills over.',
      text: `${percent(metrics.spill)} of the picture's area in shadow lands outside its outline.`,
    });
  }
  return mergeNotes(out);
}

/** "400 × 300 mm", "3 × 2.25 m": both sides in the unit of the longer one. */
export function sizeWords(width: number, height: number): string {
  if (Math.max(width, height) < 999.5) return `${width.toFixed(0)} × ${height.toFixed(0)} mm`;
  const metres = (v: number): string => String(Number((v / 1000).toFixed(2)));
  return `${metres(width)} × ${metres(height)} m`;
}

/** From here a print is worth a word before it is started: about two spools, or a week of evenings. */
export const BIG_PRINT_GRAMS = 2000;
const BIG_PRINT_PLATES = 10;
/** The least cluster is offered when it is at most this much of the present one. */
const WORTH_SHRINKING = 0.7;

/** Said about a large job before it is downloaded, beside its figures. */
export interface BigPrint {
  readonly title: string;
  readonly text: string;
  /** The smallest cluster would take far less filament. What a cluster costs goes with its size. */
  readonly smaller: boolean;
}

export function bigPrint(
  a: Assembly,
  plates: number,
  limit: PieceLimit | undefined,
): BigPrint | null {
  if (a.metrics.filamentGrams < BIG_PRINT_GRAMS && plates < BIG_PRINT_PLATES) return null;
  const least = clusterRange(a.scene, pictureRadius(a.profile), limit).min;
  const wide = least < WORTH_SHRINKING * a.clusterSize;
  const smaller = wide && a.mode === 'scatter';
  return {
    title: 'This is a big print.',
    text: smaller
      ? 'The smallest cluster casts the same picture with far less filament.'
      : wide
        ? 'Without the silhouette the blocks can stand closer together and take far less filament.'
        : 'Print one plate first, to check the fit and the colour.',
    smaller,
  };
}

/** What the kit will hold, once it is counted, for the end of the details. */
export function printRows(
  kit: Pick<KitSummary, 'plates' | 'templatePages' | 'paper'>,
): readonly DetailRow[] {
  return [
    { label: 'Print plates', value: String(kit.plates) },
    {
      label: 'Template',
      value: `${count(kit.templatePages, 'page')} of ${PAPER_NAMES[kit.paper]}`,
    },
  ];
}

/** Where the lamp stands, from the picture's centre, in words. */
function lampWhere(a: Assembly): string {
  const { x, y, heightMm } = a.scene.lamp;
  const parts: string[] = [];
  if (Math.abs(x) >= 1) parts.push(`${aboutLength(Math.abs(x))} ${x < 0 ? 'left' : 'right'}`);
  if (Math.abs(y) >= 1) parts.push(`${aboutLength(Math.abs(y))} ${y < 0 ? 'down' : 'up'}`);
  const at = parts.length > 0 ? `${parts.join(' and ')} from the centre` : 'at the centre';
  return `the light ${mm(heightMm)} from the surface, ${at}`;
}

/** To a tenth on a small print, where it is read against what is left on a spool. */
function filamentMetres(mm3: number): string {
  const metres = mm3 / FILAMENT_MM3_PER_M;
  return metres.toFixed(metres < 100 ? 1 : 0);
}

/** How close the shadow is, in figures. */
function shadowDetails(m: Metrics): DetailRow[] {
  const out: DetailRow[] = [];
  out.push({
    label: 'Outline',
    value: `off by ${mm(m.outlineErrorMeanMm, 1)} on average, within ${mm(m.outlineErrorP95Mm, 1)} for 95 % of the outline`,
  });
  out.push({
    label: 'Light gaps in the shadow',
    value: `${area(m.litBeyondClusterMm2)} (${m.litBeyondClusterPct > 0 && m.litBeyondClusterPct < 0.05 ? 'under 0.1 %' : `${m.litBeyondClusterPct.toFixed(1)} %`})`,
  });
  // Runs beyond the first are the picture's separate parts on a ray.
  const detached = m.runCoverage.filter((r) => r.run > 1 && r.targetMm2 > 0);
  if (detached.length > 0) {
    const area = detached.reduce((s, r) => s + r.targetMm2, 0);
    const dark = detached.reduce((s, r) => s + r.targetMm2 * r.darkFraction, 0);
    out.push({ label: 'Separate parts in shadow', value: percent(area > 0 ? dark / area : 1) });
  }
  return out;
}

export interface SummaryInputs {
  readonly elapsedMs: number | null;
  /** False when the person placed the lamp. */
  readonly autoLamp: boolean;
  /** The person set how much of the picture is dark. */
  readonly ownThreshold: boolean;
  /** The two sliders, as the result was asked for. */
  readonly pieces: number;
  readonly clusterPosition: number;
}

export function summarise(a: Assembly, inputs: SummaryInputs): Summary {
  const { elapsedMs } = inputs;
  const m = a.metrics;
  const notes = notesOf(a, inputs);
  // With next to nothing of the picture in view, the shares of it in shadow measure a sliver.
  const scored = a.status !== 'not-scorable';
  const details: DetailRow[] = [];
  const coverage = a.report.mosaicCoverage;
  if (coverage)
    details.push({
      label: 'Silhouette covered',
      value: `${percent(coverage.exceptGaps)}, not counting the gaps`,
    });
  if (scored) details.push(...shadowDetails(m));
  details.push({ label: 'Blocks', value: `${String(m.pieces)}, the tallest ${mm(m.tallestMm)}` });
  const extent = clusterExtent(a.pieces);
  const { width, height } = a.scene.board;
  details.push({
    label: 'Picture size',
    value: extent
      ? `${sizeWords(width, height)}, the blocks cover ${sizeWords(extent.w, extent.h)}`
      : sizeWords(width, height),
  });
  details.push({
    label: 'To print',
    value: `about ${weight(m.filamentGrams)} of filament (${filamentMetres(m.filamentMm3)} m)`,
  });
  details.push({ label: 'Lamp', value: lampWhere(a) });
  if (elapsedMs !== null)
    details.push({ label: 'Worked out in', value: `${(elapsedMs / 1000).toFixed(1)} s` });

  const built = `${count(m.pieces, 'block')} · the tallest ${mm(m.tallestMm)} · about ${weight(m.filamentGrams)} of filament. Light between the blocks near the lamp is normal.`;
  if (m.pieces === 0) {
    return {
      tone: 'warn',
      title: 'No blocks for this picture yet',
      line: notes[0]?.title ?? 'The picture has no part the blocks can cast.',
      notes,
      details,
      blocked: 'There are no blocks to print.',
    };
  }
  if (!scored) {
    return {
      tone: 'warn',
      title: 'There is hardly any shadow to judge',
      line: `The blocks stand on nearly the whole picture, so how well they match it cannot be said. You can still download them: ${built}`,
      notes,
      details,
    };
  }
  const match = m.iouBeyondCluster;
  if (match < LOW_MATCH) {
    // The likely cause is the first note: they are in order of how much each one costs the match.
    const cause =
      notes[0]?.title ??
      'The blocks cannot cast this picture well. A bolder picture, with fewer thin parts, works better.';
    return {
      tone: 'warn',
      title:
        match < UNUSABLE_MATCH
          ? 'The shadow hardly matches the picture'
          : `The shadow matches only ${percent(match)} of the picture`,
      line: match < UNUSABLE_MATCH ? `It matches ${percent(match)}. ${cause}` : cause,
      notes,
      details,
      ...(match < UNUSABLE_MATCH ? { blocked: 'The shadow hardly matches the picture yet.' } : {}),
    };
  }
  return {
    tone: notes.length > 0 ? 'warn' : 'fit',
    title: `The shadow matches ${percent(match)} of the picture`,
    line: built,
    notes,
    details,
  };
}

/** What a failed solve offers, in order of how likely each is to help. */
export type FailureFix =
  | 'invert-picture'
  | 'invert-silhouette'
  | 'remove-silhouette'
  | 'auto-threshold'
  | 'default-lamp'
  | 'default-cluster'
  | 'default-printer'
  | 'retry';

/** Why a solve gave nothing: an input the core refused, or a worker whose script never arrived. */
export type FailureCode = SolveInputError['code'] | 'did-not-load';

export interface Failure {
  readonly title: string;
  readonly line: string;
  readonly fixes: readonly FailureFix[];
}

/** What is in play when a solve fails, for the fixes that would do anything. */
export interface FailureContext {
  readonly hasSilhouette: boolean;
  /** The picture's, or the silhouette's, share of dark was set by hand. */
  readonly ownThreshold: boolean;
}

function failureLine(
  code: FailureCode | undefined,
  { hasSilhouette, ownThreshold }: FailureContext,
): Omit<Failure, 'title'> {
  switch (code) {
    case 'silhouette-empty':
      return {
        line: 'The silhouette has nothing dark in it. Invert it, or remove it.',
        fixes: ['invert-silhouette', 'remove-silhouette'],
      };
    case 'picture-empty':
      return ownThreshold
        ? {
            line: 'The picture has nothing dark in it. Move "What counts as dark" up, or let the app choose.',
            fixes: ['auto-threshold', 'invert-picture'],
          }
        : {
            line: 'The picture has nothing dark in it. Invert it, or use one with a clear shape.',
            fixes: ['invert-picture'],
          };
    case 'scene':
      return {
        line: 'The lamp cannot work as it is set. Go back to the usual lamp, or change it in More options.',
        fixes: ['default-lamp'],
      };
    case 'cluster-size':
      return {
        line: 'The cluster size is outside what can be built.',
        fixes: ['default-cluster'],
      };
    case 'piece-limit':
      return {
        line: 'The printer is set too small to print any block. Go back to the usual size, or change it in More options.',
        fixes: ['default-printer'],
      };
    case 'did-not-load':
      return {
        line: 'A part of this page did not load. Check your connection, then retry.',
        fixes: ['retry'],
      };
    case undefined:
      return hasSilhouette
        ? {
            line: "They couldn't be made to form this silhouette. Remove it, or retry.",
            fixes: ['remove-silhouette', 'retry'],
          }
        : {
            line: 'Something went wrong while working them out. Retry, or try another picture.',
            fixes: ['retry'],
          };
  }
}

/**
 * A failed solve in plain words, with what to do. The causes the core names have their own
 * sentence, anything else a general one that still names the silhouette when there is one, as the
 * likelier cause. The error's own message is for developers and is never shown.
 */
export function failureWords(code: FailureCode | undefined, context: FailureContext): Failure {
  return { title: "The blocks couldn't be worked out", ...failureLine(code, context) };
}
