import { describe, expect, it } from 'vitest';
import {
  GAUGE_FROM_MM,
  GAUGE_REACH_MM,
  type GaugeProblem,
  type GaugeReadings,
  LOW,
  MOST_ASIDE_MM,
  TALL,
  TALL_FROM_MM,
  chooseGauge,
  gaugeTooBig,
  measureLamp,
} from './gauge';
import { type GaugeSetup, look, mixedUp, onMarks, seenSpot } from './gauge.testutil';
import { rasterizeAssembly } from './heightfield';
import { buildProfile } from './profile';
import { createMask, gridAtResolution, rasterizeRing } from './raster';
import { defaultScene } from './scene';
import { renderShadow } from './simulate';
import { suggestLampHeight } from './sizes';
import { type Scene } from './types';

/** The room on the smallest bed the gauge is made for, 180 mm square. */
const BED = { width: 170, depth: 170, height: 180 };
const sceneAt = (heightMm: number): Scene => {
  const scene = defaultScene(1);
  return { ...scene, lamp: { ...scene.lamp, heightMm } };
};
const lit = (heightMm: number, more: Partial<GaugeSetup> = {}): GaugeSetup => ({
  way: heightMm < TALL_FROM_MM ? LOW : TALL,
  heightMm,
  distance: 50,
  aside: 0,
  glowWidth: 8,
  glowHeight: 4,
  ...more,
});
/** What is read by somebody who first tries the way meant for the light, then the other. */
function seen(setup: GaugeSetup, edge?: number) {
  const other = setup.way === LOW ? TALL : LOW;
  return look(setup, edge) ?? look({ ...setup, way: other }, edge);
}
function measured(r: GaugeReadings) {
  const result = measureLamp(r);
  if (!result.ok) throw new Error(result.problem);
  return result.measure;
}
const quantile = (v: readonly number[], p: number): number =>
  [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))] ?? NaN;

const HEIGHTS = [31, 34, 38, 43, 49, 56, 64, 73, 84, 96, 110, 126, 144, 165, 188, 205];
/** Every reading a mark off, one way or the other. */
const MISREAD = [
  [0, 0, 0, 0, 0],
  [1, 0, 0, 0, 1],
  [0, -1, 1, -1, 0],
  [-1, 1, -1, 1, 0],
] as const;

describe('the ray model of the gauge', () => {
  it('throws light where the solver’s own shadow simulation does', () => {
    // A thin wall as wide as the outer windows are apart: its shadow's sides are where they throw light.
    const base = defaultScene(1, 300);
    const [light, high, distance] = [50, 25, 30];
    const first = LOW.lines[0];
    if (!first) throw new Error('no line');
    const half = first.rightMm;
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
        { x: distance, y: -half },
        { x: distance + 1, y: -half },
        { x: distance + 1, y: half },
        { x: distance, y: half },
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

    const spot = seenSpot(
      { ...lit(light + LOW.liftMm), distance, glowHeight: 0 },
      { ...first, highMm: light * (1 - distance / row) },
      'right',
      0.5,
      200,
    );
    expect(Math.abs((spot.from + spot.to) / 2 - side)).toBeLessThan(1);
  });
});

