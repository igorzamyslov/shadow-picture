/**
 * The printable solid for one piece.
 *
 * A piece's cross-section is not constant with height — it scales toward
 * `taper` and drifts toward `lean` as height increases (see `crossSectionAt`
 * in `core/shadow.ts`) — so there is no single extrusion to reach for. Instead
 * this builds a loft: sample the cross-section at a stack of heights and
 * quad-strip between consecutive layers, capping the bottom and top. More
 * layers just tracks the taper/lean curve more closely; it never changes the
 * silhouette at `z = 0` or `z = top`.
 *
 * Printed sitting on the bed at `z = 0`, centred on the origin in xy so the
 * nester (`plate.ts`) can treat every part the same way regardless of where it
 * actually sits on the wall.
 */

import { crossSectionAt } from '../core/shadow';
import { MeshBuilder, triangulate, type TriangleMesh } from '../core/mesh';
import { centroid, decimate, translate } from '../core/polygon';
import { type Piece, type Ring } from '../core/types';

/**
 * A sector piece whose run starts at the bulb axis has `innerRadius = 0`, so
 * every "inner arc" vertex in its base collapses onto the exact same point —
 * a real, valid pie-slice shape, but one where the ear-clipping triangulator
 * in `core/mesh.ts` can stall on the zero-length edges between the repeats.
 * Collapsing exact duplicates once, up front, fixes that without touching the
 * ring's actual silhouette — and it has to happen before the base is lofted
 * into layers, not just at the cap, or the cap's cleaned boundary stops
 * matching the side wall's raw one and the seam between them opens up.
 */
const DEDUPE_MM = 1e-4;

export interface PartOptions {
  /** Minimum number of lofted layers, regardless of height. */
  readonly minLayers?: number;
  /** Target vertical spacing between layers, in mm — finer for tall pieces. */
  readonly layerHeightMm?: number;
}

const DEFAULT_MIN_LAYERS = 16;
const DEFAULT_LAYER_HEIGHT_MM = 2;

/** The base outline translated so its own centroid sits at the origin. */
export function piecePartFootprint(piece: Piece): Ring {
  const c = centroid(piece.base);
  return translate(piece.base, -c.x, -c.y);
}

/**
 * The printable solid, oriented for the bed: base at `z = 0`, centred on the
 * origin in xy (the same centring as `piecePartFootprint`, so the part's
 * footprint and its mesh agree on where the origin is).
 */
export function piecePartMesh(piece: Piece, options: PartOptions = {}): TriangleMesh {
  const minLayers = options.minLayers ?? DEFAULT_MIN_LAYERS;
  const layerHeightMm = options.layerHeightMm ?? DEFAULT_LAYER_HEIGHT_MM;
  const top = Math.max(piece.top, 0);
  const layers = Math.max(minLayers, Math.ceil(top / layerHeightMm));

  const cleanBase = decimate(piece.base, DEDUPE_MM);
  const workingPiece: Piece = cleanBase === piece.base ? piece : { ...piece, base: cleanBase };

  const centre = centroid(workingPiece.base);
  const heights: number[] = [];
  const rings: Ring[] = [];
  for (let i = 0; i <= layers; i++) {
    const z = (top * i) / layers;
    heights.push(z);
    rings.push(translate(crossSectionAt(workingPiece, z), -centre.x, -centre.y));
  }

  const builder = new MeshBuilder();
  for (let l = 0; l + 1 < rings.length; l++) {
    const lower = rings[l];
    const upper = rings[l + 1];
    const zLower = heights[l];
    const zUpper = heights[l + 1];
    if (!lower || !upper || zLower === undefined || zUpper === undefined) continue;
    const n = lower.length;
    for (let i = 0; i < n; i++) {
      const a = lower[i];
      const b = lower[(i + 1) % n];
      const c = upper[(i + 1) % n];
      const d = upper[i];
      if (!a || !b || !c || !d) continue;
      builder.addQuad(
        { x: a.x, y: a.y, z: zLower },
        { x: b.x, y: b.y, z: zLower },
        { x: c.x, y: c.y, z: zUpper },
        { x: d.x, y: d.y, z: zUpper },
      );
    }
  }

  // Caps use the same winding convention as `extrudeRing`: the top faces +z
  // with the triangulated order as-is, the bottom faces -z with it reversed.
  const bottom = rings[0];
  if (bottom) {
    for (const [ia, ib, ic] of triangulate(bottom)) {
      const a = bottom[ia];
      const b = bottom[ib];
      const c = bottom[ic];
      if (!a || !b || !c) continue;
      builder.addTriangle({ x: a.x, y: a.y, z: 0 }, { x: c.x, y: c.y, z: 0 }, { x: b.x, y: b.y, z: 0 });
    }
  }
  const topRing = rings[rings.length - 1];
  if (topRing) {
    for (const [ia, ib, ic] of triangulate(topRing)) {
      const a = topRing[ia];
      const b = topRing[ib];
      const c = topRing[ic];
      if (!a || !b || !c) continue;
      builder.addTriangle({ x: a.x, y: a.y, z: top }, { x: b.x, y: b.y, z: top }, { x: c.x, y: c.y, z: top });
    }
  }

  return builder.build();
}

/**
 * Worst overhang angle from vertical, in degrees, caused by `piece.lean`.
 *
 * Taper alone is self-supporting: every layer up to `top` is a scaled copy of
 * the one below it, and `taper <= 1` in practice, so each new layer sits
 * within the footprint of the last — a cone tip, not an overhang. `lean`
 * instead translates the whole cross-section sideways as height increases, so
 * the surface on the far side genuinely overshoots the layer beneath it. The
 * per-height sideways drift is uniform (`lean / top`) regardless of taper or
 * position on the ring, so the worst angle is the same everywhere on the
 * surface, not just at one point.
 */
export function leanOverhangDegrees(piece: Piece): number {
  if (piece.top <= 0) return 0;
  const drift = Math.hypot(piece.lean.x, piece.lean.y) / piece.top;
  return (Math.atan(drift) * 180) / Math.PI;
}
