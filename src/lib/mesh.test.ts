import { describe, it, expect } from 'vitest';
import { voxelGridToMesh, triangleCount } from './mesh';
import { type VoxelGrid } from './voxels';

function singleVoxelGrid(): VoxelGrid {
  return { nx: 1, ny: 1, nz: 1, data: new Uint8Array([1]) };
}

function adjacentPairGrid(): VoxelGrid {
  // Two solid voxels side-by-side along X.
  return { nx: 2, ny: 1, nz: 1, data: new Uint8Array([1, 1]) };
}

describe('voxelGridToMesh', () => {
  const origin = { x: 0, y: 0, z: 0 };
  const size = { x: 1, y: 1, z: 1 };

  it('produces 12 triangles (6 faces × 2) for a single voxel', () => {
    const mesh = voxelGridToMesh(singleVoxelGrid(), origin, size);
    expect(triangleCount(mesh)).toBe(12);
    expect(mesh.positions.length).toBe(12 * 9);
    expect(mesh.normals.length).toBe(12 * 9);
  });

  it('skips the shared internal face between two adjacent voxels', () => {
    const mesh = voxelGridToMesh(adjacentPairGrid(), origin, size);
    // 2 voxels × 6 faces = 12, minus 2 shared internal faces = 10 quads = 20 triangles
    expect(triangleCount(mesh)).toBe(20);
  });

  it('produces no triangles for an empty grid', () => {
    const grid: VoxelGrid = { nx: 2, ny: 2, nz: 2, data: new Uint8Array(8) };
    const mesh = voxelGridToMesh(grid, origin, size);
    expect(triangleCount(mesh)).toBe(0);
  });

  it('respects origin and size when placing vertices', () => {
    const mesh = voxelGridToMesh(singleVoxelGrid(), { x: 10, y: 20, z: 30 }, { x: 5, y: 5, z: 5 });
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i] ?? 0;
      const y = mesh.positions[i + 1] ?? 0;
      const z = mesh.positions[i + 2] ?? 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    expect(minX).toBe(10);
    expect(maxX).toBe(15);
    expect(minY).toBe(20);
    expect(maxY).toBe(25);
    expect(minZ).toBe(30);
    expect(maxZ).toBe(35);
  });

  it('all normals are unit-length and aligned with an axis', () => {
    const mesh = voxelGridToMesh(singleVoxelGrid(), origin, size);
    for (let i = 0; i < mesh.normals.length; i += 3) {
      const nx = mesh.normals[i] ?? 0;
      const ny = mesh.normals[i + 1] ?? 0;
      const nz = mesh.normals[i + 2] ?? 0;
      const len = Math.hypot(nx, ny, nz);
      expect(len).toBeCloseTo(1);
      // Exactly one component non-zero.
      const nonZero = [nx, ny, nz].filter((c) => c !== 0).length;
      expect(nonZero).toBe(1);
    }
  });
});
