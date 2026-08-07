import { describe, it, expect } from 'vitest';
import {
  bulbSamples,
  crossSectionAt,
  footprintMask,
  renderSampledShadow,
  renderSoftShadow,
  shadowMetrics,
  shadowToRgba,
  sliceShadow,
  tellTaleScore,
} from './shadow';
import { area, centroid } from './polygon';
import {
  type GridSpec,
  type Mask,
  countTrue,
  createMask,
  gridForWall,
  maskToField,
  worldToPixel,
} from './raster';
import { magnificationAt, penumbraWidth } from './scene';
import { type Piece, type Ring, type SceneConfig } from './types';

const scene: SceneConfig = {
  wall: { width: 400, height: 400 },
  bulb: { center: { x: 0, y: 0, z: 90 }, radius: 12.5 },
  frameDepth: 71,
  minPieceHeight: 3,
  bulbClearance: 6,
};
const spec: GridSpec = gridForWall(scene.wall, 200);

function squareRing(cx: number, cy: number, half: number): Ring {
  return [
    { x: cx - half, y: cy - half },
    { x: cx + half, y: cy - half },
    { x: cx + half, y: cy + half },
    { x: cx - half, y: cy + half },
  ];
}

function piece(id: number, cx: number, cy: number, half: number, top: number, extra?: Partial<Piece>): Piece {
  return {
    id,
    base: squareRing(cx, cy, half),
    top,
    taper: 1,
    lean: { x: 0, y: 0 },
    topMagnification: magnificationAt(scene.bulb.center.z, top),
    decorative: false,
    ...extra,
  };
}

function sample(field: { width: number; data: Float32Array }, x: number, y: number): number {
  return field.data[Math.round(y) * field.width + Math.round(x)] ?? 0;
}

describe('crossSectionAt', () => {
  it('is the base at the board and unchanged for a straight prism', () => {
    const p = piece(0, 20, 0, 10, 40);
    expect(crossSectionAt(p, 0)).toEqual(p.base);
    expect(area(crossSectionAt(p, 40))).toBeCloseTo(area(p.base), 6);
  });

  it('shrinks about the base centroid as it tapers', () => {
    const p = piece(0, 20, 0, 10, 40, { taper: 0.5 });
    const top = crossSectionAt(p, 40);
    expect(area(top)).toBeCloseTo(area(p.base) * 0.25, 6);
    // Taper is about the piece's own centroid, so it does not drift.
    expect(centroid(top).x).toBeCloseTo(20, 6);
  });

  it('shifts by the lean, interpolated with height', () => {
    const p = piece(0, 0, 0, 10, 40, { lean: { x: 8, y: 0 } });
    expect(centroid(crossSectionAt(p, 40)).x).toBeCloseTo(8, 6);
    expect(centroid(crossSectionAt(p, 20)).x).toBeCloseTo(4, 6);
  });
});

describe('sliceShadow', () => {
  it('is the cross-section itself at the board', () => {
    const p = piece(0, 30, 0, 10, 40);
    const slice = sliceShadow(scene, p, 0);
    expect(slice?.magnification).toBeCloseTo(1, 9);
    expect(centroid(slice?.ring ?? []).x).toBeCloseTo(30, 6);
  });

  it('scales about the bulb axis higher up', () => {
    const p = piece(0, 30, 0, 10, 45);
    const slice = sliceShadow(scene, p, 45);
    const m = magnificationAt(90, 45);
    expect(m).toBeCloseTo(2, 9);
    expect(centroid(slice?.ring ?? []).x).toBeCloseTo(60, 6);
    expect(area(slice?.ring ?? [])).toBeCloseTo(area(p.base) * 4, 4);
  });
});

