/**
 * The honest readout.
 *
 * The old tool reported a point-light accuracy figure, which flattered results
 * that a real bulb would turn to mush. Everything here is measured against the
 * soft shadow the user will actually get, and the things no knob can fix — the
 * blur floor the bulb imposes, the usable band of piece heights — are stated
 * rather than hidden.
 */

import { type JSX } from 'react';
import { magnificationBand, penumbraWidth } from '../core/scene';
import { type Assembly, type SceneConfig } from '../core/types';

export interface ReadoutProps {
  readonly assembly: Assembly;
  readonly scene: SceneConfig;
  readonly blurBudgetMm: number;
  readonly droppedSectors: number;
  readonly elapsedMs: number;
}

export function Readout({
  assembly,
  scene,
  blurBudgetMm,
  droppedSectors,
  elapsedMs,
}: ReadoutProps): JSX.Element {
  const { metrics } = assembly;
  const band = magnificationBand(scene, blurBudgetMm);
  const tops = assembly.pieces.map((p) => p.top);
  const lowest = tops.length > 0 ? Math.min(...tops) : 0;
  const highest = tops.length > 0 ? Math.max(...tops) : 0;
  const clusterRadius = assembly.pieces.reduce((worst, piece) => {
    let r = worst;
    for (const p of piece.base) {
      r = Math.max(r, Math.hypot(p.x - scene.bulb.center.x, p.y - scene.bulb.center.y));
    }
    return r;
  }, 0);

  return (
    <div className="readout">
      <h3>Result</h3>
      <Row
        label="Contrast"
        value={pct(metrics.contrast)}
        hint="how much darker the picture is than the wall around it — the number that decides whether it reads at all"
        tone={metrics.contrast > 0.55 ? 'good' : metrics.contrast > 0.35 ? 'fair' : 'poor'}
      />
      <Row label="Shadow match" value={pct(metrics.softIou)} hint="soft IoU against the target" />
      <Row label="Coverage" value={pct(metrics.coverage)} hint="of the target at least half in shadow" />
      <Row label="Spill" value={pct(1 - metrics.precision)} hint="of the shadow landing outside the target" />
      <Row
        label="Gives away"
        value={pct(metrics.tellTale)}
        hint="how much of the shadow the unlit object sits on top of — lower means you cannot read the picture off it"
        tone={metrics.tellTale < 0.35 ? 'good' : metrics.tellTale < 0.6 ? 'fair' : 'poor'}
      />

      <h3>Physics</h3>
      <Row
        label="Softest edge"
        value={`${round(metrics.maxBlur)} mm`}
        hint={`the blur floor for this bulb is ${round(penumbraWidth(scene.bulb.radius, band.min))} mm`}
      />
      <Row
        label="Magnification"
        value={`${band.min.toFixed(2)}–${band.max.toFixed(2)}×`}
        hint="the usable band; higher needs less material but blurs more"
      />
      <Row
        label="Piece heights"
        value={`${round(lowest)}–${round(highest)} mm`}
        hint={`standing on the board, under a bulb at ${round(scene.bulb.center.z)} mm`}
      />

      <h3>To build</h3>
      <Row label="Pieces" value={`${String(metrics.pieceCount)}${metrics.decorativeCount > 0 ? ` (${String(metrics.decorativeCount)} decorative)` : ''}`} />
      <Row
        label="Filament"
        value={`${(metrics.filamentMm3 / 1000).toFixed(0)} cm³`}
        hint={`walls and sparse infill; the solids enclose ${(metrics.volumeMm3 / 1000).toFixed(0)} cm³`}
      />
      <Row label="Cluster" value={`${round(clusterRadius * 2)} mm across`} hint={`on a ${round(scene.wall.width)} × ${round(scene.wall.height)} mm board`} />
      {metrics.silhouetteFill < 1 && (
        <Row label="Silhouette filled" value={pct(metrics.silhouetteFill)} />
      )}
      {droppedSectors > 0 && (
        <p className="readout__warn">
          {droppedSectors} sector{droppedSectors === 1 ? '' : 's'} dropped — the target is
          finer there than the printer can manage.
        </p>
      )}
      <p className="readout__meta">solved in {Math.round(elapsedMs)} ms</p>
    </div>
  );
}

interface RowProps {
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly tone?: 'good' | 'fair' | 'poor';
}

function Row({ label, value, hint, tone }: RowProps): JSX.Element {
  return (
    <div className="readout__row">
      <span className="readout__label">{label}</span>
      <span className={`readout__value${tone ? ` readout__value--${tone}` : ''}`}>{value}</span>
      {hint && <span className="readout__hint">{hint}</span>}
    </div>
  );
}

function pct(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

function round(value: number): string {
  return String(Math.round(value));
}
