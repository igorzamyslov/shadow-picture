/** What the guide tells about the kit: its blocks as printed, the lamp and the printer. */

import { type Assembly } from '../core/types';
import { type OrientationMark } from './parts';
import { type PlacingSummary } from './placing';
import { type Nesting } from './plate';

export interface ManifestPiece {
  readonly id: number;
  readonly maxHeightMm: number;
  /** About, with 3 walls and 15 % infill. */
  readonly massGrams: number;
  readonly plate: number;
  /** False when no wall could hold the orientation groove. */
  readonly groove: boolean;
}

export interface KitManifest {
  /** The middle of the lamp and the room kept free for its fitting: on a board, the hole. */
  readonly lampHole: { readonly x: number; readonly y: number; readonly diameterMm: number };
  readonly bed: Nesting['bed'];
  /** Plates with blocks on them; on a base, its sections. */
  readonly plates: number;
  /** How the blocks get to their places, and what that takes. */
  readonly placing: PlacingSummary;
  /** The kit has a `project.json` the app can open. */
  readonly hasProject: boolean;
  readonly pieces: readonly ManifestPiece[];
}

export interface ManifestInput {
  readonly assembly: Assembly;
  readonly nesting: Nesting;
  readonly marks: ReadonlyMap<number, OrientationMark | null>;
  readonly holderDiameterMm: number;
  /** Tallest point of each block, mm. */
  readonly heights: ReadonlyMap<number, number>;
  readonly grams: ReadonlyMap<number, number>;
  readonly placing: PlacingSummary;
  readonly hasProject: boolean;
}

export function buildManifest(input: ManifestInput): KitManifest {
  const { assembly, nesting, marks, heights, grams, holderDiameterMm } = input;
  const { lamp } = assembly.scene;
  const plates = new Map(nesting.placements.map((p) => [p.id, p.plate]));
  return {
    lampHole: { x: lamp.x, y: lamp.y, diameterMm: holderDiameterMm },
    bed: nesting.bed,
    plates: nesting.plateCount,
    placing: input.placing,
    hasProject: input.hasProject,
    pieces: assembly.pieces.map(({ id }) => ({
      id,
      massGrams: grams.get(id) ?? 0,
      maxHeightMm: heights.get(id) ?? 0,
      plate: plates.get(id) ?? 0,
      groove: (marks.get(id) ?? null) !== null,
    })),
  };
}
