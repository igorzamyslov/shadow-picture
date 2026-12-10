/**
 * The result in plain words: how well the shadow matches, then what it takes
 * to build, then anything the solver could not do. Numbers come straight from
 * `assembly.metrics` / `assembly.report`; solver chatter (lamp coordinates,
 * penumbra) stays behind a disclosure.
 */

import { type JSX } from 'react';
import { type Assembly, type Piece } from '../core/types';

/** 1.75 mm filament: mm³ per metre. */
const FILAMENT_MM3_PER_M = Math.PI * 0.875 ** 2 * 1000;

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

const pct = (v: number): string => `${(100 * v).toFixed(0)} %`;
/** One decimal: overhangs that matter are often well under 1 %. */
const pctFine = (v: number): string => `${(100 * v).toFixed(1)} %`;
/** Profile bins → degrees of direction round the lamp. */
const degrees = (bins: number, total: number): string => `${((360 * bins) / Math.max(1, total)).toFixed(0)}°`;

function warnings(a: Assembly): string[] {
  const out: string[] = [];
  const { report, metrics, profile } = a;
  if (report.lampGate) {
    // A warning, not a failure: pieces are still produced, just crowded round the glass.
    out.push(
      `The picture is small around the lamp; enlarge it ×${report.lampGate.scaleNeeded.toFixed(2)} (or use a bigger board) for a cleaner shadow.`,
    );
  }
  if (a.pieces.length === 0 && report.notes.some((n) => n.startsWith('no lamp position'))) {
    out.push('There is no spot in the picture wide enough to hide the lamp glass. Use a bolder picture or a smaller glass.');
  }
  if (report.infeasibleBins > 0) {
    out.push(
      `Over ${degrees(report.infeasibleBins, profile.bins)} of directions round the lamp no block could be placed, so the shadow will fall short of the outline there.`,
    );
  }
  for (const d of report.droppedFeatures) {
    out.push(
      `A detached part of the picture (about ${degrees(d.bins, profile.bins)} wide, seen from the lamp) is ${
        d.uncoveredBins >= d.bins ? 'left out' : `only partly drawn (${degrees(d.uncoveredBins, profile.bins)} missing)`
      }: ${d.reason}.`,
    );
  }
  if (report.silhouetteOverhang !== undefined && report.silhouetteOverhang > 0) {
    out.push(
      `The silhouette does not fit inside the picture: ${pctFine(report.silhouetteOverhang)} of it sticks out, which will show as stray shadow.`,
    );
  }
  if (metrics.tallestMm > 0 && metrics.spill > 0.05) {
    out.push(`Some shadow lands outside the picture (${pct(metrics.spill)} of its area).`);
  }
  return out;
}

export interface ReadoutProps {
  readonly assembly: Assembly | null;
  readonly busy: boolean;
  readonly elapsedMs: number | null;
}

export function Readout({ assembly, busy, elapsedMs }: ReadoutProps): JSX.Element {
  if (!assembly) {
    return (
      <div className="readout readout--empty">{busy ? 'Working out the blocks…' : 'Load a picture to begin.'}</div>
    );
  }
  const m = assembly.metrics;
  const extent = clusterExtent(assembly.pieces);
  const warn = warnings(assembly);
  const coverage = assembly.report.mosaicCoverage;
  // Runs beyond the first are the picture's detached parts on a ray.
  const detached = m.runCoverage.filter((r) => r.run > 1 && r.targetMm2 > 0);
  const detachedArea = detached.reduce((s, r) => s + r.targetMm2, 0);
  const detachedDark = detached.reduce((s, r) => s + r.targetMm2 * r.darkFraction, 0);
  const metres = m.filamentMm3 / FILAMENT_MM3_PER_M;

  return (
    <div className={`readout${busy ? ' readout--stale' : ''}`}>
      {m.pieces > 0 && (
        <>
          <p className="readout__headline">
            Shadow matches the picture (beyond the blocks): <strong>{pct(m.iouBeyondCluster)}</strong>
          </p>
          <dl className="readout__list">
            {coverage && (
              <>
                <dt>Silhouette covered</dt>
                <dd>{pct(coverage.exceptGaps)} (gaps excluded)</dd>
              </>
            )}
            <dt>Outline accuracy</dt>
            <dd>
              {m.outlineErrorMeanMm.toFixed(1)} mm typical, {m.outlineErrorP95Mm.toFixed(1)} mm worst
            </dd>
            <dt>Lit gaps in the picture</dt>
            <dd>
              {m.litBeyondClusterMm2.toFixed(0)} mm² ({m.litBeyondClusterPct.toFixed(1)} %)
            </dd>
            {detached.length > 0 && (
              <>
                <dt>Detached parts in shadow</dt>
                <dd>{pct(detachedArea > 0 ? detachedDark / detachedArea : 1)}</dd>
              </>
            )}
            <dt>Pieces</dt>
            <dd>{m.pieces}</dd>
            <dt>Tallest piece</dt>
            <dd>{m.tallestMm.toFixed(0)} mm</dd>
            <dt>Filament</dt>
            <dd>
              ≈ {m.filamentGrams.toFixed(0)} g ({metres.toFixed(1)} m)
            </dd>
            {extent && (
              <>
                <dt>Blocks cover</dt>
                <dd>
                  {extent.w.toFixed(0)} × {extent.h.toFixed(0)} mm of the {assembly.scene.board.width.toFixed(0)} ×{' '}
                  {assembly.scene.board.height.toFixed(0)} mm board
                </dd>
              </>
            )}
          </dl>
        </>
      )}
      {warn.length > 0 && (
        <ul className="readout__warnings">
          {warn.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {assembly.report.notes.length > 0 && (
        <details className="readout__notes">
          <summary>Solver notes{elapsedMs !== null ? ` · ${(elapsedMs / 1000).toFixed(1)} s` : ''}</summary>
          <ul>
            {assembly.report.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