describe('renderSoftShadow', () => {
  it('is empty with no pieces', () => {
    expect(renderSoftShadow(spec, scene, []).data.every((v) => v === 0)).toBe(true);
  });

  it('a flat piece casts its own footprint and nothing more', () => {
    const flat = piece(0, 0, 0, 40, 0.5);
    const field = renderSoftShadow(spec, scene, [flat]);
    const inside = worldToPixel(spec, { x: 0, y: 0 });
    const outside = worldToPixel(spec, { x: 60, y: 0 });
    expect(sample(field, inside.x, inside.y)).toBeGreaterThan(0.95);
    expect(sample(field, outside.x, outside.y)).toBeLessThan(0.05);
  });

  it('sweeps outward: a tall piece shadows well beyond its own footprint', () => {
    const tall = piece(0, 60, 0, 12, 45); // m = 2 at the top
    const field = renderSoftShadow(spec, scene, [tall]);
    // Its own footprint spans x 48..72; the sweep should reach about 144.
    for (const x of [55, 90, 120]) {
      const p = worldToPixel(spec, { x, y: 0 });
      expect(sample(field, p.x, p.y)).toBeGreaterThan(0.5);
    }
    const beyond = worldToPixel(spec, { x: 175, y: 0 });
    expect(sample(field, beyond.x, beyond.y)).toBeLessThan(0.2);
  });

  it('shadows further the taller the piece', () => {
    const reach = (top: number): number => {
      const field = renderSoftShadow(spec, scene, [piece(0, 60, 0, 12, top)]);
      let furthest = 0;
      for (let x = 48; x < 199; x += 1) {
        const p = worldToPixel(spec, { x, y: 0 });
        if (sample(field, p.x, p.y) > 0.5) furthest = x;
      }
      return furthest;
    };
    expect(reach(45)).toBeGreaterThan(reach(20));
    expect(reach(20)).toBeGreaterThan(reach(2));
  });

  it('leaves no radial seam within a single piece', () => {
    // The whole point of a solid: the sweep is continuous, so every radius
    // between the footprint and the reach is covered.
    const field = renderSoftShadow(spec, scene, [piece(0, 60, 0, 12, 45)]);
    for (let x = 50; x <= 130; x += 2) {
      const p = worldToPixel(spec, { x, y: 0 });
      expect(sample(field, p.x, p.y)).toBeGreaterThan(0.4);
    }
  });
});

describe('renderSoftShadow vs renderSampledShadow', () => {
  const pieces = [
    piece(0, -50, -30, 14, 30),
    piece(1, 45, -25, 12, 45),
    piece(2, -10, 55, 16, 20),
    piece(3, 70, 40, 10, 38, { taper: 0.8 }),
  ];

  it('agrees with ground truth on average', () => {
    const fast = renderSoftShadow(spec, scene, pieces);
    const truth = renderSampledShadow(spec, scene, pieces, 96);
    let sum = 0;
    for (let i = 0; i < fast.data.length; i++) {
      sum += Math.abs((fast.data[i] ?? 0) - (truth.data[i] ?? 0));
    }
    expect(sum / fast.data.length).toBeLessThan(0.03);
  });

  it('agrees on the metrics that drive the solver', () => {
    const target = createMask(spec.width, spec.height);
    const hard = renderSampledShadow(spec, scene, pieces, 1);
    for (let i = 0; i < target.data.length; i++) {
      target.data[i] = (hard.data[i] ?? 0) > 0.5 ? 1 : 0;
    }
    const fast = shadowMetrics(renderSoftShadow(spec, scene, pieces), target);
    const truth = shadowMetrics(renderSampledShadow(spec, scene, pieces, 96), target);
    expect(fast.softIou).toBeCloseTo(truth.softIou, 1);
    expect(fast.contrast).toBeCloseTo(truth.contrast, 1);
  });
});

describe('penumbra', () => {
  const fineSpec: GridSpec = gridForWall(scene.wall, 1000);

  /** 10 %→90 % ramp across the outer edge of a piece's sweep. */
  function rampMm(top: number): number {
    const field = renderSoftShadow(fineSpec, scene, [piece(0, 40, 0, 12, top)]);
    let inner = Number.NaN;
    let outer = Number.NaN;
    for (let x = 40; x <= 195; x += 0.1) {
      const p = worldToPixel(fineSpec, { x, y: 0 });
      const v = sample(field, p.x, p.y);
      if (v > 0.9) inner = x;
      if (Number.isNaN(outer) && v < 0.1 && !Number.isNaN(inner)) outer = x;
    }
    return outer - inner;
  }

  it('softens the outer edge in proportion to the top magnification', () => {
    const low = rampMm(20);
    const high = rampMm(50);
    expect(high).toBeGreaterThan(low);
    // The outer edge is cast by the top slice, so its blur is that slice's.
    const expected = penumbraWidth(scene.bulb.radius, magnificationAt(90, 50)) / 2;
    expect(high).toBeGreaterThan(expected * 0.7);
    expect(high).toBeLessThan(expected * 2.2);
  });
});