describe('a lamp read off the gauge', () => {
  it('comes back within about 3 % in height, from the right line, up to 80 mm from the lamp', () => {
    const height: number[] = [];
    const glow: number[] = [];
    let [read, unread, wrongLine, refused] = [0, 0, 0, 0];
    for (const heightMm of HEIGHTS)
      for (const distance of [30, 40, 50, 65, 80])
        for (const [glowWidth, glowHeight] of [
          [5, 3],
          [12, 5],
        ] as const)
          for (const edge of [0.07, 0.25]) {
            const setup = lit(heightMm, { distance, aside: 2, glowWidth, glowHeight });
            const spots = seen(setup, edge);
            if (!spots) {
              // The lowest light from far off, or a big glow close by whose spots run together.
              unread++;
              expect(glowWidth, `${String(heightMm)} from ${String(distance)}`).toBe(12);
              continue;
            }
            for (const off of MISREAD) {
              read++;
              const result = measureLamp(onMarks(spots.readings, off));
              if (!result.ok) {
                refused++;
                continue;
              }
              const { measure } = result;
              if (measure.line !== spots.line) wrongLine++;
              height.push(Math.abs(measure.heightMm / heightMm - 1));
              if (measure.glowMm !== null && glowWidth === 12)
                glow.push(Math.abs(measure.glowMm / glowWidth - 1));
            }
          }
    expect(unread).toBeLessThan(7);
    expect(wrongLine).toBe(0);
    expect(refused / read).toBeLessThan(0.04);
    expect(quantile(height, 0.5)).toBeLessThan(0.015);
    expect(quantile(height, 0.95)).toBeLessThan(0.035);
    expect(quantile(glow, 0.5)).toBeLessThan(0.2);
  });

  it('reads on past its best, less exactly: from 15 cm off, and up to 250 mm high', () => {
    const errors: number[] = [];
    for (const [heightMm, distance] of [
      [60, 125],
      [90, 150],
      [130, 150],
      [170, 125],
      [225, 80],
      [250, 80],
    ] as const) {
      const spots = seen(lit(heightMm, { distance }));
      if (!spots) throw new Error(`nothing to read at ${String(heightMm)}`);
      for (const off of MISREAD) {
        const result = measureLamp(onMarks(spots.readings, off));
        if (result.ok) errors.push(Math.abs(result.measure.heightMm / heightMm - 1));
      }
    }
    expect(errors.length).toBeGreaterThan(15);
    expect(quantile(errors, 0.95)).toBeLessThan(0.1);
  });

  it('needs the light 3 cm up, and the gauge no farther off than that allows', () => {
    expect(seen(lit(30, { distance: 35 }))).not.toBeNull();
    expect(seen(lit(30, { distance: 100 }))).toBeNull();
    expect(seen(lit(26, { distance: 35 }))).toBeNull();
  });

  it('does not care where it is aimed', () => {
    for (const heightMm of [40, 110, 180]) {
      const at = (degrees: number): number => {
        const aside = 60 * Math.tan((degrees * Math.PI) / 180);
        const spots = seen(lit(heightMm, { distance: 60, aside }));
        if (!spots) throw new Error('nothing to read');
        return measured(spots.readings).heightMm;
      };
      for (const degrees of [-2, 2]) expect(Math.abs(at(degrees) / at(0) - 1)).toBeLessThan(0.02);
    }
  });

  it('tells how far to which side of its middle the lamp is', () => {
    for (const heightMm of [40, 63, 180])
      for (const aside of [-2.5, 0, 2.5]) {
        const spots = seen(lit(heightMm, { aside }));
        if (!spots) throw new Error('nothing to read');
        expect(Math.abs(measured(spots.readings).lampAsideMm - aside)).toBeLessThan(0.5);
      }
    // Too far to be sure of the line: it says to which side, and gives no height.
    const far = seen(lit(63, { aside: 3 * MOST_ASIDE_MM, distance: 40 }));
    if (!far) throw new Error('nothing to read');
    const result = measureLamp(far.readings);
    if (result.ok) throw new Error('taken');
    expect(result.problem).toBe('aside');
    expect(result.lampAsideMm).toBeGreaterThan(MOST_ASIDE_MM);
  });

  it('says a glow is too small to measure instead of guessing, and does without one', () => {
    const spots = seen(lit(40, { distance: 30, glowWidth: 2, glowHeight: 2 }));
    if (!spots) throw new Error('nothing to read');
    const small = measured(onMarks(spots.readings));
    expect(small.glowMm).toBeNull();
    expect(small.leastGlowMm).toBeGreaterThan(2);
    const without = measured({ ...onMarks(spots.readings), glow: null });
    expect(without).toMatchObject({ glowMm: null, leastGlowMm: null, heightMm: small.heightMm });
  });

  it('refuses readings that contradict each other, and names what is wrong', () => {
    const spots = seen(lit(62, { distance: 42 }));
    if (!spots) throw new Error('nothing to read');
    const good = onMarks(spots.readings);
    const glow = good.glow ?? { from: 0, to: 0 };
    expect(measureLamp(good).ok).toBe(true);
    const problem = (r: Partial<GaugeReadings>): GaugeProblem | 'none' => {
      const result = measureLamp({ ...good, ...r });
      return result.ok ? 'none' : result.problem;
    };
    expect(problem({ left: good.left + 100 })).toBe('two-scales');
    expect(problem({ left: 47, right: 47 })).toBe('too-close');
    expect(problem({ middle: good.middle + 6 })).toBe('not-one-line');
    expect(problem({ glow: { from: glow.to, to: glow.from } })).toBe('narrow');
    expect(problem({ glow: { from: 0, to: 60 } })).toBe('wide');
    expect(problem({ glow: { from: 0, to: 10 } })).toBe('glow-place');
  });

  it('hardly ever takes spots of two lines for one, or refuses good ones', () => {
    let [mixes, wrong, named] = [0, 0, 0];
    let [good, refused] = [0, 0];
    let pick = 0;
    /** A mark off either way or not at all, in every combination in turn. */
    const next = (): number[] => {
      pick = (pick + 7) % 27;
      return [(pick % 3) - 1, (Math.floor(pick / 3) % 3) - 1, Math.floor(pick / 9) - 1, 0, 0];
    };
    for (const heightMm of [31, 38, 49, 64, 84, 110, 144, 188])
      for (const distance of [30, 60, 100, 150])
        for (const aside of [-MOST_ASIDE_MM, 0, MOST_ASIDE_MM])
          for (const [glowWidth, glowHeight] of [
            [5, 3],
            [12, 5],
          ] as const) {
            const setup = lit(heightMm, { distance, aside, glowWidth, glowHeight });
            const spots = look(setup, 0.15);
            if (!spots) continue;
            for (let k = 0; k < 14; k++) {
              good++;
              if (!measureLamp(onMarks({ ...spots.readings, glow: null }, next())).ok) refused++;
            }
            for (const mix of mixedUp(setup, spots))
              for (let k = 0; k < 9; k++) {
                mixes++;
                const r = measureLamp(onMarks(mix, next()));
                if (r.ok && Math.abs(r.measure.heightMm / heightMm - 1) > 0.1) wrong++;
                if (!r.ok && r.stray) named++;
              }
          }
    expect(mixes).toBeGreaterThan(5000);
    expect(wrong / mixes).toBeLessThan(0.005);
    expect(named / mixes).toBeGreaterThan(0.6);
    expect(good).toBeGreaterThan(1500);
    expect(refused / good).toBeLessThan(0.02);
  });

  it('names the spot that came from the next line', () => {
    const setup = lit(62, { distance: 42 });
    const spots = look(setup);
    if (!spots) throw new Error('nothing to read');
    const at = LOW.lines.indexOf(spots.line);
    const near = LOW.lines[at - 1];
    if (!near) throw new Error('no line');
    const middle = seenSpot(setup, near, 'middle', 0.15);
    const r = measureLamp(
      onMarks({ ...spots.readings, middle: 40 + (middle.from + middle.to) / 2, glow: null }),
    );
    expect(r).toMatchObject({
      ok: false,
      problem: 'not-one-line',
      stray: { spot: 'middle', from: 'nearer' },
    });
  });
});

