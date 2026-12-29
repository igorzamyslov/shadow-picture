/**
 * The undersides of the blocks. Under a base their lowest layers belong to the
 * plate. Beside a stencil each block has its number sunk into its underside,
 * mirrored to be read from below, and its lowest layers drawn in a little: these always
 * print wide, and would jam in the hole.
 */

import { type TriangleMesh, mergeMeshes, regionMesh } from '../../core/mesh';
import { bounds, centroid } from '../../core/polygon';
import { type Ring } from '../../core/types';
import { FIRST_LAYER_INSET_MM, OVERLAP_MM, SUNK_MM } from './layers';
import { type Field, traceField } from './field';
import { Nearest } from './nearest';
import { cellsField, labelStrokes, placeLabel } from './shapes';

/** The block from `fromMm` up: what stands on the plate, or on its own lowest layers. */
export function raisedFloor(block: TriangleMesh, fromMm: number): TriangleMesh {
  const positions = Float32Array.from(block.positions);
  for (let i = 2; i < positions.length; i += 3) if (positions[i] === 0) positions[i] = fromMm;
  return { positions, normals: block.normals };
}

/** Negative inside the outline, by the distance to its edge. */
export function insideField(ring: Ring): Field {
  const nearest = new Nearest([ring], 8);
  return (p) => nearest.two(p).first.d;
}

const TURNS = [
  0,
  Math.PI / 2,
  Math.PI / 4,
  -Math.PI / 4,
  Math.PI / 8,
  -Math.PI / 8,
  (3 * Math.PI) / 8,
  (-3 * Math.PI) / 8,
];

/** The strokes of a block's number on its underside; none on a block too small for one. */
export function undersideNumber(id: number, ring: Ring): Ring[] {
  const inside = insideField(ring);
  const b = bounds(ring);
  const side = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const label = placeLabel(String(id), [9, 7, 5.5, 4.5, 3.6], inside, b, {
    toward: centroid(ring),
    stepMm: Math.max(0.5, side / 40),
    marginMm: 0.8,
    turns: TURNS,
  });
  return label ? labelStrokes(label, true).flat() : [];
}

export function numberedBlock(id: number, ring: Ring, block: TriangleMesh): TriangleMesh {
  const inside = insideField(ring);
  const marks = cellsField(undersideNumber(id, ring));
  const b = bounds(ring);
  const floor = traceField((p) => Math.max(inside(p) + FIRST_LAYER_INSET_MM, -marks(p)), b, 0.25);
  return mergeMeshes([regionMesh(floor, 0, SUNK_MM + OVERLAP_MM), raisedFloor(block, SUNK_MM)]);
}
