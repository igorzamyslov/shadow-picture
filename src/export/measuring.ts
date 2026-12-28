/**
 * The parts that measure the lamp: the gauge, one for every lamp, and on a wall or
 * a ceiling the ring it stands against. The app, the gauge's own download and the
 * kit all take them from here, so they are the same parts.
 */

import { type CentreRing, type MeasuringParts } from '../core/centreRing';
import { type TriangleMesh, meshBounds, translateMesh } from '../core/mesh';
import { meshToStlBinary } from '../io/stl';
import { gaugeMesh } from './gaugePart';
import { ringPartMesh } from './ringPart';

/** A part as a file, its corner on the origin as slicers like it. */
function stl(mesh: TriangleMesh, title: string): ArrayBuffer {
  const { min } = meshBounds(mesh);
  return meshToStlBinary(translateMesh(mesh, { x: -min.x, y: -min.y, z: 0 }), title);
}

export const GAUGE_FILE = 'lamp-gauge.stl';
export const ringFiles = ({ joints }: CentreRing): string[] =>
  joints.map((_, i) => `centre-ring-${String(i + 1)}.stl`);

interface PrintFile {
  readonly name: string;
  readonly content: ArrayBuffer;
  readonly mime: string;
}
const mime = 'model/stl';

export const gaugeFile = (): PrintFile => ({
  name: GAUGE_FILE,
  content: stl(gaugeMesh(), 'shadow-picture lamp gauge'),
  mime,
});

export function measuringFiles({ gauge, ring }: MeasuringParts): PrintFile[] {
  return [
    ...(gauge.ok ? [gaugeFile()] : []),
    ...(ring
      ? ringFiles(ring).map((name, i) => ({
          name,
          content: stl(ringPartMesh(ring, i), `shadow-picture centre ring part ${String(i + 1)}`),
          mime,
        }))
      : []),
  ];
}
