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
 * No footprint inside this radius of the axis, unless the scene says otherwise
 * (`lamp.socketRadiusMm`): the hole the lamp pokes through plus its socket
 * collar. `glassClearHeight` handles everything above it.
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

/** A way a scene cannot be built, with the numbers a one-click fix needs. */
export type SceneProblem =
  | { readonly code: 'board-size' }
  /** The nearest point that is on the board. */
  | { readonly code: 'lamp-off-board'; readonly x: number; readonly y: number }
  | { readonly code: 'glass-size' }
  /**
   * The lamp's height is under what the glass, the lowest block and the glow
   * need. `minHeightMm` passes; so does `maxGlassMm` at the given height, when
   * a smaller glass can answer it at all.
   */
  | { readonly code: 'lamp-too-low'; readonly minHeightMm: number; readonly maxGlassMm?: number }
  | { readonly code: 'glow-negative' }
  /** The glow cannot be larger than the glass round it. */
  | { readonly code: 'glow-too-big'; readonly maxMm: number };

/**
 * Lowest emitter height that leaves room for a block: the tallest block needs
 * its headroom, the lowest one (h_min, standing at the socket's edge) needs
 * its clearance to the glass, and the glow must not dip into the board. The
 * h_min term matters: without it the glass itself just cleared the board, and
 * every block by the socket stood up to 1.5 mm inside the clearance.
 */
export function minLampHeight(
  glassDiameterMm: number,
  emitterAxialMm: number,
  socketMm = SOCKET_KEEP_OUT_MM,
): number {
  const rg = glassDiameterMm / 2 + GLASS_CLEARANCE_MM;
  const overGlass = Math.sqrt(Math.max(0, rg * rg - socketMm * socketMm));
  return MIN_PIECE_HEIGHT_MM + Math.max(LAMP_HEADROOM_MM, overGlass, emitterAxialMm / 2);
}

/** Largest glass (whole mm) that passes at this lamp height, or 0. */
function maxGlass(heightMm: number, emitterAxialMm: number, socketMm: number): number {
  const dz = heightMm - MIN_PIECE_HEIGHT_MM;
  if (dz < LAMP_HEADROOM_MM || dz < emitterAxialMm / 2) return 0;
  return Math.max(0, Math.floor(2 * (Math.hypot(dz, socketMm) - GLASS_CLEARANCE_MM) + 1e-9));
}

/** Everything that stops a scene from being solved; empty when it is usable. */
export function sceneProblems(scene: Scene): SceneProblem[] {
  const out: SceneProblem[] = [];
  const { board, lamp } = scene;
  const boardOk =
    board.width > 0 &&
    board.height > 0 &&
    Number.isFinite(board.width) &&
    Number.isFinite(board.height);
  if (!boardOk) out.push({ code: 'board-size' });
  else if (!(Math.abs(lamp.x) <= board.width / 2 && Math.abs(lamp.y) <= board.height / 2)) {
    const clamp = (v: number, half: number): number =>
      Number.isFinite(v) ? Math.min(half, Math.max(-half, v)) : 0;
    out.push({
      code: 'lamp-off-board',
      x: clamp(lamp.x, board.width / 2),
      y: clamp(lamp.y, board.height / 2),
    });
  }
  const glassOk = lamp.glassDiameterMm > 0 && Number.isFinite(lamp.glassDiameterMm);
  if (!glassOk) out.push({ code: 'glass-size' });
  const glowOk = lamp.emitterLateralMm >= 0 && lamp.emitterAxialMm >= 0;
  if (!glowOk) out.push({ code: 'glow-negative' });
  if (glassOk) {
    if (
      lamp.emitterLateralMm > lamp.glassDiameterMm ||
      lamp.emitterAxialMm > lamp.glassDiameterMm
    ) {
      out.push({ code: 'glow-too-big', maxMm: lamp.glassDiameterMm });
    }
    // A glow already reported as too big must not also raise the height asked for.
    const axial = glowOk ? Math.min(lamp.emitterAxialMm, lamp.glassDiameterMm) : 0;
    const min = minLampHeight(lamp.glassDiameterMm, axial, socketRadius(scene));
    if (!(lamp.heightMm >= min && Number.isFinite(lamp.heightMm))) {
      const glass = maxGlass(lamp.heightMm, axial, socketRadius(scene));
      out.push({
        code: 'lamp-too-low',
        // Whole millimetres: what a person can measure, and never under `min`.
        minHeightMm: Math.ceil(min),
        ...(glass >= axial && glass > 0 ? { maxGlassMm: glass } : {}),
      });
    }
  }
  return out;
}

/** Human-readable problems with a scene; empty when it is usable. */
export function validateScene(scene: Scene): string[] {
  return sceneProblems(scene).map((p) => {
    switch (p.code) {
      case 'board-size':
        return 'board must have positive size';
      case 'lamp-off-board':
        return 'lamp axis must be on the board';
      case 'glass-size':
        return 'glass diameter must be positive';
      case 'lamp-too-low':
        return `lamp height ${scene.lamp.heightMm.toFixed(1)} mm leaves no room under the glass — raise it to at least ${String(p.minHeightMm)} mm`;
      case 'glow-negative':
        return 'emitter size cannot be negative';
      case 'glow-too-big':
        return 'emitter cannot be larger than the glass';
    }
  });
}

/** Radius round the lamp axis that no footprint may enter. */
export function socketRadius(scene: Scene): number {
  return scene.lamp.socketRadiusMm ?? SOCKET_KEEP_OUT_MM;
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
