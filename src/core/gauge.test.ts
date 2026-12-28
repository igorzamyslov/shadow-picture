import { describe, expect, it } from 'vitest';
import {
  GAUGE_REACH_MM,
  GAUGE_SIZES,
  type GaugeReadings,
  type GaugeSize,
  HOLE_OFFSET_MM,
  SCALE_LIFT_MM,
  chooseGauge,
  measureLamp,
  nearestToLamp,
} from './gauge';
import { type GaugeSetup, seenSpot } from './gauge.testutil';
import { rasterizeAssembly } from './heightfield';
import { buildProfile } from './profile';
import { createMask, gridAtResolution, rasterizeRing } from './raster';
import { defaultScene } from './scene';
import { renderShadow } from './simulate';
import { suggestLampHeight } from './sizes';
import { type Scene } from './types';

const BED = { width: 210, depth: 210, height: 250 };
const sceneAt = (heightMm: number): Scene => {
  const scene = defaultScene(1);
  return { ...scene, lamp: { ...scene.lamp, heightMm } };
};
function planFor(heightMm: number, distance = 0) {
  const choice = chooseGauge(sceneAt(heightMm), BED, distance);
  if (!choice.ok) throw new Error(`no gauge at ${String(heightMm)}: ${choice.why}`);
  return choice.plan;
}

/** What somebody reads who loses the light at `edge` of its brightest. */
function readingsOf(setup: GaugeSetup, edge = 0.15): GaugeReadings {
  const left = seenSpot(setup, 'left', edge, 60);
  const right = seenSpot(setup, 'right', edge, 60);
  const middle = seenSpot(setup, 'middle', edge, 60);
  return {
    left: -(left.from + left.to) / 2,
    right: (right.from + right.to) / 2,
    from: middle.from + 20,
    to: middle.to + 20,
  };
}
const onMarks = (r: GaugeReadings, off: readonly number[] = [0, 0, 0, 0]): GaugeReadings => ({
  left: Math.round(r.left) + (off[0] ?? 0),
  right: Math.round(r.right) + (off[1] ?? 0),
  from: Math.round(r.from) + (off[2] ?? 0),
  to: Math.round(r.to) + (off[3] ?? 0),
});
function measured(size: GaugeSize, r: GaugeReadings) {
  const result = measureLamp(size, r);
  if (!result.ok) throw new Error(result.problem);
  return result.measure;
}
const quantile = (v: readonly number[], p: number): number =>
  [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))] ?? NaN;

describe('the ray model of the gauge', () => {
  it('throws light where the solver’s own shadow simulation does', () => {
    // A thin wall as wide as the outer holes are apart: its shadow's sides are where they throw light.
    const base = defaultScene(1, 300);
    const [light, high, distance] = [50, 25, 30];
    const scene: Scene = { ...base, lamp: { ...base.lamp, heightMm: light, emitterAxialMm: 0 } };
    const grid = gridAtResolution(scene.board, 0.5);
    const board = createMask(grid.width, grid.height);
    rasterizeRing(
      grid,
      [
        { x: -140, y: -140 },
        { x: 140, y: -140 },
        { x: 140, y: 140 },
        { x: -140, y: 140 },
      ],
      board,
    );
    const profile = buildProfile(grid, board, { x: 0, y: 0 }, { filterRadiusMm: 0 });
    const wall = {
      id: 0,
      footprint: [
        { x: distance, y: -HOLE_OFFSET_MM },
        { x: distance + 1, y: -HOLE_OFFSET_MM },
        { x: distance + 1, y: HOLE_OFFSET_MM },
        { x: distance, y: HOLE_OFFSET_MM },
      ],
      role: 'rim',
      plane: { z0: high, gx: 0, gy: 0 },
      minHeightMm: high,
    } as const;
    const hf = rasterizeAssembly(scene, profile, [wall], 0.5);
    expect(hf.heights.reduce((a, b) => Math.max(a, b))).toBeCloseTo(high, 3);
    const field = renderShadow(scene, hf, hf.grid, { samples: 64 });
    // Just inside the shadow's far edge, at x = distance · L/(L − h) = 60.
    const row = 57.25;
    const darkAt = (y: number): number =>
      field.data[Math.floor((150 - y) / 0.5) * field.width + Math.floor((row + 150) / 0.5)] ?? 0;
    let side = 0;
    while (darkAt(side) > 0.5) side += 0.1;

    const size: GaugeSize = { ...planFor(50).size, outerMm: light * (1 - distance / row) };
    const spot = seenSpot(
      { size, light, distance, aside: 0, glowWidth: 8, glowHeight: 0 },
      'right',
      0.5,
      200,
    );
    expect(Math.abs((spot.from + spot.to) / 2 - side)).toBeLessThan(1);
  });
});

