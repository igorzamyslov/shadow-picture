import { describe, expect, it } from 'vitest';
import {
  type CentreRing,
  TAB,
  centreRing,
  measuringParts,
  ringEdge,
  ringPartSize,
} from '../core/centreRing';
import {
  BASE_MM,
  GAUGE_WAYS,
  GAUGE_WIDTH_MM,
  MIDDLE_SCALE,
  OUTER_SCALE,
  WALL_HEIGHT_MM,
  WALL_MM,
  gaugeTooBig,
} from '../core/gauge';
import { meshBounds, meshOpenEdges, meshVolume } from '../core/mesh';
import { defaultScene } from '../core/scene';
import { type Scene } from '../core/types';
import { LINE_MM, NUMBER_HEIGHT_MM, gaugeMesh, scaleMarks, scaleNumbers } from './gaugePart';
import { READING_NAMES } from '../ui/measureRules';
import { gaugeKit } from './index';
import { markingCircle, measuredWithRing } from './placement';
import { DIGIT_STROKE_MM, numberWidth } from './raised';
import { numberedAngles, ringPartMesh } from './ringPart';

/** The smallest printer the app offers, and the room on its bed that is used. */
const BED = { width: 180, depth: 180, height: 180 };
const ROOM_MM = 170;
const lit = (heightMm: number): Scene => {
  const scene = defaultScene(1);
  return { ...scene, lamp: { ...scene.lamp, heightMm } };
};

describe('the lamp gauge as a part', () => {
  it('is one closed part that lies square on a bed of 180 mm', () => {
    const mesh = gaugeMesh();
    expect(meshOpenEdges(mesh)).toBe(0);
    expect(meshVolume(mesh)).toBeGreaterThan(0);
    const { min, max } = meshBounds(mesh);
    expect(min.z).toBe(0);
    expect(max.x - min.x).toBeCloseTo(GAUGE_WIDTH_MM, 6);
    expect(max.x - min.x).toBeLessThanOrEqual(ROOM_MM);
    expect(max.y - min.y).toBeLessThanOrEqual(90);
    expect(max.z).toBeCloseTo(WALL_HEIGHT_MM, 6);
    expect(gaugeTooBig({ ...BED, width: ROOM_MM, depth: ROOM_MM })).toBeNull();
  });

  it('has a line for every even millimetre and numbers a nozzle can print, clear of each other', () => {
    for (const v of [LINE_MM, DIGIT_STROKE_MM, BASE_MM, WALL_MM])
      expect(v).toBeGreaterThanOrEqual(0.8);
    for (const way of GAUGE_WAYS) {
      const marks = scaleMarks(way);
      const values = (part: typeof marks): number[] =>
        [...new Set(part.map((m) => m.value - way.plus))].sort((a, b) => a - b);
      const evens = (from: number, to: number): number[] =>
        Array.from({ length: (to - from) / 2 + 1 }, (_, i) => from + 2 * i);
      const { min, max } = OUTER_SCALE;
      expect(values(marks.filter((m) => m.x > 42))).toEqual(evens(min, max));
      expect(values(marks.filter((m) => m.x < -42))).toEqual(evens(min, max));
      expect(values(marks.filter((m) => Math.abs(m.x) < 42))).toEqual(
        // The ribs beside it stand where its first and its last line would.
        evens(MIDDLE_SCALE.min + 2, MIDDLE_SCALE.max - 2),
      );
      const numbers = scaleNumbers(way);
      expect(numbers.length).toBeGreaterThanOrEqual(7);
      const half = (v: number): number => numberWidth(String(v), NUMBER_HEIGHT_MM) / 2;
      numbers.forEach((a, i) => {
        expect(Math.abs(a.x) + half(a.value)).toBeLessThanOrEqual(GAUGE_WIDTH_MM / 2);
        for (const b of numbers.slice(i + 1))
          expect(
            Math.abs(a.x - b.x) > half(a.value) + half(b.value) ||
              Math.abs(a.at - b.at) > NUMBER_HEIGHT_MM,
            `${String(a.value)} and ${String(b.value)}`,
          ).toBe(true);
      });
    }
  });

  it('comes on its own with a page that names what the app asks for', () => {
    for (const mounting of ['board', 'surface'] as const) {
      const files = gaugeKit(mounting);
      expect(files.map((f) => f.name)).toEqual(['lamp-gauge.stl', 'lamp-gauge.html']);
      const page = files[1]?.content;
      for (const name of [...Object.values(READING_NAMES), 'Use these', 'Measure your lamp'])
        expect(page).toContain(name);
      expect(page).not.toMatch(/middle of the (?:lamp|fitting)|\bruler\b|size \d/);
    }
  });
});

const ringFor = (fitting: number): CentreRing => {
  const { ring } = measuringParts(lit(63), 'surface', fitting, BED);
  if (!ring) throw new Error(`no ring for ${String(fitting)}`);
  return ring;
};

describe('the centre ring', () => {
  it('goes round every fitting the app allows, in closed parts that lie square on a bed of 180 mm', () => {
    let parts = 0;
    for (let fitting = 30; fitting <= 400; fitting += 5) {
      const ring = ringFor(fitting);
      expect(ring.innerMm).toBeGreaterThanOrEqual(fitting / 2 + 4);
      // More parts only where the bed asks for them.
      expect(ring.joints.length).toBeGreaterThanOrEqual(parts);
      parts = ring.joints.length;
      ring.joints.forEach((_, i) => {
        const mesh = ringPartMesh(ring, i);
        expect(meshOpenEdges(mesh), `${String(fitting)}, part ${String(i)}`).toBe(0);
        expect(meshVolume(mesh)).toBeGreaterThan(0);
        const { min, max } = meshBounds(mesh);
        const [width, depth] = [max.x - min.x, max.y - min.y];
        expect(Math.max(width, depth)).toBeLessThanOrEqual(ROOM_MM);
        // The size it is chosen by is the size it has, less the gap in the joints.
        const planned = ringPartSize(ring, i);
        expect(Math.abs(planned.width - width)).toBeLessThan(0.7);
        expect(Math.abs(planned.depth - depth)).toBeLessThan(0.7);
      });
    }
    expect(ringFor(100).joints).toHaveLength(2);
    expect(ringFor(160).joints).toHaveLength(4);
    expect(parts).toBe(8);
    expect(numberedAngles(ringFor(100)).length).toBeGreaterThanOrEqual(6);
    expect(measuringParts(lit(63), 'board', 100, BED).ring).toBeNull();
    // Only a bed smaller than that refuses it.
    expect(centreRing(400, 0, { width: 110, depth: 110 })).toBeNull();
  });

  it('has a tab in the middle of each side, which goes into the gauge', () => {
    const ring = ringFor(100);
    const all = ring.joints.map((_, i) => meshBounds(ringPartMesh(ring, i)));
    expect(Math.max(...all.map((b) => b.max.x))).toBeCloseTo(ring.halfMm + TAB.lengthMm, 6);
    expect(Math.min(...all.map((b) => b.min.y))).toBeCloseTo(-ring.halfMm - TAB.lengthMm, 6);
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
