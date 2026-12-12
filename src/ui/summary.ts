/**
 * The result in plain words: the headline (how well the shadow matches and what it takes to build),
 * the notes that need the person's attention, each with a way out where there is one, and the
 * details behind a disclosure. Numbers come straight from `assembly.metrics` / `assembly.report`,
 * always with their units. Estimates say "about"; nothing is glossed.
 */

import { type Assembly, type Piece } from '../core/types';

/** 1.75 mm filament: mm³ per metre. */
const FILAMENT_MM3_PER_M = Math.PI * 0.875 ** 2 * 1000;
/** The largest board the settings allow (Controls' board field). */
export const BOARD_MAX_MM = 1200;

export interface Note {
  /** Said in bold first: what is wrong, in a few words. */
  readonly title: string;
  readonly text: string;
  /** A change that answers it, when one is well defined. */
  readonly action?: { readonly label: string; readonly boardLongMm: number };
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
  readonly solverNotes: readonly string[];
}

const pct = (v: number): string => `${(100 * v).toFixed(0)} %`;
/** One decimal: overhangs that matter are often well under 1 %. */
const pctFine = (v: number): string => `${(100 * v).toFixed(1)} %`;
const mm = (v: number, digits = 0): string => `${v.toFixed(digits)} mm`;
/** Profile bins → degrees of direction round the lamp. */
const degrees = (bins: number, total: number): string => `${((360 * bins) / Math.max(1, total)).toFixed(0)}°`;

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

function notesOf(a: Assembly, boardLongMm: number): Note[] {
  const out: Note[] = [];
  const { report, metrics, profile } = a;
  if (report.lampGate) {
    const scale = report.lampGate.scaleNeeded;
    const bigger = Math.ceil((boardLongMm * scale) / 10) * 10;
    out.push({
      title: 'The picture is small for the lamp.',
      text: `The blocks crowd the bulb, so the shadow's edge goes soft. A board about ${scale.toFixed(1)} times as big fixes it.`,
      ...(bigger <= BOARD_MAX_MM && bigger > boardLongMm
        ? { action: { label: `Use a ${String(bigger)} mm board`, boardLongMm: bigger } }
        : {}),
    });
  }
  if (a.pieces.length === 0 && report.notes.some((n) => n.startsWith('no lamp position'))) {
    out.push({
      title: 'There is no room for the lamp.',
      text: 'No dark part of the picture is wide enough to hide the bulb. Try a bolder picture, or a smaller glass in More options.',
    });
  }
  if (report.infeasibleBins > 0) {
    out.push({
      title: 'Some of the outline is out of reach.',
      text: `In ${degrees(report.infeasibleBins, profile.bins)} of directions round the lamp no block fits, so the shadow stops short of the outline there.`,
    });
  }
  for (const d of report.droppedFeatures) {
    const missing = d.uncoveredBins >= d.bins;
    out.push({
      title: missing ? 'A detached part is left out.' : 'A detached part is only partly drawn.',
      text: `It is about ${degrees(d.bins, profile.bins)} wide, seen from the lamp${
        missing ? '' : `, and ${degrees(d.uncoveredBins, profile.bins)} of it is missing`
      }: ${d.reason}.`,
    });
  }
  if (report.silhouetteOverhang !== undefined && report.silhouetteOverhang > 0) {
    out.push({
      title: 'The silhouette sticks out.',
      text: `${pctFine(report.silhouetteOverhang)} of it lies outside the picture and will cast stray shadow. A smaller or simpler silhouette avoids it.`,
    });
  }
  if (metrics.tallestMm > 0 && metrics.spill > 0.05) {
    out.push({
      title: 'Some shadow spills over.',
      text: `${pct(metrics.spill)} of the picture's area in shadow lands outside its outline.`,
    });
  }
  return out;
}

export function summarise(a: Assembly, boardLongMm: number, elapsedMs: number | null): Summary {
  const m = a.metrics;
  const notes = notesOf(a, boardLongMm);
  const details: DetailRow[] = [];
  const coverage = a.report.mosaicCoverage;
  if (coverage) details.push({ label: 'Silhouette covered', value: `${pct(coverage.exceptGaps)}, gaps left out` });
  details.push({
    label: 'Outline',
    value: `off by ${mm(m.outlineErrorMeanMm, 1)} on average, ${mm(m.outlineErrorP95Mm, 1)} at most`,
  });
  details.push({
    label: 'Light gaps in the shadow',
    value: `${m.litBeyondClusterMm2.toFixed(0)} mm² (${m.litBeyondClusterPct.toFixed(1)} %)`,
  });
  // Runs beyond the first are the picture's detached parts on a ray.
  const detached = m.runCoverage.filter((r) => r.run > 1 && r.targetMm2 > 0);
  if (detached.length > 0) {
    const area = detached.reduce((s, r) => s + r.targetMm2, 0);
    const dark = detached.reduce((s, r) => s + r.targetMm2 * r.darkFraction, 0);
    details.push({ label: 'Detached parts in shadow', value: pct(area > 0 ? dark / area : 1) });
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
    label: 'Filament',
    value: `about ${m.filamentGrams.toFixed(0)} g (${(m.filamentMm3 / FILAMENT_MM3_PER_M).toFixed(1)} m)`,
  });
  details.push({ label: 'Lamp', value: `${mm(a.scene.lamp.heightMm)} above the board` });
  if (elapsedMs !== null) details.push({ label: 'Worked out in', value: `${(elapsedMs / 1000).toFixed(1)} s` });

  const empty = m.pieces === 0;
  return {
    tone: notes.length > 0 || empty ? 'warn' : 'fit',
    title: empty ? 'No blocks for this picture yet' : `The shadow matches ${pct(m.iouBeyondCluster)} of the picture`,
    line: empty
      ? 'See the note below.'
      : `${String(m.pieces)} blocks · the tallest ${mm(m.tallestMm)} · about ${m.filamentGrams.toFixed(0)} g of filament`,
    notes,
    details,
    solverNotes: a.report.notes,
  };
}