describe('bulbSamples', () => {
  it('collapses to the centre for a single sample', () => {
    expect(bulbSamples(scene, 1)).toEqual([{ x: 0, y: 0 }]);
  });

  it('stays inside the bulb and averages to its centre', () => {
    const pts = bulbSamples(scene, 200);
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(scene.bulb.radius + 1e-9);
      sx += p.x;
      sy += p.y;
    }
    expect(sx / pts.length).toBeCloseTo(0, 1);
    expect(sy / pts.length).toBeCloseTo(0, 1);
  });
});

describe('footprintMask', () => {
  it('covers only where pieces meet the board', () => {
    const mask = footprintMask(spec, [piece(0, 0, 0, 20, 40)]);
    expect(countTrue(mask)).toBeGreaterThan(0);
    // 40 x 40 mm at 2 mm/px is about 400 px.
    expect(countTrue(mask)).toBeGreaterThan(350);
    expect(countTrue(mask)).toBeLessThan(450);
  });
});

describe('tellTaleScore', () => {
  it('is 1 when the object *is* the picture', () => {
    // A flat piece: its shadow is exactly its own footprint.
    const flat = piece(0, 0, 0, 40, 0.4);
    const shadow = renderSoftShadow(spec, scene, [flat]);
    expect(tellTaleScore(spec, [flat], shadow)).toBeGreaterThan(0.9);
  });

  it('falls as pieces rise and throw their shadow outward', () => {
    const low = piece(0, 60, 0, 12, 4);
    const high = piece(0, 60, 0, 12, 45);
    expect(tellTaleScore(spec, [high], renderSoftShadow(spec, scene, [high]))).toBeLessThan(
      tellTaleScore(spec, [low], renderSoftShadow(spec, scene, [low])),
    );
  });

  it('is zero with nothing to show', () => {
    expect(tellTaleScore(spec, [], renderSoftShadow(spec, scene, []))).toBe(0);
  });
});

describe('shadowMetrics', () => {
  const target: Mask = (() => {
    const m = createMask(20, 20);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) m.data[y * 20 + x] = 1;
    return m;
  })();

  it('scores a perfect match', () => {
    const metrics = shadowMetrics(maskToField(target), target);
    expect(metrics.softIou).toBe(1);
    expect(metrics.coverage).toBe(1);
    expect(metrics.precision).toBe(1);
    expect(metrics.contrast).toBe(1);
  });

  it('scores an empty shadow', () => {
    const metrics = shadowMetrics(maskToField(createMask(20, 20)), target);
    expect(metrics.softIou).toBe(0);
    expect(metrics.coverage).toBe(0);
    expect(metrics.contrast).toBe(0);
  });

  it('catches a washed-out result that IoU alone would forgive', () => {
    const grey = maskToField(target);
    grey.data.fill(0.5);
    const metrics = shadowMetrics(grey, target);
    expect(metrics.contrast).toBeCloseTo(0, 6);
    expect(metrics.softIou).toBeCloseTo(0.2, 6);
  });

  it('rejects mismatched layouts', () => {
    expect(() => shadowMetrics(maskToField(createMask(4, 4)), target)).toThrow(/pixel layout/);
  });
});

describe('shadowToRgba', () => {
  it('maps lit to the wall tint and shadowed to near-black', () => {
    const field = maskToField(createMask(2, 1));
    field.data[0] = 0;
    field.data[1] = 1;
    const rgba = shadowToRgba(field, [200, 200, 200]);
    expect(rgba[0]).toBe(200);
    expect(rgba[4]).toBeLessThan(30);
    expect(rgba[3]).toBe(255);
  });
});
