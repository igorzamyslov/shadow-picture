/**
 * The printable part for one tile: its slab plus its peg, in print orientation.
 *
 * A standoff is perpendicular to the board (see `Standoff` in `core/types.ts`),
 * which is a deliberate trade against `CONCEPT.md` §5.5's shadow-free rod aimed
 * at the bulb — that angle differs per tile and per height, so it cannot be
 * printed as one piece with the tile without support material under the
 * overhang. A vertical peg can: print the tile flat, back face down, peg
 * pointing straight up, and the whole part is self-supporting.
 */

import { extrudeRing, cylinder, mergeMeshes, type ExtrudeOptions, type TriangleMesh } from '../core/mesh';
import { centroid, translate } from '../core/polygon';
import { type Ring, type Standoff, type Tile } from '../core/types';

export interface TilePartOptions {
  /** Bevel width on the tile's top and bottom edges, in mm. See `extrudeRing`. */
  readonly chamferMm?: number;
}

const DEFAULT_CHAMFER_MM = 0.6;

/**
 * The tile's outline, translated so its own centroid sits at the origin.
 *
 * Nesting only cares about shape and size, never about where in the finished
 * piece the tile actually hangs, so working in this centred frame lets the
 * packer treat every part the same way regardless of its position on the wall.
 */
export function tilePartFootprint(tile: Tile): Ring {
  const c = centroid(tile.outline);
  return translate(tile.outline, -c.x, -c.y);
}

/**
 * One printable part, oriented for the bed: the tile's back face (world
 * `z = tile.z - thickness/2`) becomes print-bed `z = 0`, and the peg rises
 * from the tile's front face at `z = thickness` to its full exposed length
 * plus whatever is buried in the backboard hole.
 */
export function tilePartMesh(tile: Tile, standoff: Standoff, options: TilePartOptions = {}): TriangleMesh {
  const extrudeOptions: ExtrudeOptions = { chamferMm: options.chamferMm ?? DEFAULT_CHAMFER_MM };
  const footprint = tilePartFootprint(tile);
  const slab = extrudeRing(footprint, 0, tile.thickness, extrudeOptions);

  // The peg sits under the anchor's own xy, not the tile's centroid — carry
  // the same translation applied to the footprint over to the peg position.
  const centre = centroid(tile.outline);
  const anchor = { x: standoff.wallPoint.x - centre.x, y: standoff.wallPoint.y - centre.y };
  const pegTop = tile.thickness + standoff.length + standoff.insertDepth;
  const peg = cylinder(anchor, tile.thickness, pegTop, standoff.diameter / 2);

  return mergeMeshes([slab, peg]);
}
