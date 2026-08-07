import { describe, it, expect } from 'vitest';
import {
  bulbSamples,
  renderSampledShadow,
  renderSoftShadow,
  shadowMetrics,
  shadowToRgba,
  tileShadowRings,
} from './shadow';
import { area, centroid } from './polygon';
import {
  type GridSpec,
  type Mask,
  createMask,
  gridForWall,
  maskToField,
  worldToPixel,
} from './raster';
import { magnificationAt, penumbraWidth } from './scene';
import { type Ring, type SceneConfig, type Tile } from './types';

const scene: SceneConfig = {
  wall: { width: 400, height: 400 },
  bulb: { center: { x: 0, y: 0, z: 60 }, radius: 12.5 },
  frameDepth: 60,
  minStandoff: 8,
  bulbClearance: 6,
};
const spec: GridSpec = gridForWall(scene.wall, 200);

function squareRing(cx: number, cy: number, halfSize: number): Ring {
  return [
    { x: cx - halfSize, y: cy - halfSize },
    { x: cx + halfSize, y: cy - halfSize },
    { x: cx + halfSize, y: cy + halfSize },
    { x: cx - halfSize, y: cy + halfSize },
  ];
}

function tileAt(id: number, cx: number, cy: number, halfSize: number, z: number): Tile {
  return {
    id,
    outline: squareRing(cx, cy, halfSize),
    z,
    thickness: 3,
    magnification: magnificationAt(scene.bulb.center.z, z),
    decorative: false,
  };
}

function sample(field: { width: number; data: Float32Array }, x: number, y: number): number {
  return field.data[Math.round(y) * field.width + Math.round(x)] ?? 0;
}

describe('tileShadowRings', () => {
  it('scales the outline about the bulb axis by the magnification', () => {
    const tile = tileAt(0, 40, 0, 10, 30); // m = 2
    const rings = tileShadowRings(scene, tile);
    expect(rings.length).toBe(2);
    const front = rings[0];
    if (!front) return;
    // Front face sits at z = 31.5, so m = 60/28.5 ≈ 2.105.
    const m = 60 / 28.5;
    expect(centroid(front).x).toBeCloseTo(40 * m, 4);
    expect(area(front)).toBeCloseTo(area(tile.outline) * m * m, 2);
  });

  it('scales about a source sample when one is given', () => {
    const tile = tileAt(0, 0, 0, 10, 30);
    const rings = tileShadowRings(scene, tile, { x: 12.5, y: 0 });
    const front = rings[0];
    if (!front) return;
    const m = 60 / 28.5;
    // shadow(p) = s + m(p - s), so the centre lands left of the axis.
    expect(centroid(front).x).toBeCloseTo(12.5 + m * (0 - 12.5), 4);
  });
});

describe('renderSoftShadow', () => {
  it('is empty with no tiles', () => {
    const field = renderSoftShadow(spec, scene, []);
    expect(field.data.every((v) => v === 0)).toBe(true);
  });

  it('darkens the centre of a large tile fully', () => {
    const field = renderSoftShadow(spec, scene, [tileAt(0, 0, 0, 40, 30)]);
    const c = worldToPixel(spec, { x: 0, y: 0 });
    expect(sample(field, c.x, c.y)).toBeGreaterThan(0.98);
  });

  // Ramp widths are a few mm, so they need a grid fine enough to resolve them.
  const fineSpec: GridSpec = gridForWall(scene.wall, 1000); // 0.4 mm/px

  /**
   * Width of the 10 %→90 % illumination ramp across a tile's shadow edge,
   * scanned outward along +x.
   */
  function measureRampMm(z: number, halfSizeMm: number): number {
    const field = renderSoftShadow(fineSpec, scene, [tileAt(0, 0, 0, halfSizeMm, z)]);
    let inner = Number.NaN;
    let outer = Number.NaN;
    for (let xMm = 0; xMm <= 195; xMm += 0.1) {
      const p = worldToPixel(fineSpec, { x: xMm, y: 0 });
      const v = sample(field, p.x, p.y);
      if (v > 0.9) inner = xMm;
      if (Number.isNaN(outer) && v < 0.1 && !Number.isNaN(inner)) outer = xMm;
    }
    return outer - inner;
  }

  /**
   * Where a uniform disc's 10 % and 90 % area-fraction crossings sit, as a
   * multiple of its radius. Derived here rather than hard-coded so the test
   * asserts the disc kernel specifically — a Gaussian of the same width would
   * fail it.
   */
  function discRampFactor(): number {
    const areaFraction = (t: number): number =>
      (t * Math.sqrt(1 - t * t) + Math.asin(t)) / Math.PI + 0.5;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (areaFraction(mid) < 0.9) lo = mid;
      else hi = mid;
    }
    return 2 * ((lo + hi) / 2); // ≈ 1.376
  }

  it('blurs the edge by the disc kernel 10–90 ramp, 1.38·R·(m − 1)', () => {
    const z = 30;
    const m = magnificationAt(scene.bulb.center.z, z);
    const r = penumbraWidth(scene.bulb.radius, m) / 2; // 12.5 mm
    expect(measureRampMm(z, 40) / r).toBeCloseTo(discRampFactor(), 1);
  });

  it('scales the ramp linearly with (m − 1)', () => {
    const low = magnificationAt(scene.bulb.center.z, 15);
    const high = magnificationAt(scene.bulb.center.z, 36);
    const ratio = measureRampMm(36, 30) / measureRampMm(15, 30);
    expect(ratio).toBeCloseTo((high - 1) / (low - 1), 0);
  });

  it('produces a sharper edge for a lower tile', () => {
    expect(measureRampMm(10, 30)).toBeLessThan(measureRampMm(40, 30));
  });

  it('leaves no seam between two abutting tiles at the same height', () => {
    const left = tileAt(0, -20, 0, 20, 30);
    const right = tileAt(1, 20, 0, 20, 30);
    const field = renderSoftShadow(spec, scene, [left, right]);
    // The seam projects to x = 0; it must stay fully dark.
    const p = worldToPixel(spec, { x: 0, y: 0 });
    expect(sample(field, p.x, p.y)).toBeGreaterThan(0.98);
  });
});

