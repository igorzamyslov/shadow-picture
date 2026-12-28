/**
 * The parts that measure the lamp for one design: the gauge, and on a wall or a
 * ceiling the ring it stands against. The app, the gauge's own download and the
 * kit all take them from here, so they are the same parts.
 */

import { type MeasuringParts } from '../core/centreRing';
import { type TriangleMesh, meshBounds, translateMesh } from '../core/mesh';
import { meshToStlBinary } from '../io/stl';
import { gaugeMesh } from './gaugePart';
import { ringHalfMesh } from './ringPart';

/** A part as a file, its corner on the origin as slicers like it. */
function stl(mesh: TriangleMesh, title: string): ArrayBuffer {
  const { min } = meshBounds(mesh);
  return meshToStlBinary(translateMesh(mesh, { x: -min.x, y: -min.y, z: 0 }), title);
}

export const GAUGE_FILE = 'lamp-gauge.stl';
export const RING_FILES = ['centre-ring-1.stl', 'centre-ring-2.stl'] as const;

export function measuringFiles({ gauge, ring }: MeasuringParts): {
  readonly name: string;
  readonly content: ArrayBuffer;
  readonly mime: string;
}[] {
  const mime = 'model/stl';
  return [
    ...(gauge.ok
      ? [
          {
            name: GAUGE_FILE,
            content: stl(
              gaugeMesh(gauge.plan),
              `shadow-picture lamp gauge size ${String(gauge.plan.size.number)}`,
            ),
            mime,
          },
        ]
      : []),
    ...(ring
      ? RING_FILES.map((name, i) => ({
          name,
          content: stl(
            ringHalfMesh(ring, i === 0 ? 1 : 2),
            `shadow-picture centre ring half ${String(i + 1)}`,
          ),
          mime,
        }))
      : []),
  ];
}
