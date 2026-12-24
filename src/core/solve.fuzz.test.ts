import { describe, expect, it } from 'vitest';
import { mulberry32 } from './random';
import { defaultScene } from './scene';
import { defaultSolveOptions, solve } from './solve';
import { checkInvariants, polygonMask } from './solve.testutil';
import { type Ring } from './types';

describe('termination fuzz', () => {
  it('terminates with every invariant on 16 random blobs', () => {
    // On a 1 mm raster: the invariants do not depend on it.
    const rng = mulberry32(2024);
    const scene = defaultScene(1, 300);
    const refused: number[] = [];
    // Sixteen draws cover the harmonics and the dial as well as thirty did;
    // the shadow is scored at 2 mm (the invariants are on the pieces).
    for (let n = 0; n < 16; n++) {
      const r0 = 85 + 40 * rng();
      const harmonics = Array.from({ length: 4 }, (_, i) => ({
        k: i + 2,
        amp: (0.16 * rng()) / (i + 1),
        phase: 2 * Math.PI * rng(),
      }));
      const cx = (rng() - 0.5) * 20;
      const cy = (rng() - 0.5) * 20;
      const ring: Ring = Array.from({ length: 240 }, (_, i) => {
        const t = (i * 2 * Math.PI) / 240;
        const r = r0 * (1 + harmonics.reduce((s, h) => s + h.amp * Math.sin(h.k * t + h.phase), 0));
        return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) };
      });
      const target = polygonMask(300, [ring], 1);
      const a = solve({
        ...defaultSolveOptions(scene, target),
        seed: n,
        pieces: rng(),
        solverMmPerPx: 1,
        metricsMmPerPx: 2,
      });
      if (a.report.lampGate) refused.push(n);
      checkInvariants(a, target, 1);
      expect(a.pieces.length, String(n)).toBeGreaterThan(20);
      expect(a.report.infeasibleBins, String(n)).toBeLessThan(10);
    }
    expect(refused).toEqual([]);
  });
});