describe('renderSoftShadow vs renderSampledShadow', () => {
  const tiles = [
    tileAt(0, -30, -20, 18, 24),
    tileAt(1, 25, -18, 16, 30),
    tileAt(2, -5, 30, 20, 36),
    tileAt(3, 45, 25, 14, 20),
  ];

  it('agrees with ground truth to within a few percent on average', () => {
    const fast = renderSoftShadow(spec, scene, tiles);
    const truth = renderSampledShadow(spec, scene, tiles, [], 128);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < fast.data.length; i++) {
      const d = Math.abs((fast.data[i] ?? 0) - (truth.data[i] ?? 0));
      sum += d;
      if (d > peak) peak = d;
    }
    const mean = sum / fast.data.length;
    expect(mean).toBeLessThan(0.02);
    expect(peak).toBeLessThan(0.6);
  });

  it('agrees on the metrics that drive the solver', () => {
    const target = createMask(spec.width, spec.height);
    for (const tile of tiles) {
      for (const ring of tileShadowRings(scene, tile)) {
        const px = ring.map((p) => worldToPixel(spec, p));
        const ys = px.map((p) => p.y);
        for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(spec.height - 1, Math.ceil(Math.max(...ys))); y++) {
          const xs: number[] = [];
          for (let i = 0; i < px.length; i++) {
            const a = px[i];
            const b = px[(i + 1) % px.length];
            if (!a || !b) continue;
            if (a.y > y + 0.5 === b.y > y + 0.5) continue;
            xs.push(a.x + ((y + 0.5 - a.y) / (b.y - a.y)) * (b.x - a.x));
          }
          xs.sort((m, n) => m - n);
          for (let c = 0; c + 1 < xs.length; c += 2) {
            const x0 = xs[c];
            const x1 = xs[c + 1];
            if (x0 === undefined || x1 === undefined) continue;
            for (let x = Math.max(0, Math.ceil(x0)); x <= Math.min(spec.width - 1, Math.floor(x1)); x++) {
              target.data[y * spec.width + x] = 1;
            }
          }
        }
      }
    }
    const fast = shadowMetrics(renderSoftShadow(spec, scene, tiles), target);
    const truth = shadowMetrics(renderSampledShadow(spec, scene, tiles, [], 128), target);
    expect(fast.softIou).toBeCloseTo(truth.softIou, 1);
    expect(fast.contrast).toBeCloseTo(truth.contrast, 1);
  });
});

describe('bulbSamples', () => {
  it('collapses to the centre for a single sample', () => {
    expect(bulbSamples(scene, 1)).toEqual([{ x: 0, y: 0 }]);
  });

  it('stays inside the bulb radius and averages to the centre', () => {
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
    const empty = maskToField(createMask(20, 20));
    const metrics = shadowMetrics(empty, target);
    expect(metrics.softIou).toBe(0);
    expect(metrics.coverage).toBe(0);
    expect(metrics.contrast).toBe(0);
  });

  it('catches a washed-out result that IoU alone would forgive', () => {
    // Uniform half-shadow everywhere: the picture is invisible.
    const grey = maskToField(target);
    grey.data.fill(0.5);
    const metrics = shadowMetrics(grey, target);
    expect(metrics.contrast).toBeCloseTo(0, 6);
    // A quarter of the target's area is 100 mm² of a 400 mm² frame, so IoU
    // lands at exactly 0.2 — not damning on its own, which is the trap.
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
