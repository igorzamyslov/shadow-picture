/**
 * The honest readout.
 *
 * The old tool reported a point-light accuracy figure, which flattered results
 * that a real bulb would turn to mush. Everything here is measured against the
 * soft shadow the user will actually get, and the things that cannot be fixed
 * by turning a knob — the bright disc around the bulb, the blur floor — are
 * stated rather than hidden.
 */

import { type JSX } from 'react';
import { magnificationBand, penumbraWidth } from '../core/scene';
import { type Assembly, type SceneConfig } from '../core/types';

export interface ReadoutProps {
  readonly assembly: Assembly;
  readonly scene: SceneConfig;
  readonly blurBudgetMm: number;
  readonly unreachablePatches: number;
  readonly elapsedMs: number;
}

export function Readout({
  assembly,
  scene,
  blurBudgetMm,
  unreachablePatches,
  elapsedMs,
}: ReadoutProps): JSX.Element {
  const { metrics } = assembly;
  const band = magnificationBand(scene, blurBudgetMm);
  const heights = assembly.tiles.map((t) => t.z);
  const lowest = heights.length > 0 ? Math.min(...heights) : 0;
  const highest = heights.length > 0 ? Math.max(...heights) : 0;
  const clusterRadius = assembly.tiles.reduce((worst, tile) => {
    let r = worst;
    for (const p of tile.outline) {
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

      <h3>Physics</h3>
      <Row
        label="Bright disc"
        value={`${round(metrics.unshadeableRadius)} mm radius`}
        hint="around the bulb, unshadeable at any height — the material would have to be inside the glass"
      />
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
        label="Tile heights"
        value={`${round(lowest)}–${round(highest)} mm`}
        hint={`off a board, under a bulb at ${round(scene.bulb.center.z)} mm`}
      />

      <h3>To build</h3>
      <Row label="Pieces" value={`${String(metrics.tileCount)}${metrics.decorativeCount > 0 ? ` (${String(metrics.decorativeCount)} decorative)` : ''}`} />
      <Row label="Filament" value={`${(metrics.volumeMm3 / 1000).toFixed(1)} cm³`} hint="tiles and pegs" />
      <Row label="Cluster" value={`${round(clusterRadius * 2)} mm across`} hint={`on a ${round(scene.wall.width)} × ${round(scene.wall.height)} mm board`} />
      {metrics.silhouetteFill < 1 && (
        <Row label="Silhouette filled" value={pct(metrics.silhouetteFill)} />
      )}
      {unreachablePatches > 0 && (
        <p className="readout__warn">
          {unreachablePatches} patch{unreachablePatches === 1 ? '' : 'es'} could not be
          placed — too close to the bulb, or too fine to print at any height.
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
