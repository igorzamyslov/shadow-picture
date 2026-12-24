/**
 * The calibration post (amendment 8).
 *
 * A square post of height h whose far face stands exactly at r from the lamp
 * axis, on a thin foot that reaches back toward the lamp (so the foot never
 * casts past the post). The far top edge throws its shadow to
 * `R = r·Lz/(Lz − h)`, so a measured R gives the emitter height
 * `Lz = h·R/(R − r)` — the one number the picture is most sensitive to.
 */

import { MeshBuilder, type TriangleMesh } from '../core/mesh';
import { type Ring, type Scene, type Vec2, type Vec3 } from '../core/types';

export interface GnomonOptions {
  /** Post height h, mm. */
  readonly heightMm?: number;
  /** Distance r from the lamp axis to the post's far face, mm. */
  readonly radiusMm?: number;
}

export const DEFAULT_GNOMON_HEIGHT_MM = 25;
export const DEFAULT_GNOMON_RADIUS_MM = 40;
export const GNOMON_POST_MM = 6;
export const GNOMON_FOOT_LENGTH_MM = 20;
export const GNOMON_FOOT_WIDTH_MM = 16;
export const GNOMON_FOOT_THICKNESS_MM = 2;

export interface GnomonSpec {
  readonly heightMm: number;
  readonly radiusMm: number;
}

export function gnomonSpec(options: GnomonOptions = {}): GnomonSpec {
  return {
    heightMm: options.heightMm ?? DEFAULT_GNOMON_HEIGHT_MM,
    radiusMm: options.radiusMm ?? DEFAULT_GNOMON_RADIUS_MM,
  };
}

/** Emitter height from a measured shadow tip: `Lz = h·R/(R − r)`. */
export function lampHeightFromShadow(spec: GnomonSpec, shadowRadiusMm: number): number {
  const { heightMm: h, radiusMm: r } = spec;
  if (!(shadowRadiusMm > r)) return Number.NaN;
  return (h * shadowRadiusMm) / (shadowRadiusMm - r);
}

/** Where the shadow tip should land for an emitter at `lz`: `R = r·Lz/(Lz − h)`. */
export function shadowTipRadius(spec: GnomonSpec, lz: number): number {
  return lz > spec.heightMm
    ? (spec.radiusMm * lz) / (lz - spec.heightMm)
    : Number.POSITIVE_INFINITY;
}

/** Below this many mm of tip travel per mm of lamp height, a ruler on the lamp reads better. */
const MIN_TIP_TRAVEL = 0.8;

/**
 * Whether the gauge can measure a lamp at `lz` with `roomMm` of flat surface
 * along its shadow. A light barely above the post throws the tip off the
 * board; a light far above it hardly moves the tip (dR/dLz = r·h/(Lz − h)²),
 * so a tall lamp is better measured directly.
 */
export function gaugeWorks(spec: GnomonSpec, lz: number, roomMm: number): boolean {
  if (shadowTipRadius(spec, lz) > roomMm) return false;
  return (spec.radiusMm * spec.heightMm) / (lz - spec.heightMm) ** 2 >= MIN_TIP_TRAVEL;
}

/**
 * The gnomon solid in its own frame: +x points away from the lamp, the far
 * face of the post on x = r, the lamp axis at the origin, base on z = 0.
 *
 * Built by hand rather than with the height-field mesher because the post
 * rises from the foot as a true vertical step, which a height field cannot
 * represent. Every vertex is shared, so the solid is closed.
 */
export function gnomonMesh(spec: GnomonSpec): TriangleMesh {
  const r = spec.radiusMm;
  const s = GNOMON_POST_MM;
  const w = GNOMON_FOOT_WIDTH_MM / 2;
  const u0 = r - GNOMON_FOOT_LENGTH_MM;
  const f = GNOMON_FOOT_THICKNESS_MM;
  const h = spec.heightMm;
  const at = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
  // Foot corners A B C D (counter-clockwise), post corners P1..P4 (P2, P3 on the far edge).
  const A = { x: u0, y: -w };
  const B = { x: r, y: -w };
  const C = { x: r, y: w };
  const D = { x: u0, y: w };
  const P1 = { x: r - s, y: -s / 2 };
  const P2 = { x: r, y: -s / 2 };
  const P3 = { x: r, y: s / 2 };
  const P4 = { x: r - s, y: s / 2 };
  const v = (p: Vec2, z: number): Vec3 => at(p.x, p.y, z);
  const [A0, B0, C0, D0, P20, P30] = [v(A, 0), v(B, 0), v(C, 0), v(D, 0), v(P2, 0), v(P3, 0)];
  const [A2, B2, C2, D2] = [v(A, f), v(B, f), v(C, f), v(D, f)];
  const [P12, P22, P32, P42] = [v(P1, f), v(P2, f), v(P3, f), v(P4, f)];
  const [P1h, P2h, P3h, P4h] = [v(P1, h), v(P2, h), v(P3, h), v(P4, h)];

  const m = new MeshBuilder();
  // Base, facing down: fan from A over the far edge split at P2, P3.
  m.addTriangle(A0, P20, B0);
  m.addTriangle(A0, P30, P20);
  m.addTriangle(A0, C0, P30);
  m.addTriangle(A0, D0, C0);
  // Far face (x = r), split where the post rises from it.
  m.addQuad(B0, P20, P22, B2);
  m.addQuad(P20, P30, P32, P22);
  m.addQuad(P30, C0, C2, P32);
  m.addQuad(P22, P32, P3h, P2h);
  // Foot walls on the other three sides.
  m.addQuad(A0, B0, B2, A2);
  m.addQuad(C0, D0, D2, C2);
  m.addQuad(D0, A0, A2, D2);
  // Foot top: the foot minus the post, as three convex quads.
  m.addQuad(A2, B2, P22, P12);
  m.addQuad(A2, P12, P42, D2);
  m.addQuad(P42, P32, C2, D2);
  // Post walls and top.
  m.addQuad(P12, P22, P2h, P1h);
  m.addQuad(P32, P42, P4h, P3h);
  m.addQuad(P42, P12, P1h, P4h);
  m.addQuad(P1h, P2h, P3h, P4h);
  return m.build();
}

/** Footprint outlines of the foot and the post on the board, along `angle` from the lamp. */
export function gnomonFootprints(
  scene: Scene,
  spec: GnomonSpec,
  angle: number,
): { foot: Ring; post: Ring } {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const place = (u: number, v: number): Vec2 => ({
    x: scene.lamp.x + c * u - s * v,
    y: scene.lamp.y + s * u + c * v,
  });
  const r = spec.radiusMm;
  const w = GNOMON_FOOT_WIDTH_MM / 2;
  const u0 = r - GNOMON_FOOT_LENGTH_MM;
  const p = GNOMON_POST_MM;
  return {
    foot: [place(u0, -w), place(r, -w), place(r, w), place(u0, w)],
    post: [place(r - p, -p / 2), place(r, -p / 2), place(r, p / 2), place(r - p, p / 2)],
  };
}
