/**
 * `assembly.json`: everything about the kit in machine-readable form, raw
 * solver diagnostics included. The guide says the same in plain words.
 */

import { bounds, centroid } from '../core/polygon';
import { type Assembly, type PieceRole, type Ring, type Vec2 } from '../core/types';
import { type MeasuringParts } from '../core/centreRing';
import { type OrientationMark } from './parts';
import { type BlockPlacement, type PolarPosition } from './placement';
import { type PlacingSummary } from './placing';
import { type Nesting } from './plate';
import { type KitProblem } from './problems';
import { type Mounting } from './template';

export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** Deep copy with non-finite numbers as `null`, so the manifest survives JSON. */
export function toJson(value: unknown): Json {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((v: unknown) => toJson(v));
  if (ArrayBuffer.isView(value))
    return Array.from(value as unknown as ArrayLike<number>, (v) => toJson(v));
  if (typeof value === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = toJson(v);
    return out;
  }
  return null;
}

export interface ManifestPiece {
  readonly id: number;
  readonly role: PieceRole;
  /** Board footprint as designed (world mm, CCW). The printed part adds the groove. */
  readonly footprint: Ring;
  readonly centroid: Vec2;
  /** Footprint bounding-box size, mm. */
  readonly size: { readonly x: number; readonly y: number };
  readonly maxHeightMm: number;
  /** About, with 3 walls and 15 % infill. */
  readonly massGrams: number;
  readonly plate: number;
  /** World → bed translation; the part is not rotated (`rotationDeg` 0). */
  readonly plateOffset: Vec2;
  /** Footprint centroid on the bed, mm from the bed's front-left corner. */
  readonly platePosition: Vec2;
  readonly rotationDeg: 0;
  readonly oversized: boolean;
  /** False when no wall could hold the orientation groove. */
  readonly groove: boolean;
  /** Orientation groove (and template tick) position, world mm; null if none. */
  readonly orientationMark: Vec2 | null;
  /** The two points of the placement table; angles in degrees clockwise from up. */
  readonly placement: Omit<BlockPlacement, 'block'> | null;
}

export interface KitManifest {
  readonly format: 'shadow-picture-kit';
  readonly version: 1;
  readonly units: 'mm';
  readonly mode: Assembly['mode'];
  readonly clusterSize: number;
  /** Shuffle the layout came from; null when the caller did not say. */
  readonly seed: number | null;
  /** The app's settings, as given; null when the caller did not say. */
  readonly settings: Json;
  /** Whatever else the assembly records about its solve. */
  readonly solve: Json;
  readonly scene: Json;
  /** On `surface` the lamp hole is the room kept free for the fitting. */
  readonly mounting: Mounting;
  readonly lampHole: { readonly x: number; readonly y: number; readonly diameterMm: number };
  /** How the lamp gauge in the kit stands for this light, and the line to read; null when the light is out of its reach. */
  readonly gauge: { readonly way: 'low' | 'tall'; readonly windowHeightMm: number } | null;
  /** The centre ring: half its side and the radius of its rim; null without one. */
  readonly centreRing: { readonly halfMm: number; readonly rimMm: number } | null;
  readonly bed: Nesting['bed'];
  /** Plates with blocks on them; on a base, its sections. */
  readonly plates: number;
  /** How the blocks get to their places, and what that takes. */
  readonly placing: PlacingSummary;
  /** The kit has a `project.json` the app can open. */
  readonly hasProject: boolean;
  readonly problems: readonly KitProblem[];
  readonly pieces: readonly ManifestPiece[];
  readonly metrics: Json;
  readonly report: Json;
}

export interface ManifestInput {
  readonly assembly: Assembly;
  readonly nesting: Nesting;
  readonly marks: ReadonlyMap<number, OrientationMark | null>;
  readonly holderDiameterMm: number;
  readonly measuring: MeasuringParts;
  /** Tallest point of each block, mm. */
  readonly heights: ReadonlyMap<number, number>;
  readonly grams: ReadonlyMap<number, number>;
  readonly mounting: Mounting;
  readonly placement: readonly BlockPlacement[];
  readonly problems: readonly KitProblem[];
  readonly placing: PlacingSummary;
  readonly project?: { readonly settings: unknown; readonly seed: number };
}

