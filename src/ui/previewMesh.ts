/**
 * Low-resolution display meshes for the 3D view.
 *
 * Deliberately not the printable mesher (`core/mesh.ts`): the view needs one
 * merged, cheap geometry rebuilt on every solve, not watertight, chamfered
 * parts. Tops are sampled from the same `pieceTopHeight` the simulator and
 * exporter use, so the curved cone tops read correctly — a rim piece that
 * looks flat here would be lying about how it casts.
 */

import { pieceTopHeight } from '../core/cone';
import { area } from '../core/polygon';
import { type Piece, type PolarProfile, type Scene, type Vec2 } from '../core/types';

/** Samples of the tops the whole cluster may have: some hundred thousand triangles, which any phone turns smoothly. */
const PREVIEW_SAMPLES = 60_000;

/**
 * Edge and radial sampling pitch of the preview tops: 2 mm, and coarser once the blocks cover more
 * than that many samples. By their area, not by the picture's size: on a ceiling the usual cluster
 * is a few dozen blocks and can be drawn finely, and the widest is seven hundred.
 */
export function previewPitch(pieces: readonly Piece[]): number {
  const covered = pieces.reduce((sum, p) => sum + area(p.footprint), 0);
  return Math.max(2, Math.sqrt(covered / PREVIEW_SAMPLES));
}

function centroidOf(ring: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p.x;
    y += p.y;
  }
  const n = Math.max(1, ring.length);
  return { x: x / n, y: y / n };
}

/** Footprint boundary resampled so no edge is longer than `pitch`. */
function densify(ring: readonly Vec2[], pitch: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / pitch));
    for (let k = 0; k < n; k++)
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

/**
 * Positions (xyz per vertex, three per triangle) of all pieces: top as rings
 * of a centroid fan, then walls down to the board. The base sits on the board
 * and is never seen, so it is left out. Footprints are counter-clockwise, so
 * the winding below faces outward and up.
 */
export function previewPositions(
  scene: Scene,
  profile: PolarProfile,
  pieces: readonly Piece[],
  pitch = previewPitch(pieces),
): Float32Array {
  const out: number[] = [];
  const tri = (a: readonly number[], b: readonly number[], c: readonly number[]): void => {
    out.push(...a, ...b, ...c);
  };
  for (const piece of pieces) {
    const boundary = densify(piece.footprint, pitch);
    if (boundary.length < 3) continue;
    const c = centroidOf(piece.footprint);
    let reach = 0;
    for (const p of boundary) reach = Math.max(reach, Math.hypot(p.x - c.x, p.y - c.y));
    const rings = Math.max(1, Math.ceil(reach / pitch));
    const at = (p: Vec2, t: number): number[] => {
      const x = c.x + (p.x - c.x) * t;
      const y = c.y + (p.y - c.y) * t;
      return [x, y, pieceTopHeight(scene, profile, piece, x, y)];
    };
    // Top: ring j spans t ∈ [j/rings, (j+1)/rings] between centroid and edge.
    const n = boundary.length;
    let inner: number[][] = boundary.map(() => at(c, 0));
    for (let j = 1; j <= rings; j++) {
      const t = j / rings;
      const outer = boundary.map((p) => at(p, t));
      for (let i = 0; i < n; i++) {
        const i2 = (i + 1) % n;
        const a = inner[i];
        const b = inner[i2];
        const d = outer[i];
        const e = outer[i2];
        if (!a || !b || !d || !e) continue;
        tri(a, d, e);
        // On the first ring `a` and `b` are both the centroid: a fan, no quad.
        if (j > 1) tri(a, e, b);
      }
      inner = outer;
    }
    // Walls: `inner` now holds the top edge.
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n;
      const p = boundary[i];
      const q = boundary[i2];
      const tp = inner[i];
      const tq = inner[i2];
      if (!p || !q || !tp || !tq) continue;
      tri([p.x, p.y, 0], [q.x, q.y, 0], tq);
      tri([p.x, p.y, 0], tq, tp);
    }
  }
  return new Float32Array(out);
}
