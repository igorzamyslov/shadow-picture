/**
 * Nesting parts onto print plates.
 *
 * A shelf packer on axis-aligned bounding boxes, largest first. Parts are
 * never rotated: +y on the bed is +y on the board, so the part comes off the
 * plate already facing the way it stands (and the plate map reads like the
 * template). That costs a little bed space and removes a way to glue a part
 * the wrong way round.
 */

import { type TriangleMesh, mergeMeshes, translateMesh } from '../core/mesh';
import { bounds } from '../core/polygon';
import { type Ring, type Vec2 } from '../core/types';

export interface NestOptions {
  /** Bed size along x, mm. */
  readonly widthMm?: number;
  /** Bed size along y, mm. */
  readonly depthMm?: number;
  /** Tallest print the printer can make, mm. */
  readonly heightMm?: number;
  /** Clear space between parts and from the bed edge, mm. */
  readonly spacingMm?: number;
}

export const DEFAULT_BED_MM = 220;
export const DEFAULT_BED_HEIGHT_MM = 250;
export const DEFAULT_SPACING_MM = 4;

export interface PartToNest {
  readonly id: number;
  /** World footprint (as it stands on the board). */
  readonly footprint: Ring;
  /** Tallest point; left out, the height is not checked. */
  readonly heightMm?: number;
}

export type BedAxis = 'width' | 'depth' | 'height';

export interface Placement {
  readonly id: number;
  /** 1-based plate number. */
  readonly plate: number;
  /** Add to world coordinates to get bed coordinates (origin: front-left corner). */
  readonly offset: Vec2;
  /** Always 0: parts keep their board orientation on the bed. */
  readonly rotationDeg: 0;
  /** Bounding box of the part on the bed. */
  readonly min: Vec2;
  readonly max: Vec2;
  /** Which way the part exceeds the printer; empty when it fits. */
  readonly over: readonly BedAxis[];
  /** Exceeds the bed: on a plate of its own, and it will not fit as is. */
  readonly oversized: boolean;
}

export interface Nesting {
  readonly bed: {
    readonly width: number;
    readonly depth: number;
    readonly height: number;
    readonly spacing: number;
  };
  readonly placements: readonly Placement[];
  readonly plateCount: number;
}

export function nestParts(parts: readonly PartToNest[], options: NestOptions = {}): Nesting {
  const width = options.widthMm ?? DEFAULT_BED_MM;
  const depth = options.depthMm ?? DEFAULT_BED_MM;
  const height = options.heightMm ?? DEFAULT_BED_HEIGHT_MM;
  const gap = options.spacingMm ?? DEFAULT_SPACING_MM;
  const boxes = parts.map((p) => {
    const b = bounds(p.footprint);
    const w = b.maxX - b.minX;
    const d = b.maxY - b.minY;
    const over: BedAxis[] = [];
    // The slack forgives rounding in a part cut to exactly the bed's size.
    if (w > width + 1e-6) over.push('width');
    if (d > depth + 1e-6) over.push('depth');
    if ((p.heightMm ?? 0) > height + 1e-6) over.push('height');
    return { id: p.id, b, w, d, over };
  });
  // Largest first: tall boxes open shelves, smaller ones fill them.
  boxes.sort((p, q) => q.d - p.d || q.w - p.w || p.id - q.id);

  const placements: Placement[] = [];
  const alone: typeof boxes = [];
  let plate = 1;
  let x = gap;
  let shelfY = gap;
  let shelfDepth = 0;
  let plateUsed = false;
  for (const box of boxes) {
    // A part that fills the bed to its edge still prints, by itself; only one
    // that exceeds the printer is a problem.
    if (box.over.length > 0 || box.w > width - 2 * gap || box.d > depth - 2 * gap) {
      alone.push(box);
      continue;
    }
    if (x + box.w > width - gap) {
      shelfY += shelfDepth + gap;
      x = gap;
      shelfDepth = 0;
    }
    if (shelfY + box.d > depth - gap) {
      plate++;
      x = gap;
      shelfY = gap;
      shelfDepth = 0;
    }
    const offset = { x: x - box.b.minX, y: shelfY - box.b.minY };
    placements.push({
      id: box.id,
      plate,
      offset,
      rotationDeg: 0,
      min: { x, y: shelfY },
      max: { x: x + box.w, y: shelfY + box.d },
      over: [],
      oversized: false,
    });
    plateUsed = true;
    x += box.w + gap;
    shelfDepth = Math.max(shelfDepth, box.d);
  }
  let next = plateUsed ? plate + 1 : 1;
  for (const box of alone) {
    // Centred: an exact fit needs it, and a slicer that can scale or a bigger printer can still use it.
    const min = { x: (width - box.w) / 2, y: (depth - box.d) / 2 };
    placements.push({
      id: box.id,
      plate: next,
      offset: { x: min.x - box.b.minX, y: min.y - box.b.minY },
      rotationDeg: 0,
      min,
      max: { x: min.x + box.w, y: min.y + box.d },
      over: box.over,
      oversized: box.over.length > 0,
    });
    next++;
  }
  placements.sort((p, q) => p.plate - q.plate || p.id - q.id);
  return { bed: { width, depth, height, spacing: gap }, placements, plateCount: next - 1 };
}

/** All parts of one plate, moved to their bed positions, in one mesh. */
export function plateMesh(
  nesting: Nesting,
  plate: number,
  worldMeshes: ReadonlyMap<number, TriangleMesh>,
): TriangleMesh {
  const meshes: TriangleMesh[] = [];
  for (const p of nesting.placements) {
    if (p.plate !== plate) continue;
    const mesh = worldMeshes.get(p.id);
    if (mesh) meshes.push(translateMesh(mesh, { x: p.offset.x, y: p.offset.y, z: 0 }));
  }
  return mergeMeshes(meshes);
}
