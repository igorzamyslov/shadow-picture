import { describe, expect, it } from 'vitest';
import { fixtureMask } from './fixtures';
import { rasterizeAssembly } from './heightfield';
import { computeMetrics } from './metrics';
import { buildProfile, prefilterTarget } from './profile';
import { gridAtResolution } from './raster';
import { mulberry32 } from './random';
import { buildRuleViolations, gapViolations } from './rules';
import { solveScatter } from './scatter';
import { defaultScene } from './scene';
import { renderShadow, windowGuardPx } from './simulate';
import { filterParams } from './solve';

const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
const raw = fixtureMask('bird', grid);
const rho = 0.55;
const fp = filterParams(scene, grid, raw, rho);
const filtered = prefilterTarget(grid, raw, fp.filterRadiusMm);
const profile = buildProfile(grid, filtered, scene.lamp, {
  filterRadiusMm: 0,
  mergeGapMm: fp.mergeGapMm,
});
// A coarse pitch keeps this test quick; the pass works the same at any.
const pitch = 2;
const samples = 16;

function run(repair: boolean): ReturnType<typeof solveScatter> {
  return solveScatter(
    scene,
    grid,
    filtered,
    profile,
    {
      clusterSize: rho,
      pieces: 0.5,
      gapMm: 1,
      ...(repair ? { repair: { target: raw, mmPerPx: pitch, samples } } : {}),
    },
    mulberry32(1),
  );
}

describe('repair pass', () => {
  const plain = run(false);
  const fixed = run(true);

  it('darkens the bird where the plain scatter left it lit, and breaks no rule', () => {
    const lit = (r: ReturnType<typeof solveScatter>): number => {
      const hf = rasterizeAssembly(scene, profile, r.pieces, pitch);
      const field = renderShadow(scene, hf, hf.grid, { samples });
      const m = computeMetrics({
        scene,
        profile,
        pieces: r.pieces,
        hf,
        field,
        clusterSize: rho,
        infeasibleBins: 0,
        droppedFeatures: 0,
        target: raw,
      });
      return m.litBeyondClusterMm2;
    };
    expect(fixed.notes.some((n) => n.startsWith('repair pass'))).toBe(true);
    expect(lit(fixed)).toBeLessThan(lit(plain));
    for (const p of fixed.pieces)
      expect(buildRuleViolations(scene, profile, p), String(p.id)).toEqual([]);
    expect(gapViolations(fixed.pieces, 1)).toEqual([]);
  });

  it('keeps its incremental shadow equal to a fresh one of the final pieces', () => {
    const shadow = fixed.shadow;
    if (!shadow) throw new Error('no shadow');
    const hf = rasterizeAssembly(scene, profile, fixed.pieces, pitch);
    expect(Array.from(shadow.hf.ids)).toEqual(Array.from(hf.ids));
    const field = renderShadow(scene, hf, hf.grid, { samples });
    let worst = 0;
    for (let i = 0; i < field.data.length; i++)
      worst = Math.max(worst, Math.abs((field.data[i] ?? 0) - (shadow.field.data[i] ?? 0)));
    expect(worst).toBe(0);
  });

  it('a windowed render is exact inside its window', () => {
    const hf = rasterizeAssembly(scene, profile, plain.pieces, pitch);
    const full = renderShadow(scene, hf, hf.grid, { samples });
    const g = windowGuardPx(hf.grid);
    const win = { x0: 140, y0: 10, x1: 170, y1: 60 };
    const part = renderShadow(scene, hf, hf.grid, { samples, window: win });
    let worst = 0;
    for (let y = win.y0 + g; y <= win.y1 - g; y++) {
      for (let x = win.x0 + g; x <= win.x1 - g; x++) {
        const i = y * hf.grid.width + x;
        worst = Math.max(worst, Math.abs((full.data[i] ?? 0) - (part.data[i] ?? 0)));
      }
    }
    expect(worst).toBe(0);
  });
});
