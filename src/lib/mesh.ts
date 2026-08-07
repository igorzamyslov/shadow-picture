import { type Vec3 } from './geometry';
import { type VoxelGrid, gridGet } from './voxels';

export interface TriangleMesh {
  /** 9 floats per triangle (3 vertices × xyz). */
  readonly positions: Float32Array;
  /** 9 floats per triangle, normals replicated per vertex. */
  readonly normals: Float32Array;
}

type Corner = readonly [0 | 1, 0 | 1, 0 | 1];

interface FaceTemplate {
  readonly normal: Vec3;
  /** Neighbour voxel offset (relative voxel that this face borders). */
  readonly neighbour: readonly [number, number, number];
  /** Four corners in CCW order as seen from outside the cube. */
  readonly corners: readonly [Corner, Corner, Corner, Corner];
}

const FACES: readonly FaceTemplate[] = [
  {
    normal: { x: -1, y: 0, z: 0 },
    neighbour: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
  },
  {
    normal: { x: 1, y: 0, z: 0 },
    neighbour: [1, 0, 0],
    corners: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
  },
  {
    normal: { x: 0, y: -1, z: 0 },
    neighbour: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
  },
  {
    normal: { x: 0, y: 1, z: 0 },
    neighbour: [0, 1, 0],
    corners: [
      [0, 1, 0],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
    ],
  },
  {
    normal: { x: 0, y: 0, z: -1 },
    neighbour: [0, 0, -1],
    corners: [
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
    ],
  },
  {
    normal: { x: 0, y: 0, z: 1 },
    neighbour: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
  },
];

/**
 * Extract the surface mesh of all solid voxels: each face shared with an empty
 * (or out-of-grid) neighbour becomes two triangles. Interior faces are skipped.
 *
 * `origin` is the world position of the low-corner of voxel `(0, 0, 0)`.
 * `size` is the per-axis voxel size in world units.
 */
export function voxelGridToMesh(grid: VoxelGrid, origin: Vec3, size: Vec3): TriangleMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  for (let k = 0; k < grid.nz; k++) {
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        if (!gridGet(grid, i, j, k)) continue;
        for (const face of FACES) {
          const ni = i + face.neighbour[0];
          const nj = j + face.neighbour[1];
          const nk = k + face.neighbour[2];
          if (gridGet(grid, ni, nj, nk)) continue;
          emitFace(positions, normals, face, origin, size, i, j, k);
        }
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
  };
}

function emitFace(
  positions: number[],
  normals: number[],
  face: FaceTemplate,
  origin: Vec3,
  size: Vec3,
  i: number,
  j: number,
  k: number,
): void {
  const corners = face.corners.map((c) => ({
    x: origin.x + (i + c[0]) * size.x,
    y: origin.y + (j + c[1]) * size.y,
    z: origin.z + (k + c[2]) * size.z,
  }));
  // Two triangles: (0, 1, 2) and (0, 2, 3).
  const c0 = corners[0];
  const c1 = corners[1];
  const c2 = corners[2];
  const c3 = corners[3];
  if (!c0 || !c1 || !c2 || !c3) return;
  pushTriangle(positions, normals, c0, c1, c2, face.normal);
  pushTriangle(positions, normals, c0, c2, c3, face.normal);
}

function pushTriangle(
  positions: number[],
  normals: number[],
  a: Vec3,
  b: Vec3,
  c: Vec3,
  n: Vec3,
): void {
  positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
}

export function triangleCount(mesh: TriangleMesh): number {
  return mesh.positions.length / 9;
}
