/**
 * What the kit asks of the printed ways to place the blocks: whether the one that
 * was chosen can be made, how the blocks lie on their plates then, and the files.
 */

import { pieceTopHeight } from '../../core/cone';
import { type TriangleMesh, translateMesh } from '../../core/mesh';
import { PLA_G_PER_MM3 } from '../../core/metrics';
import { type Bounds, bounds } from '../../core/polygon';
import { type Assembly, type Ring, type Vec2 } from '../../core/types';
import { meshToStlBinary } from '../../io/stl';
import { type Nesting, type Placement } from '../plate';
import { BaseDrawing } from './base';
import { BED_EDGE_MM, type NoPlacing, type Placing, planPlacing } from './plan';
import { StencilDrawing } from './stencil';

export { type Accuracy, type SetBy, accuracyOf } from './accuracy';
export { BaseDrawing } from './base';
export type { NoPlacing, Placing } from './plan';
export { StencilDrawing } from './stencil';
export { numberedBlock } from './undersides';

export type Drawing = BaseDrawing | StencilDrawing;

/** For the summary, the guide and `assembly.json`. */
export interface PlacingSummary {
  readonly asked: Placing;
  /** What the kit has: `paper` where the one that was asked for cannot be made. */
  readonly way: Placing;
  /** Sections of the base, or stencils; 0 for paper. */
  readonly sections: number;
  /** What it takes on top of the blocks. */
  readonly grams: number;
  /** Why it cannot be made; null when it can. */
  readonly no: NoPlacing | null;
}

export interface PlacingLayout {
  readonly summary: PlacingSummary;
  /** Null for paper. */
  readonly drawing: Drawing | null;
}

export interface PlacingOptions {
  readonly asked: Placing;
  readonly footprints: ReadonlyMap<number, Ring>;
  readonly bed: { readonly width: number; readonly depth: number };
  readonly openingMm: number;
  readonly ringHalfMm: number | null;
}

export function layoutPlacing(
  { scene, profile, pieces }: Assembly,
  { asked, footprints, bed, openingMm, ringHalfMm }: PlacingOptions,
): PlacingLayout {
  const onPaper = (no: NoPlacing | null): PlacingLayout => ({
    summary: { asked, way: 'paper', sections: 0, grams: 0, no },
    drawing: null,
  });
  if (asked === 'paper' || pieces.length === 0) return onPaper(null);
  const choice = planPlacing(asked, {
    blocks: pieces.map((p) => ({ id: p.id, ring: footprints.get(p.id) ?? p.footprint })),
    lamp: scene.lamp,
    openingMm,
    bed,
    ringHalfMm,
  });
  if (!choice.ok) return onPaper(choice.no);
  const topAt = (i: number, { x, y }: Vec2): number => {
    const piece = pieces[i];
    return piece ? pieceTopHeight(scene, profile, piece, x, y) : 0;
  };
  const drawing =
    asked === 'base' ? new BaseDrawing(choice.plan, topAt) : new StencilDrawing(choice.plan);
  return {
    summary: {
      asked,
      way: asked,
      sections: choice.plan.sections.length,
      grams: drawing.volume() * PLA_G_PER_MM3,
      no: null,
    },
    drawing,
  };
}

/** From the board to the bed for this section. */
const onBed = ({ minX, minY }: Bounds): Vec2 => ({ x: BED_EDGE_MM - minX, y: BED_EDGE_MM - minY });

/**
 * The blocks of each section on a plate of their own, as they stand in the picture:
 * on the base, or in the places they have in the stencil of the same number.
 */
export function nestSections(drawing: Drawing, nested: Nesting): Nesting {
  const { blocks } = drawing.plan.input;
  const before = new Map(nested.placements.map((p) => [p.id, p]));
  const placements = drawing.plan.sections.flatMap(({ number, blocks: ids }, s): Placement[] => {
    const offset = onBed(drawing.bedOf(s));
    return ids.flatMap((i) => {
      const block = blocks[i];
      if (!block) return [];
      const b = bounds(block.ring);
      // Only the height can still be too much: the sections fit the bed.
      const over = (before.get(block.id)?.over ?? []).filter((axis) => axis === 'height');
      return [
        {
          id: block.id,
          plate: number,
          offset,
          rotationDeg: 0,
          min: { x: b.minX + offset.x, y: b.minY + offset.y },
          max: { x: b.maxX + offset.x, y: b.maxY + offset.y },
          over,
          oversized: over.length > 0,
        },
      ];
    });
  });
  placements.sort((p, q) => p.plate - q.plate || p.id - q.id);
  return { ...nested, placements, plateCount: drawing.plan.sections.length };
}

export const sectionFile = (way: Placing, number: number): string =>
  `${way === 'base' ? 'base' : 'stencil'}-${String(number)}.stl`;

/** The sections of the base with their blocks on them, or the stencils, each where it is on the bed. */
export function sectionMeshes(
  drawing: Drawing,
  solids: ReadonlyMap<number, TriangleMesh>,
): TriangleMesh[] {
  const { sections, input } = drawing.plan;
  const inOrder = input.blocks.map(({ id }) => solids.get(id));
  return sections.map((_, s) => {
    const mesh = drawing instanceof BaseDrawing ? drawing.mesh(s, inOrder) : drawing.mesh(s);
    return translateMesh(mesh, { ...onBed(drawing.bedOf(s)), z: 0 });
  });
}

export function sectionFiles(
  drawing: Drawing,
  solids: ReadonlyMap<number, TriangleMesh>,
): { readonly name: string; readonly content: ArrayBuffer; readonly mime: string }[] {
  const { way } = drawing.plan;
  return sectionMeshes(drawing, solids).map((mesh, s) => ({
    name: sectionFile(way, s + 1),
    content: meshToStlBinary(mesh, `shadow-picture ${way} ${String(s + 1)}`),
    mime: 'model/stl',
  }));
}
