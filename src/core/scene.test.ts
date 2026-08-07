import { describe, it, expect } from 'vitest';
import {
  DEFAULT_BULB_CLEARANCE_MM,
  defaultScene,
  heightForMagnification,
  magnificationAt,
  magnificationBand,
  maxMagnificationForBlur,
  penumbraWidth,
  projectToWall,
  radiusFromAxis,
  scaleAboutAxis,
  unscaleAboutAxis,
  unshadeableRadius,
  uvToWall,
  validateScene,
  wallToUv,
} from './scene';
import { type SceneConfig } from './types';

const scene: SceneConfig = {
  wall: { width: 400, height: 400 },
  bulb: { center: { x: 0, y: 0, z: 60 }, radius: 12.5 },
  frameDepth: 60,
  minStandoff: 8,
  bulbClearance: DEFAULT_BULB_CLEARANCE_MM,
};

describe('magnification', () => {
  it('is 1 at the wall and grows toward the bulb', () => {
    expect(magnificationAt(60, 0)).toBe(1);
    expect(magnificationAt(60, 30)).toBe(2);
    expect(magnificationAt(60, 45)).toBe(4);
  });

  it('is infinite at or above the bulb plane', () => {
    expect(magnificationAt(60, 60)).toBe(Number.POSITIVE_INFINITY);
    expect(magnificationAt(60, 80)).toBe(Number.POSITIVE_INFINITY);
  });

  it('round-trips through heightForMagnification', () => {
    for (const m of [1.2, 2, 3.5, 8]) {
      expect(magnificationAt(60, heightForMagnification(60, m))).toBeCloseTo(m, 9);
    }
  });
});

describe('penumbra', () => {
  it('is zero at the wall and linear in (m - 1)', () => {
    expect(penumbraWidth(12.5, 1)).toBe(0);
    expect(penumbraWidth(12.5, 2)).toBeCloseTo(25, 9);
    expect(penumbraWidth(12.5, 7.7)).toBeCloseTo(167.5, 9);
  });

  it('inverts exactly through maxMagnificationForBlur', () => {
    const m = maxMagnificationForBlur(12.5, 30);
    expect(m).toBeCloseTo(2.2, 9);
    expect(penumbraWidth(12.5, m)).toBeCloseTo(30, 9);
  });

  it('a point source imposes no limit', () => {
    expect(maxMagnificationForBlur(0, 30)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('magnificationBand', () => {
  it('is bounded above by the blur budget when the frame is deep', () => {
    const band = magnificationBand(scene, 30);
    expect(band.min).toBeCloseTo(magnificationAt(60, 8), 9);
    expect(band.max).toBeCloseTo(2.2, 9);
  });

  it('is bounded above by the bulb keep-out when the budget is generous', () => {
    const band = magnificationBand(scene, 10_000);
    // Highest usable tile plane is 60 - 12.5 - 6 = 41.5 mm.
    expect(band.max).toBeCloseTo(magnificationAt(60, 41.5), 6);
  });

  it('never inverts, even with a nonsensical budget', () => {
    const band = magnificationBand(scene, 0);
    expect(band.max).toBeGreaterThanOrEqual(band.min);
  });
});

describe('projection', () => {
  it('scales about the bulb axis', () => {
    const p = scaleAboutAxis(scene.bulb, { x: 10, y: 0 }, 2);
    expect(p).toEqual({ x: 20, y: 0 });
  });

  it('unscale is the inverse of scale', () => {
    const original = { x: 37, y: -19 };
    const shadow = scaleAboutAxis(scene.bulb, original, 2.4);
    const back = unscaleAboutAxis(scene.bulb, shadow, 2.4);
    expect(back.x).toBeCloseTo(original.x, 9);
    expect(back.y).toBeCloseTo(original.y, 9);
  });

  it('projectToWall agrees with scaleAboutAxis at the matching magnification', () => {
    const z = 30;
    const hit = projectToWall(scene.bulb, { x: 10, y: 5, z });
    const viaScale = scaleAboutAxis(scene.bulb, { x: 10, y: 5 }, magnificationAt(60, z));
    expect(hit).not.toBeNull();
    expect(hit?.x).toBeCloseTo(viaScale.x, 9);
    expect(hit?.y).toBeCloseTo(viaScale.y, 9);
  });

  it('returns null at or above the bulb plane', () => {
    expect(projectToWall(scene.bulb, { x: 1, y: 1, z: 60 })).toBeNull();
    expect(projectToWall(scene.bulb, { x: 1, y: 1, z: 70 })).toBeNull();
  });

  it('is offset by an off-axis bulb', () => {
    const offset = { center: { x: 50, y: 0, z: 60 }, radius: 12.5 };
    expect(radiusFromAxis(offset, { x: 50, y: 0 })).toBe(0);
    expect(scaleAboutAxis(offset, { x: 60, y: 0 }, 2)).toEqual({ x: 70, y: 0 });
  });
});

describe('unshadeableRadius', () => {
  it('grows with the bulb and with the smallest usable magnification', () => {
    expect(unshadeableRadius(scene, 1)).toBeCloseTo(18.5, 9);
    expect(unshadeableRadius(scene, 2)).toBeCloseTo(37, 9);
  });
});

describe('uv mapping', () => {
  it('round-trips', () => {
    const wall = { width: 300, height: 200 };
    for (const p of [{ x: 0, y: 0 }, { x: 120, y: -60 }, { x: -150, y: 100 }]) {
      const back = uvToWall(wall, wallToUv(wall, p));
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  });

  it('puts the top-left corner at uv (0, 0)', () => {
    const uv = wallToUv({ width: 300, height: 200 }, { x: -150, y: 100 });
    expect(uv.x).toBeCloseTo(0, 9);
    expect(uv.y).toBeCloseTo(0, 9);
  });
});

describe('defaultScene', () => {
  it('keeps the magnification band open for bulbs from 5 to 60 mm', () => {
    for (const diameter of [5, 25, 40, 60]) {
      const s = defaultScene(1, 400, diameter);
      expect(() => { validateScene(s); }).not.toThrow();
      const band = magnificationBand(s, 10_000);
      expect(band.max).toBeGreaterThan(band.min * 1.2);
    }
  });

  it('applies the aspect ratio to the shorter side', () => {
    const wide = defaultScene(2, 400);
    expect(wide.wall.width).toBe(400);
    expect(wide.wall.height).toBe(200);
    const tall = defaultScene(0.5, 400);
    expect(tall.wall.height).toBe(400);
    expect(tall.wall.width).toBe(200);
  });
});

describe('validateScene', () => {
  it('rejects a bulb too low for any tile to clear', () => {
    expect(() => {
      validateScene({ ...scene, bulb: { center: { x: 0, y: 0, z: 20 }, radius: 12.5 } });
    }).toThrow(/too low/);
  });

  it('rejects non-positive wall extents', () => {
    expect(() => { validateScene({ ...scene, wall: { width: 0, height: 10 } }); }).toThrow();
  });
});
