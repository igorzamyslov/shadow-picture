/**
 * The result in plain words: the headline (how well the shadow matches and what it takes to build),
 * the notes that need the person's attention, each with a way out where there is one, and the
 * details behind a disclosure. Every sentence is built here from the report's structured fields
 * (`assembly.metrics`, `assembly.report`); the solver's own `report.notes` are diagnostics and are
 * never shown. One noun for what is printed: "blocks". Estimates say "about"; nothing is glossed.
 */

import { type Assembly, type Piece } from '../core/types';

/** 1.75 mm filament: mm³ per metre. */
const FILAMENT_MM3_PER_M = Math.PI * 0.875 ** 2 * 1000;
/** The largest board the settings allow (Controls' board field). */
export const BOARD_MAX_MM = 1200;
/** The smallest board the settings allow. */
export const BOARD_MIN_MM = 150;
/** The board the examples and the defaults are drawn for. */
export const BOARD_DEFAULT_MM = 400;

/**
 * Under this share of the picture matched, the headline says "only" and names the likely cause.
 * The examples on their default board match 97 to 98 %; a thin picture about 84 %.
 */
export const LOW_MATCH = 0.6;
/** Under this, the blocks cast too little of the picture to be worth printing: Download is blocked. */
export const UNUSABLE_MATCH = 0.2;
/** A silhouette that sticks out this far is worth a fix of its own. */
const OVERHANG_FIX = 0.05;

export type NoteAction =
  | { readonly kind: 'board'; readonly label: string; readonly boardLongMm: number }
  | { readonly kind: 'remove-silhouette'; readonly label: string };

export interface Note {
  /** Said in bold first: what is wrong, in a few words. */
  readonly title: string;
  readonly text: string;
  /** A change that answers it, when one is well defined. */
  readonly action?: NoteAction;
}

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

/**
 * A share as a percentage that never rounds to a claim it has not earned: 0.997 is "99.7 %", not
 * "100 %", and 0.004 is "0.4 %", not "0 %".
 */
export function percent(v: number): string {
  const p = 100 * v;
  let s = p.toFixed(0);
  if ((s === '100' && p < 100) || (s === '0' && p > 0)) s = p.toFixed(1);
  if (s === '100.0' && p < 100) s = '99.9';
  if (s === '0.0' && p > 0) return 'under 0.1 %';
  return `${s} %`;
}

/** "1 block", "2 blocks". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

const mm = (v: number, digits = 0): string => `${v.toFixed(digits)} mm`;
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

/** A bigger board, rounded up to 10 mm, when one is allowed. */
function boardAction(boardLongMm: number, scale: number): NoteAction | undefined {
  const bigger = Math.ceil((boardLongMm * scale) / 10) * 10;
  return bigger <= BOARD_MAX_MM && bigger > boardLongMm
    ? { kind: 'board', label: `Use a ${String(bigger)} mm board`, boardLongMm: bigger }
    : undefined;
}

/** No dark part of the picture can hide the bulb: the solver found no place for the lamp. */
function noLampRoom(a: Assembly): boolean {
  return a.pieces.length === 0 && a.profile.runs.every((runs) => runs.length === 0);
}

function notesOf(a: Assembly, boardLongMm: number): Note[] {
  const out: Note[] = [];
  const { report, metrics, profile } = a;
  if (noLampRoom(a)) {
    out.push({
      title: 'There is no room for the lamp.',
      text: 'No dark part of the picture is wide enough to hide the bulb. Try a bolder picture, or a smaller glass in More options.',
    });
  }
  const overhang = report.silhouetteOverhang ?? 0;
  if (overhang > 0.002) {
    const action: NoteAction | undefined =
      overhang < OVERHANG_FIX
        ? undefined
        : boardLongMm < BOARD_DEFAULT_MM
          ? {
              kind: 'board',
              label: `Use a ${String(BOARD_DEFAULT_MM)} mm board`,
              boardLongMm: BOARD_DEFAULT_MM,
            }
          : { kind: 'remove-silhouette', label: 'Remove the silhouette' };
    out.push({
      title: 'The silhouette sticks out of the picture.',
      text: `${percent(overhang)} of it lies outside the picture's outline, so the blocks there cast shadow where the picture has none. A smaller silhouette, or a bigger board, avoids it.`,
      ...(action ? { action } : {}),
    });
  }
  if (report.lampGate) {
    const scale = report.lampGate.scaleNeeded;
    const action = boardAction(boardLongMm, scale);
    out.push({
      title: 'The picture is small for the lamp.',
      text: `The blocks crowd the bulb, so the shadow's edge goes soft. A board about ${scale.toFixed(1)} times as big fixes it.`,
      ...(action ? { action } : {}),
    });
  }
  if (report.infeasibleBins > 0) {
    out.push({
      title: 'Some of the outline is out of reach.',
      text: `In ${degrees(report.infeasibleBins, profile.bins)} of directions round the lamp no block reaches the outline, so the shadow stops short there.`,
    });
  }
  for (const d of report.droppedFeatures) {
    const missing = d.uncoveredBins >= d.bins;
    const why =
      a.mode === 'mosaic'
        ? 'The blocks of a silhouette cast one outline, so a part of the picture apart from it cannot be drawn.'
        : missing
          ? 'No block fits there.'
          : `${degrees(d.uncoveredBins, profile.bins)} of it has no block.`;
    out.push({
      title: missing
        ? 'A separate part of the picture is left out.'
        : 'A separate part of the picture is only partly drawn.',
      text: `It is about ${degrees(d.bins, profile.bins)} wide, seen from the lamp. ${why}`,
    });
  }
  if (metrics.tallestMm > 0 && metrics.spill > 0.05) {
    out.push({
      title: 'Some shadow spills over.',
      text: `${percent(metrics.spill)} of the picture's area in shadow lands outside its outline.`,
    });
  }
  return out;
}