describe('a lamp read off the gauge', () => {
  it('comes back within 3 % in height, wherever the gauge stands and however the eye judges', () => {
    const height: number[] = [];
    const glow: number[] = [];
    for (const lz of [34, 40, 49, 63, 89, 110, 141, 200])
      for (const distance of [0, 50, 100, 150])
        for (const glowWidth of [5, 8, 12]) {
          const plan = planFor(lz, distance);
          const setup = {
            size: plan.size,
            light: lz - SCALE_LIFT_MM,
            distance: Math.max(distance, nearestToLamp(sceneAt(lz), plan.size)),
            aside: 2,
            glowWidth,
            glowHeight: 4,
          };
          for (const edge of [0.07, 0.25]) {
            const read = readingsOf(setup, edge);
            for (const off of [
              [0, 0, 0, 0],
              [1, 0, 0, 1],
              [0, -1, -1, 0],
              [-1, 1, 1, 0],
            ]) {
              const m = measured(plan.size, onMarks(read, off));
              height.push(Math.abs(m.heightMm / lz - 1));
              if (m.glowMm !== null && glowWidth >= 8)
                glow.push(Math.abs(m.glowMm / glowWidth - 1));
            }
          }
        }
    expect(quantile(height, 0.5)).toBeLessThan(0.012);
    expect(quantile(height, 0.95)).toBeLessThan(0.03);
    expect(quantile(glow, 0.5)).toBeLessThan(0.2);
  });

  it('does not care where it is aimed', () => {
    for (const lz of [40, 110]) {
      const { size } = planFor(lz, 60);
      const at = (degrees: number): number =>
        measured(
          size,
          readingsOf({
            size,
            light: lz - SCALE_LIFT_MM,
            distance: 60,
            aside: 60 * Math.tan((degrees * Math.PI) / 180),
            glowWidth: 8,
            glowHeight: 4,
          }),
        ).heightMm;
      for (const degrees of [-5, 5]) expect(Math.abs(at(degrees) / at(0) - 1)).toBeLessThan(0.02);
    }
  });

  it('reads the same left and right only with the lamp on its middle line', () => {
    const { size } = planFor(63, 60);
    const setup = { size, light: 62, distance: 60, glowWidth: 8, glowHeight: 4 };
    const middle = readingsOf({ ...setup, aside: 0 });
    expect(Math.abs(middle.left - middle.right)).toBeLessThan(0.6);
    // The lamp is to the right: the left spot reads more, and the gauge has to go to the right.
    const off = readingsOf({ ...setup, aside: 4 });
    expect(off.left - off.right).toBeGreaterThan(4);
  });

  it('says a glow is too small to measure instead of guessing', () => {
    const { size } = planFor(40);
    const read = readingsOf({
      size,
      light: 39,
      distance: 25,
      aside: 0,
      glowWidth: 2,
      glowHeight: 2,
    });
    expect(measured(size, onMarks(read)).glowMm).toBeNull();
  });

  it('refuses readings that contradict each other, and names what is wrong', () => {
    const { size } = planFor(40);
    const good = { left: 56, right: 56, from: 14, to: 26 };
    expect(measureLamp(size, good).ok).toBe(true);
    const problem = (r: Partial<GaugeReadings>): string => {
      const result = measureLamp(size, { ...good, ...r });
      return result.ok ? 'none' : result.problem;
    };
    expect(problem({ left: 35, right: 35 })).toBe('too-close');
    expect(problem({ left: 81, right: 81 + 40 })).toBe('too-far');
    expect(problem({ left: 66 })).toBe('midway');
    expect(problem({ from: 26, to: 14 })).toBe('narrow');
    expect(problem({ from: 0, to: 40 })).toBe('wide');
  });
});

describe('the gauge to print', () => {
  it('fits the light of every picture size up to the largest', () => {
    for (const board of [200, 400, 1000, 3000, 10_000]) {
      const lz = suggestLampHeight(board, 250);
      const { size } = planFor(lz);
      expect(size.fromMm * 0.9, String(board)).toBeLessThanOrEqual(lz);
      expect(size.toMm * 1.1, String(board)).toBeGreaterThanOrEqual(lz);
    }
  });

  it('says why there is none', () => {
    const why = (lz: number, bed = BED): string => {
      const c = chooseGauge(sceneAt(lz), bed);
      return c.ok ? 'fits' : c.why;
    };
    expect(why(15)).toBe('too-low');
    expect(why(GAUGE_REACH_MM * 1.2)).toBe('too-high');
    expect(why(40, { ...BED, width: 140, depth: 140 })).toBe('bed');
    expect(why(200, { ...BED, height: 60 })).toBe('print-height');
  });

  it('has sizes whose ranges meet, so that no height falls between two', () => {
    GAUGE_SIZES.slice(1).forEach((s, i) => {
      expect(s.fromMm).toBeLessThanOrEqual((GAUGE_SIZES[i]?.toMm ?? 0) + 1);
    });
  });
});
