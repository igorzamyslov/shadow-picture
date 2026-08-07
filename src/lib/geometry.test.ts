import { describe, it, expect } from 'vitest';
import {
  projectToWall,
  wallToUV,
  voxelCenter,
  voxelSize,
  voxelOrigin,
  defaultScene,
  validateScene,
  autoLightZ,
  MAX_GRID_AXIS,
} from './geometry';

describe('projectToWall', () => {
  it('returns the point itself when it lies on the wall', () => {
    const result = projectToWall({ x: 0, y: 0, z: 100 }, { x: 5, y: 3, z: 0 });
    expect(result).toEqual({ x: 5, y: 3 });
  });

  it('projects centrally through the light source', () => {
    // Light directly above origin, point at (0,0,50) → shadow at (0,0,0).
    const result = projectToWall({ x: 0, y: 0, z: 100 }, { x: 0, y: 0, z: 50 });
    expect(result).toEqual({ x: 0, y: 0 });
  });

  it('produces 2× shadow when point is halfway between light and wall', () => {
    // Light at (10, 0, 100), point at (5, 0, 50). Shadow:
    // s = 100 / (100 - 50) = 2, sx = 10 + 2*(5 - 10) = 0, sy = 0.
    const result = projectToWall({ x: 10, y: 0, z: 100 }, { x: 5, y: 0, z: 50 });
    expect(result?.x).toBeCloseTo(0);
    expect(result?.y).toBeCloseTo(0);
  });

  it('returns null for points at/above the light plane', () => {
    expect(projectToWall({ x: 0, y: 0, z: 100 }, { x: 0, y: 0, z: 100 })).toBeNull();
    expect(projectToWall({ x: 0, y: 0, z: 100 }, { x: 0, y: 0, z: 150 })).toBeNull();
  });
});

describe('wallToUV', () => {
  it('maps the wall corners correctly', () => {
    const wall = { width: 100, height: 80 };
    expect(wallToUV(wall, -50, 40)).toEqual({ u: 0, v: 0 }); // top-left
    expect(wallToUV(wall, 50, -40)).toEqual({ u: 1, v: 1 }); // bottom-right
    expect(wallToUV(wall, 0, 0)).toEqual({ u: 0.5, v: 0.5 });
  });
});

describe('voxelCenter / voxelSize / voxelOrigin', () => {
  const scene = {
    wall: { width: 100, height: 80 },
    objectZMin: 20,
    objectZMax: 60,
    resolution: { nx: 10, ny: 8, nz: 4 },
    light: { x: 0, y: 0, z: 120 },
  };

  it('centres voxels correctly at corners', () => {
    expect(voxelCenter(scene, 0, 0, 0)).toEqual({ x: -45, y: -35, z: 25 });
    expect(voxelCenter(scene, 9, 7, 3)).toEqual({ x: 45, y: 35, z: 55 });
  });

  it('reports correct voxel size', () => {
    expect(voxelSize(scene)).toEqual({ x: 10, y: 10, z: 10 });
  });

  it('reports the low-corner origin', () => {
    expect(voxelOrigin(scene)).toEqual({ x: -50, y: -40, z: 20 });
  });
});

describe('defaultScene', () => {
  it('picks wall size with correct aspect (wide)', () => {
    const s = defaultScene(2, 100);
    expect(s.wall.width).toBe(100);
    expect(s.wall.height).toBe(50);
  });

  it('picks wall size with correct aspect (tall)', () => {
    const s = defaultScene(0.5, 100);
    expect(s.wall.width).toBe(50);
    expect(s.wall.height).toBe(100);
  });

  it('returns a wall-anchored scene (objectZMin = 0)', () => {
    const s = defaultScene(1);
    expect(s.objectZMin).toBe(0);
  });

  it('keeps voxel size roughly constant when wall size grows', () => {
    const small = defaultScene(1, 100);
    const big = defaultScene(1, 400);
    const smallVox = small.wall.width / small.resolution.nx;
    const bigVox = big.wall.width / big.resolution.nx;
    // Within 25% of each other, regardless of wall size.
    expect(Math.abs(smallVox - bigVox) / smallVox).toBeLessThan(0.25);
    // And neither should be far off the target.
    expect(smallVox).toBeGreaterThanOrEqual(1.5);
    expect(smallVox).toBeLessThan(5);
    expect(bigVox).toBeGreaterThanOrEqual(1.5);
    expect(bigVox).toBeLessThan(5);
  });

  it('honours a custom voxel-size argument', () => {
    // Fine resolution: 0.5 mm voxels on a 100 mm wall → 200 voxels per side.
    const fine = defaultScene(1, 100, 0.5);
    expect(fine.resolution.nx).toBe(200);
    expect(fine.wall.width / fine.resolution.nx).toBeCloseTo(0.5, 5);

    // Coarse resolution: 10 mm voxels on a 100 mm wall → 10 voxels per side.
    const coarse = defaultScene(1, 100, 10);
    expect(coarse.resolution.nx).toBe(10);
    expect(coarse.wall.width / coarse.resolution.nx).toBeCloseTo(10, 5);
  });

  it('caps grid resolution to MAX_GRID_AXIS when voxel size is too small', () => {
    // 0.1 mm on a 1000 mm wall would request 10000 voxels per side; the cap
    // must hold so memory stays bounded.
    const huge = defaultScene(1, 1000, 0.1);
    expect(huge.resolution.nx).toBeLessThanOrEqual(MAX_GRID_AXIS);
    expect(huge.resolution.ny).toBeLessThanOrEqual(MAX_GRID_AXIS);
    expect(huge.resolution.nz).toBeLessThanOrEqual(MAX_GRID_AXIS);
  });
});

describe('autoLightZ', () => {
  it('returns a value strictly above the object', () => {
    const s = defaultScene(1);
    expect(autoLightZ(s)).toBeGreaterThan(s.objectZMax);
  });

  it('scales with objectZMax', () => {
    const a = autoLightZ({ ...defaultScene(1), objectZMax: 50 });
    const b = autoLightZ({ ...defaultScene(1), objectZMax: 100 });
    expect(b).toBeGreaterThan(a);
  });

  it('produces a scene that passes validation when applied', () => {
    const s = defaultScene(1);
    const lifted = { ...s, light: { ...s.light, z: autoLightZ(s) } };
    expect(() => {
      validateScene(lifted);
    }).not.toThrow();
  });
});

describe('validateScene', () => {
  it('accepts the default scene', () => {
    expect(() => {
      validateScene(defaultScene(1));
    }).not.toThrow();
  });

  it('rejects light at or below z=0 but accepts light anywhere above the wall', () => {
    const s = defaultScene(1);
    expect(() => {
      validateScene({ ...s, light: { ...s.light, z: 0 } });
    }).toThrow();
    expect(() => {
      validateScene({ ...s, light: { ...s.light, z: -1 } });
    }).toThrow();
    // Light below objectZMax is now allowed (pillar height auto-scales with Lz).
    expect(() => {
      validateScene({ ...s, light: { ...s.light, z: 5 } });
    }).not.toThrow();
  });

  it('rejects negative zMin but accepts zMin = 0 (for wall-anchored pillars)', () => {
    const s = defaultScene(1);
    expect(() => {
      validateScene({ ...s, objectZMin: -1 });
    }).toThrow();
    expect(() => {
      validateScene({ ...s, objectZMin: 0 });
    }).not.toThrow();
  });
});
