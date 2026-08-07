/**
 * Lay printable parts out on print beds.
 *
 * A shelf packer on bounding boxes, not a true nester: pieces are arbitrary
 * polygons and packing their exact outlines is a much harder problem for a
 * gain that does not matter here — plates are cheap and PLA is cheap, plate
 * count is not the thing worth optimising. Largest-first bounding-box packing
 * keeps the count reasonable without the complexity of real polygon nesting.
 */

import { mergeMeshes, translateMesh, type TriangleMesh } from '../core/mesh';
import { bounds, type Bounds } from '../core/polygon';
import { type Ring, type Vec2 } from '../core/types';

export interface NestOptions {
  readonly bedWidthMm?: number;
  readonly bedHeightMm?: number;
  /** Gap enforced between neighbouring parts, and between rows, in mm. */
  readonly spacingMm?: number;
}

const DEFAULT_BED_MM = 220;
const DEFAULT_SPACING_MM = 4;

/** A part to place, identified by the piece it belongs to. */
export interface PartToNest {
  readonly id: number;
  /** Centred footprint — see `piecePartFootprint`. Only its bounding box matters here. */
  readonly footprint: Ring;
}

export interface NestedPart {
  readonly id: number;
  /** Translation from the footprint's own centred frame onto the plate. */
  readonly offset: Vec2;
  /** The part's bounding box after `offset` is applied, in plate coordinates. */
  readonly bounds: Bounds;
}

export interface NestResult {
  readonly plates: readonly (readonly NestedPart[])[];
  /**
   * Piece ids that do not fit the bed under any packing (larger than the bed
   * itself). They still get a plate of their own — silently dropping a part
   * would produce a kit nobody could finish — but the caller should surface
   * this, since printing it needs a bigger printer or the piece needs to shrink.
   */
  readonly oversized: readonly number[];
}

function translatedBounds(b: Bounds, offset: Vec2): Bounds {
  return {
    minX: b.minX + offset.x,
    minY: b.minY + offset.y,
    maxX: b.maxX + offset.x,
    maxY: b.maxY + offset.y,
  };
}

export function nestParts(parts: readonly PartToNest[], options: NestOptions = {}): NestResult {
  const bedWidth = options.bedWidthMm ?? DEFAULT_BED_MM;
  const bedHeight = options.bedHeightMm ?? DEFAULT_BED_MM;
  const spacing = options.spacingMm ?? DEFAULT_SPACING_MM;

  interface Sized {
    readonly id: number;
    readonly box: Bounds;
    readonly w: number;
    readonly h: number;
  }
  const sized: Sized[] = parts.map((p) => {
    const box = bounds(p.footprint);
    return { id: p.id, box, w: box.maxX - box.minX, h: box.maxY - box.minY };
  });
  // Largest first: big parts anchor a shelf and small ones backfill around them,
  // which packs tighter than placing them in whatever order they arrived.
  sized.sort((a, b) => b.w * b.h - a.w * a.h);

  const plates: NestedPart[][] = [];
  const oversized: number[] = [];

  let current: NestedPart[] = [];
  let cursorX = 0;
  let cursorY = 0;
  let shelfHeight = 0;

  const startPlate = (): void => {
    if (current.length > 0) plates.push(current);
    current = [];
    cursorX = 0;
    cursorY = 0;
    shelfHeight = 0;
  };

  for (const part of sized) {
    if (part.w > bedWidth || part.h > bedHeight) {
      // No orientation of the bed fits this part. Give it a plate of its own
      // rather than dropping it, and let the caller know something is wrong.
      startPlate();
      oversized.push(part.id);
      const offset = { x: -part.box.minX, y: -part.box.minY };
      plates.push([{ id: part.id, offset, bounds: translatedBounds(part.box, offset) }]);
      continue;
    }
    if (cursorX + part.w > bedWidth) {
      cursorX = 0;
      cursorY += shelfHeight + spacing;
      shelfHeight = 0;
    }
    if (cursorY + part.h > bedHeight) {
      startPlate();
    }
    const offset = { x: cursorX - part.box.minX, y: cursorY - part.box.minY };
    current.push({ id: part.id, offset, bounds: translatedBounds(part.box, offset) });
    cursorX += part.w + spacing;
    shelfHeight = Math.max(shelfHeight, part.h);
  }
  if (current.length > 0) plates.push(current);

  return { plates, oversized };
}

/**
 * Merge one plate's parts into a single mesh, each translated from its own
 * centred frame to its nested position. Parts missing from `meshesById` are
 * skipped rather than throwing — the caller may be previewing a partial kit.
 */
export function plateMesh(
  plate: readonly NestedPart[],
  meshesById: ReadonlyMap<number, TriangleMesh>,
): TriangleMesh {
  const meshes: TriangleMesh[] = [];
  for (const part of plate) {
    const mesh = meshesById.get(part.id);
    if (!mesh) continue;
    meshes.push(translateMesh(mesh, { x: part.offset.x, y: part.offset.y, z: 0 }));
  }
  return mergeMeshes(meshes);
}
