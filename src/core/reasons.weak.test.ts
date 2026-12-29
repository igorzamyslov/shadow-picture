import { describe, expect, it } from 'vitest';
import { fixtureMask, silhouetteMask } from './fixtures';
import { type Mask, createMask, gridAtResolution } from './raster';
import { grid, reason, run, scene, withLamp } from './reasons.testutil';
import { defaultScene } from './scene';
import { type Assembly, type SolveReason } from './types';

describe('verdicts: a weak result', () => {
  /** Weak, blamed first on `code`, and better once that is put right. */
  function blamed<C extends SolveReason['code']>(
    a: Assembly,
    code: C,
    fix: (r: Extract<SolveReason, { code: C }>) => Assembly,
  ): void {
    expect(a.status).toBe('ok');
    expect(a.reasons[0]?.code).toBe(code);
    expect(reason(a, 'poor-match').severity).toBe('weak');
    const fixed = fix(reason(a, code));
    expect(fixed.reasons.map((r) => r.code)).not.toContain('poor-match');
    expect(fixed.metrics.iouBeyondCluster).toBeGreaterThan(a.metrics.iouBeyondCluster + 0.05);
  }
  const head = fixtureMask('head', grid);

  it('a lamp too low for any block under it', () => {
    const small = defaultScene(1, 150);
    const target = fixtureMask('head', gridAtResolution(small.board, 150 / 400));
    const at = (heightMm: number): Assembly =>
      run(
        target,
        {},
        {
          ...small,
          lamp: {
            ...small.lamp,
            heightMm,
            glassDiameterMm: 10,
            emitterAxialMm: 0,
            emitterLateralMm: 2,
          },
        },
      );
    blamed(at(12), 'lamp-too-low', (r) => at(r.minHeightMm));
  });

  it('a lamp too high, also with a glass so large that the picture looks too small for it', () => {
    const at = (heightMm: number): Assembly =>
      run(head, {}, withLamp({ heightMm, glassDiameterMm: 150 }));
    blamed(at(200), 'lamp-too-high', (r) => at(r.maxHeightMm));
  });

  it('a silhouette in parts, with light between them', () => {
    const discs = (list: readonly (readonly [number, number, number])[]): Mask => {
      const m = createMask(300, 300);
      for (const [cx, cy, r] of list) {
        for (let y = 0; y < 300; y++)
          for (let x = 0; x < 300; x++) if (Math.hypot(x - cx, y - cy) < r) m.data[y * 300 + x] = 1;
      }
      return m;
    };
    // The first is open right beside the lamp, the second only further out, and only with the lamp
    // held off its middle: by itself the lamp takes a place where the parts close the gaps.
    const held = { autoLamp: false };
    for (const [parts, over, lit] of [
      [
        discs([
          [150, 190, 75],
          [60, 60, 55],
          [240, 60, 55],
        ]),
        {},
        scene,
      ],
      [
        discs([
          [150, 150, 60],
          [45, 150, 42],
          [255, 150, 42],
          [150, 45, 42],
        ]),
        held,
        withLamp({ x: 25, y: 45 }),
      ],
    ] as const) {
      blamed(run(head, { silhouette: parts, ...over }, lit), 'silhouette-open', (r) => {
        expect(r.openShare).toBeGreaterThan(0.02);
        return run(head, { silhouette: silhouetteMask('heart', 180, 165) });
      });
    }
  });

  it('a picture that is only a line', () => {
    const s = defaultScene(1, 3000);
    const g = gridAtResolution(s.board, 7.5);
    const arc = (widthMm: number): Mask => {
      const m = createMask(g.width, g.height);
      for (let y = 0; y < g.height / 2; y++) {
        for (let x = 0; x < g.width; x++) {
          const r = Math.hypot(x - g.width / 2, y - g.height / 2) * 7.5;
          if (r < 1250 && r > 1250 - widthMm) m.data[y * g.width + x] = 1;
        }
      }
      return m;
    };
    blamed(run(arc(70), { metricsMmPerPx: 15 }, s), 'picture-too-thin', (r) => {
      expect(r.widthMm).toBeCloseTo(70, -1);
      return run(arc(r.minWidthMm), { metricsMmPerPx: 15 }, s);
    });
  });
});
