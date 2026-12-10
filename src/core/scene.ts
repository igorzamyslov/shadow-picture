/**
 * The physical scene: board, lamp, glass keep-out and the emitter.
 *
 * Everything here is closed-form. The solver and the simulator both lean on
 * these numbers, so they live in one place to keep the two honest with each
 * other.
 */

import { type Scene, type Vec3 } from './types';

/** Solid stays this far from the glass sphere — heat and fingers. */
export const GLASS_CLEARANCE_MM = 6;
/**
 * No footprint inside this radius of the axis: the hole the lamp pokes through
 * plus its socket collar. `glassClearHeight` handles everything above it.
 */
export const SOCKET_KEEP_OUT_MM = 15;
/** Shortest top worth printing; also the floor of every piece's heightfield. */
export const MIN_PIECE_HEIGHT_MM = 1.5;
/** A piece's top stays this far below the emitter centre (build rule). */
export const LAMP_HEADROOM_MM = 8;

export const DEFAULT_LAMP_HEIGHT_MM = 40;
export const DEFAULT_GLASS_DIAMETER_MM = 45;
export const DEFAULT_EMITTER_LATERAL_MM = 8;
export const DEFAULT_EMITTER_AXIAL_MM = 4;

/** A board of the given aspect (width / height) with the lamp at its centre. */
export function defaultScene(aspect: number, boardLongSideMm = 400): Scene {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const width = a >= 1 ? boardLongSideMm : boardLongSideMm * a;
  const height = a >= 1 ? boardLongSideMm / a : boardLongSideMm;
  return {
    board: { width, height },
    lamp: {
      x: 0,
      y: 0,
      heightMm: DEFAULT_LAMP_HEIGHT_MM,
      glassDiameterMm: DEFAULT_GLASS_DIAMETER_MM,
      emitterLateralMm: DEFAULT_EMITTER_LATERAL_MM,
      emitterAxialMm: DEFAULT_EMITTER_AXIAL_MM,
    },
  };
}

/** Human-readable problems with a scene; empty when it is usable. */
export function validateScene(scene: Scene): string[] {
  const errors: string[] = [];
  const { board, lamp } = scene;
  if (!(board.width > 0 && board.height > 0)) errors.push('board must have positive size');
  if (Math.abs(lamp.x) > board.width / 2 || Math.abs(lamp.y) > board.height / 2) {
    errors.push('lamp axis must be on the board');
  }
  if (!(lamp.glassDiameterMm > 0)) errors.push('glass diameter must be positive');
  if (!(lamp.heightMm > LAMP_HEADROOM_MM + MIN_PIECE_HEIGHT_MM)) {
    errors.push(`lamp height must exceed ${String(LAMP_HEADROOM_MM + MIN_PIECE_HEIGHT_MM)} mm`);
  }
  // The keep-out sphere may dip into the board only inside the socket hole;
  // lower, and the glass itself would be at (or through) the board's surface.
  const rg = lamp.glassDiameterMm / 2 + GLASS_CLEARANCE_MM;
  const minLz = Math.sqrt(Math.max(0, rg * rg - SOCKET_KEEP_OUT_MM * SOCKET_KEEP_OUT_MM));
  if (lamp.glassDiameterMm > 0 && lamp.heightMm < minLz) {
    errors.push(
      `lamp height ${lamp.heightMm.toFixed(1)} mm puts the glass within ${String(GLASS_CLEARANCE_MM)} mm of the board — raise it to at least ${minLz.toFixed(1)} mm`,
    );
  }
  if (lamp.emitterLateralMm < 0 || lamp.emitterAxialMm < 0) {
    errors.push('emitter size cannot be negative');
  }
  if (lamp.emitterLateralMm > lamp.glassDiameterMm || lamp.emitterAxialMm > lamp.glassDiameterMm) {
    errors.push('emitter cannot be larger than the glass');
  }
  return errors;
}

/** Radius of the keep-out sphere round the emitter centre. */
export function keepOutRadius(scene: Scene): number {
  return scene.lamp.glassDiameterMm / 2 + GLASS_CLEARANCE_MM;
}

/**
 * Tallest solid allowed at radius `r` from the lamp axis such that it stays
 * ≥ 6 mm from the glass. `+∞` outside the keep-out sphere's shadow on the
 * board, `0` where even the board is too close.
 */
export function glassClearHeight(scene: Scene, r: number): number {
  const rg = keepOutRadius(scene);
  if (r >= rg) return Number.POSITIVE_INFINITY;
  return Math.max(0, scene.lamp.heightMm - Math.sqrt(rg * rg - r * r));
}

/** Global height cap of the build rules: `h ≤ Lz − 8`. */
export function maxSolidHeight(scene: Scene): number {
  return scene.lamp.heightMm - LAMP_HEADROOM_MM;
}

/** Radical inverse in `base` — the Halton sequence's building block. */
function radicalInverse(i: number, base: number): number {
  let f = 1;
  let r = 0;
  let k = i;
  while (k > 0) {
    f /= base;
    r += f * (k % base);
    k = Math.floor(k / base);
  }
  return r;
}

/**
 * `n` deterministic points spread through the emitter ellipsoid, in world mm.
 *
 * Halton points rejected to the unit ball: low-discrepancy, so 32 samples give
 * a smoother penumbra than 32 random ones, and identical on every run. A zero
 * emitter collapses to its centre — one sample is exact for a point source.
 */
export function emitterSamples(scene: Scene, n: number): Vec3[] {
  const { lamp } = scene;
  const centre = { x: lamp.x, y: lamp.y, z: lamp.heightMm };
  if ((lamp.emitterLateralMm <= 0 && lamp.emitterAxialMm <= 0) || n <= 1) return [centre];
  const out: Vec3[] = [];
  for (let i = 1; out.length < n && i < n * 100; i++) {
    const u = 2 * radicalInverse(i, 2) - 1;
    const v = 2 * radicalInverse(i, 3) - 1;
    const w = 2 * radicalInverse(i, 5) - 1;
    if (u * u + v * v + w * w > 1) continue;
    out.push({
      x: centre.x + (u * lamp.emitterLateralMm) / 2,
      y: centre.y + (v * lamp.emitterLateralMm) / 2,
      z: centre.z + (w * lamp.emitterAxialMm) / 2,
    });
  }
  return out;
}

/**
 * Width of the shadow edge cast by a rim piece at `r ≈ ρ·b` onto `b`
 * (amendment 4): the lateral term is the emitter seen through magnification
 * `1/ρ − 1`; the axial term is how far `b` moves per mm of emitter height.
 */
export function penumbraMm(scene: Scene, rho: number, b: number): number {
  const { emitterLateralMm: lat, emitterAxialMm: ax, heightMm: lz } = scene.lamp;
  return lat * (1 / rho - 1) + (ax * b * (1 - rho)) / (rho * lz);
}