/** Where the lamp stands, from the board's centre, in words. */
function lampWhere(a: Assembly): string {
  const { x, y, heightMm } = a.scene.lamp;
  const parts: string[] = [];
  if (Math.abs(x) >= 1) parts.push(`${mm(Math.abs(x))} ${x < 0 ? 'left' : 'right'}`);
  if (Math.abs(y) >= 1) parts.push(`${mm(Math.abs(y))} ${y < 0 ? 'down' : 'up'}`);
  const at = parts.length > 0 ? `${parts.join(' and ')} from the centre` : 'at the centre';
  return `${mm(heightMm)} above the board, ${at}`;
}

export function summarise(a: Assembly, boardLongMm: number, elapsedMs: number | null): Summary {
  const m = a.metrics;
  const notes = notesOf(a, boardLongMm);
  const details: DetailRow[] = [];
  const coverage = a.report.mosaicCoverage;
  if (coverage)
    details.push({
      label: 'Silhouette covered',
      value: `${percent(coverage.exceptGaps)}, not counting the gaps`,
    });
  details.push({
    label: 'Outline',
    value: `off by ${mm(m.outlineErrorMeanMm, 1)} on average, ${mm(m.outlineErrorP95Mm, 1)} at most`,
  });
  details.push({
    label: 'Light gaps in the shadow',
    value: `${m.litBeyondClusterMm2.toFixed(0)} mm² (${m.litBeyondClusterPct > 0 && m.litBeyondClusterPct < 0.05 ? 'under 0.1 %' : `${m.litBeyondClusterPct.toFixed(1)} %`})`,
  });
  // Runs beyond the first are the picture's separate parts on a ray.
  const detached = m.runCoverage.filter((r) => r.run > 1 && r.targetMm2 > 0);
  if (detached.length > 0) {
    const area = detached.reduce((s, r) => s + r.targetMm2, 0);
    const dark = detached.reduce((s, r) => s + r.targetMm2 * r.darkFraction, 0);
    details.push({ label: 'Separate parts in shadow', value: percent(area > 0 ? dark / area : 1) });
  }
  details.push({ label: 'Blocks', value: `${String(m.pieces)}, the tallest ${mm(m.tallestMm)}` });
  const extent = clusterExtent(a.pieces);
  const { width, height } = a.scene.board;
  details.push({
    label: 'Board',
    value: extent
      ? `${width.toFixed(0)} × ${height.toFixed(0)} mm, the blocks cover ${extent.w.toFixed(0)} × ${extent.h.toFixed(0)} mm`
      : `${width.toFixed(0)} × ${height.toFixed(0)} mm`,
  });
  details.push({
    label: 'To print',
    value: `about ${m.filamentGrams.toFixed(0)} g of filament (${(m.filamentMm3 / FILAMENT_MM3_PER_M).toFixed(1)} m)`,
  });
  details.push({ label: 'Lamp', value: lampWhere(a) });
  if (elapsedMs !== null)
    details.push({ label: 'Worked out in', value: `${(elapsedMs / 1000).toFixed(1)} s` });

  const built = `${count(m.pieces, 'block')} · the tallest ${mm(m.tallestMm)} · about ${m.filamentGrams.toFixed(0)} g of filament`;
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

/**
 * A failed solve in plain words. The worker's message is the solver's own wording, so it is never
 * shown as it is: a picture with nothing dark has its own sentence, anything else a general one.
 */
export function failureWords(message: string): string {
  if (/picture is empty|nothing dark/i.test(message)) {
    return 'The picture has nothing dark in it. Move the black threshold in More options, or invert the picture.';
  }
  return 'Something went wrong while working them out. Retry, or try another picture.';
}