/** Parts of an assembly that have their own place in the manifest, or are rasters. */
const NOT_SOLVE_RECORD: ReadonlySet<string> = new Set([
  'scene',
  'pieces',
  'mode',
  'clusterSize',
  'metrics',
  'report',
  'profile',
  'shadow',
]);

/**
 * Every other field of the assembly, so an option the solver starts recording
 * reaches the kit without a change here.
 */
function solveRecord(assembly: Assembly): Json {
  return toJson(
    Object.fromEntries(Object.entries(assembly).filter(([k]) => !NOT_SOLVE_RECORD.has(k))),
  );
}

const round = (v: number, d = 3): number => Number(v.toFixed(d));
const roundPolar = (p: PolarPosition): PolarPosition => ({
  angleDeg: round(p.angleDeg) % 360,
  distanceMm: round(p.distanceMm, 2),
});

export function buildManifest(input: ManifestInput): KitManifest {
  const { assembly, nesting, marks, holderDiameterMm, measuring, project } = input;
  const { scene } = assembly;
  const placement = new Map(nesting.placements.map((p) => [p.id, p]));
  const table = new Map(input.placement.map((r) => [r.block, r]));
  const pieces = assembly.pieces.map((piece): ManifestPiece => {
    const p = placement.get(piece.id);
    const c = centroid(piece.footprint);
    const bb = bounds(piece.footprint);
    const mark = marks.get(piece.id) ?? null;
    const spot = table.get(piece.id);
    const offset = p?.offset ?? { x: 0, y: 0 };
    return {
      id: piece.id,
      role: piece.role,
      footprint: piece.footprint.map((q) => ({ x: round(q.x, 4), y: round(q.y, 4) })),
      centroid: { x: round(c.x), y: round(c.y) },
      size: { x: round(bb.maxX - bb.minX, 2), y: round(bb.maxY - bb.minY, 2) },
      massGrams: round(input.grams.get(piece.id) ?? 0, 1),
      maxHeightMm: round(input.heights.get(piece.id) ?? 0, 2),
      plate: p?.plate ?? 0,
      plateOffset: { x: round(offset.x), y: round(offset.y) },
      platePosition: { x: round(c.x + offset.x, 1), y: round(c.y + offset.y, 1) },
      rotationDeg: 0,
      oversized: p?.oversized ?? false,
      groove: mark !== null,
      orientationMark: mark ? { x: round(mark.point.x), y: round(mark.point.y) } : null,
      placement: spot
        ? { point: spot.point, at: roundPolar(spot.at), farCorner: roundPolar(spot.farCorner) }
        : null,
    };
  });
  const { gauge, ring } = measuring;
  return {
    format: 'shadow-picture-kit',
    version: 1,
    units: 'mm',
    mode: assembly.mode,
    clusterSize: assembly.clusterSize,
    seed: project?.seed ?? null,
    settings: toJson(project?.settings),
    solve: solveRecord(assembly),
    scene: toJson(scene),
    mounting: input.mounting,
    lampHole: { x: scene.lamp.x, y: scene.lamp.y, diameterMm: holderDiameterMm },
    gauge: gauge.ok ? { way: gauge.plan.way.name, windowHeightMm: gauge.plan.line.highMm } : null,
    centreRing: ring ? { halfMm: ring.halfMm, rimMm: round(ring.rimMm) } : null,
    bed: nesting.bed,
    plates: nesting.plateCount,
    placing: { ...input.placing, grams: round(input.placing.grams, 1) },
    hasProject: project !== undefined,
    problems: input.problems,
    pieces,
    metrics: toJson(assembly.metrics),
    report: toJson(assembly.report),
  };
}
