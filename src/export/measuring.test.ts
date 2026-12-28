import { describe, expect, it } from 'vitest';
import { type CentreRing, centreRing, measuringParts, ringEdge } from '../core/centreRing';
import { GAUGE_BASE_MM, GAUGE_SIZES, MIDDLE_SCALE, OUTER_SCALE } from '../core/gauge';
import { meshBounds, meshOpenEdges, meshVolume } from '../core/mesh';
import { defaultScene } from '../core/scene';
import { suggestLampHeight } from '../core/sizes';
import { type Scene } from '../core/types';
import { LINE_MM, NUMBER_HEIGHT_MM, TAB, gaugeMesh, scaleMarks } from './gaugePart';
import { gaugeKit } from './index';
import { markingCircle, measuredWithRing } from './placement';
import { DIGIT_STROKE_MM, numberWidth } from './raised';
import { numberedAngles, ringHalfMesh } from './ringPart';

const BED = { width: 220, depth: 220, height: 250 };
const lit = (heightMm: number): Scene => {
  const scene = defaultScene(1);
  return { ...scene, lamp: { ...scene.lamp, heightMm } };
};

describe('the lamp gauge as a part', () => {
  it('is closed and fits the bed for every picture from 150 mm to 10 m', () => {
    for (const board of [150, 200, 400, 1000, 3000, 10_000]) {
      for (const [mounting, fitting] of [
        ['board', 30],
        ['surface', 100],
      ] as const) {
        const { gauge } = measuringParts(
          lit(suggestLampHeight(board, BED.height)),
          mounting,
          fitting,
          BED,
        );
        // The lowest lights are too close to a surface to read from outside a wide fitting.
        if (!gauge.ok) {
          expect([board, mounting, gauge.why]).toEqual([board, 'surface', 'bed']);
          expect(board).toBeLessThanOrEqual(200);
          continue;
        }
        const mesh = gaugeMesh(gauge.plan);
        expect(meshOpenEdges(mesh)).toBe(0);
        expect(meshVolume(mesh)).toBeGreaterThan(0);
        const { min, max } = meshBounds(mesh);
        expect(min.z).toBe(0);
        expect(max.x - min.x).toBeLessThanOrEqual(BED.width - 10);
        expect(max.y - min.y).toBeLessThanOrEqual(BED.depth - 10 + TAB.lengthMm);
        expect(max.z).toBeLessThanOrEqual(BED.height);
      }
    }
  });

  it('has a line for every even millimetre and numbers a nozzle can print, clear of each other', () => {
    const size = GAUGE_SIZES[1];
    if (!size) throw new Error('sizes');
    const marks = scaleMarks({ size, depthMm: 58, scaleFromMm: 13 });
    const right = marks.filter((m) => m.x > 30).map((m) => m.value);
    expect(right[0]).toBe(OUTER_SCALE.min + 1);
    expect(right.at(-1)).toBe(OUTER_SCALE.max - 1);
    const middle = marks.filter((m) => Math.abs(m.x) <= 20).map((m) => m.value);
    expect(middle).toHaveLength((MIDDLE_SCALE.max - MIDDLE_SCALE.min) / 2 + 1);
    expect(LINE_MM).toBeGreaterThanOrEqual(0.8);
    expect(DIGIT_STROKE_MM).toBeGreaterThanOrEqual(0.8);
    expect(GAUGE_BASE_MM).toBeGreaterThanOrEqual(0.8);
    const numbered = marks.filter((m) => m.numbered).sort((a, b) => a.x - b.x);
    expect(numbered.map((m) => m.value)).toEqual([
      80, 70, 60, 50, 40, 0, 10, 20, 30, 40, 40, 50, 60, 70, 80,
    ]);
    numbered.slice(1).forEach((m, i) => {
      const before = numbered[i];
      if (!before) return;
      const room =
        (numberWidth(String(m.value), NUMBER_HEIGHT_MM) +
          numberWidth(String(before.value), NUMBER_HEIGHT_MM)) /
        2;
      expect(m.x - before.x).toBeGreaterThan(room);
    });
  });

  it('comes on its own with a page that names what the app asks for', () => {
    const files = gaugeKit(lit(40), 'surface', 100, BED);
    expect(files.map((f) => f.name)).toEqual(['lamp-gauge.stl', 'lamp-gauge.html']);
    const page = files[1]?.content;
    expect(page).toContain('Left spot');
    expect(page).toContain('Middle spot to');
    expect(page).toContain('Use these');
    expect(page).not.toMatch(/middle of the (?:lamp|fitting)|ruler/);
    expect(gaugeKit(lit(400), 'board', 30, BED)).toEqual([]);
  });
});

const ringFor = (fitting: number): CentreRing => {
  const { ring } = measuringParts(lit(63), 'surface', fitting, BED);
  if (!ring) throw new Error(`no ring for ${String(fitting)}`);
  return ring;
};

describe('the centre ring', () => {
  it('goes round fittings up to 180 mm in two closed halves, and is not made beyond the bed', () => {
    for (const fitting of [30, 80, 100, 180]) {
      const ring = ringFor(fitting);
      expect(ring.innerMm).toBeGreaterThanOrEqual(fitting / 2 + 4);
      expect(2 * ring.halfMm).toBeLessThanOrEqual(BED.width - 10);
      for (const half of [1, 2] as const) {
        const mesh = ringHalfMesh(ring, half);
        expect(meshOpenEdges(mesh)).toBe(0);
        expect(meshVolume(mesh)).toBeGreaterThan(0);
      }
    }
    expect(numberedAngles(ringFor(100)).length).toBeGreaterThanOrEqual(6);
    expect(centreRing(lit(63), 240, null, BED)).toBeNull();
    expect(measuringParts(lit(63), 'board', 100, BED).ring).toBeNull();
  });

  it('keeps its size when the light turns out a little higher or lower', () => {
    const at = (lz: number): number | undefined =>
      measuringParts(lit(lz), 'surface', 100, BED).ring?.halfMm;
    expect(at(57)).toBe(at(63));
    expect(at(69)).toBe(at(63));
  });

  it('measures out from its rim, and in from the circle for what it covers', () => {
    const ring = ringFor(100);
    const circle = markingCircle(1000, 500, ring.halfMm * Math.SQRT2 + 30);
    expect(circle.radiusMm).toBeGreaterThan(ring.halfMm * Math.SQRT2);
    for (const angleDeg of [0, 45, 100, 275])
      for (const distanceMm of [ring.halfMm - 5, ringEdge(ring, angleDeg) + 3, 400]) {
        const m = measuredWithRing({ angleDeg, distanceMm }, ring, circle.radiusMm);
        expect(m.mm).toBeGreaterThan(0);
        expect(m.from === 'ring' ? ring.rimMm + m.mm : circle.radiusMm - m.mm).toBeCloseTo(
          distanceMm,
          9,
        );
      }
    // A small picture on a big fitting: the circle still passes outside the ring.
    expect(markingCircle(90, 90, 120).radiusMm).toBeGreaterThanOrEqual(120);
  });
});