describe('one gauge', () => {
  it('has a line for the light of every picture size up to the largest', () => {
    for (const board of [250, 400, 1000, 3000, 10_000]) {
      const heightMm = suggestLampHeight(board, BED.height);
      const choice = chooseGauge(sceneAt(heightMm), BED);
      expect(choice.ok, String(board)).toBe(true);
      if (choice.ok) expect(choice.plan.distanceMm).toBeLessThan(70);
    }
  });

  it('leaves no height out between its lowest and its highest, and says why past them', () => {
    const why = (heightMm: number, distance = 0): string => {
      const c = chooseGauge(sceneAt(heightMm), BED, distance);
      return c.ok ? c.plan.way.name : c.why;
    };
    for (let h = GAUGE_FROM_MM; h <= GAUGE_REACH_MM; h++)
      expect(['low', 'tall'], String(h)).toContain(why(h));
    expect(why(60)).toBe('low');
    expect(why(180)).toBe('tall');
    expect(why(20)).toBe('too-low');
    expect(why(300)).toBe('too-high');
    expect(why(40, 200)).toBe('too-far');
  });

  it('prints on a bed of 180 mm, and is refused only for one smaller than itself', () => {
    expect(gaugeTooBig(BED)).toBeNull();
    expect(gaugeTooBig({ ...BED, width: 90 })).toBeNull();
    expect(gaugeTooBig({ ...BED, width: 168, depth: 168 })).toBe('bed');
    expect(gaugeTooBig({ ...BED, depth: 80 })).toBe('bed');
    expect(gaugeTooBig({ ...BED, height: 40 })).toBe('print-height');
  });

  it('gives its two scales no number in common', () => {
    expect(TALL.plus).toBeGreaterThan(84);
    // Each line a third higher than the one before, its windows the other way round.
    for (const { lines } of [LOW, TALL])
      lines.slice(1).forEach((l, i) => {
        expect(l.highMm / (lines[i]?.highMm ?? 0)).toBeLessThan(1.38);
        expect(l.leftMm > l.rightMm).not.toBe((lines[i]?.leftMm ?? 0) > (lines[i]?.rightMm ?? 0));
      });
  });
});
