/**
 * The build kit: every file someone needs to make the piece from a solved
 * `Assembly`. Returned as a flat list — bundling is the caller's business
 * (no zip dependency here).
 */

import { type TriangleMesh, translateMesh } from '../core/mesh';
import { type Assembly, type Ring } from '../core/types';
import { meshToStlBinary } from '../io/stl';
import { GNOMON_FOOT_LENGTH_MM, type GnomonOptions, gnomonMesh, gnomonSpec } from './gnomon';
import { type KitManifest, buildInstructions, buildManifest } from './manifest';
import { type OrientationMark, type PartOptions, orientationMark, partMesh, printedFootprint } from './parts';
import { type NestOptions, type Nesting, nestParts, plateMesh } from './plate';
import { DEFAULT_HOLDER_DIAMETER_MM, chooseGnomonAngle, plateMapSvg, templateSvg } from './template';

export interface ExportedFile {
  readonly name: string;
  readonly content: string | ArrayBuffer;
  readonly mime: string;
}

export interface BuildKitOptions {
  /** Print bed and spacing. */
  readonly bed?: NestOptions;
  /** Orientation groove and top sampling. */
  readonly part?: PartOptions;
  /** Lamp hole diameter, mm (the holder's outside). Default 30 (E14). */
  readonly holderDiameterMm?: number;
  readonly gnomon?: GnomonOptions;
  /** Blank border round the board on the template, mm. */
  readonly templateMarginMm?: number;
}

export interface KitPlan {
  readonly nesting: Nesting;
  readonly manifest: KitManifest;
  /** Per piece: the part's solid in world coordinates (groove cut). */
  readonly meshes: ReadonlyMap<number, TriangleMesh>;
  readonly footprints: ReadonlyMap<number, Ring>;
  readonly gnomonAngle: number;
}

/** Everything `buildKit` derives, before serialising; useful for previews and tests. */
export function planKit(assembly: Assembly, options: BuildKitOptions = {}): KitPlan {
  const { scene, profile } = assembly;
  const part = options.part ?? {};
  const meshes = new Map<number, TriangleMesh>();
  const footprints = new Map<number, Ring>();
  const marks = new Map<number, OrientationMark | null>();
  for (const piece of assembly.pieces) {
    footprints.set(piece.id, printedFootprint(scene, piece, part));
    meshes.set(piece.id, partMesh(scene, profile, piece, part));
    marks.set(piece.id, part.notch === false ? null : orientationMark(scene, piece, part));
  }
  const nesting = nestParts(
    assembly.pieces.map((p) => ({ id: p.id, footprint: footprints.get(p.id) ?? p.footprint })),
    options.bed,
  );
  const spec = gnomonSpec(options.gnomon);
  const gnomonAngle = chooseGnomonAngle(assembly, spec);
  const manifest = buildManifest({
    assembly,
    nesting,
    marks,
    holderDiameterMm: options.holderDiameterMm ?? DEFAULT_HOLDER_DIAMETER_MM,
    gnomon: { spec, angle: gnomonAngle },
  });
  return { nesting, manifest, meshes, footprints, gnomonAngle };
}

export function buildKit(assembly: Assembly, options: BuildKitOptions = {}): ExportedFile[] {
  const plan = planKit(assembly, options);
  const { nesting, manifest } = plan;
  const files: ExportedFile[] = [];
  for (let plate = 1; plate <= nesting.plateCount; plate++) {
    const ids = nesting.placements.filter((p) => p.plate === plate).map((p) => String(p.id));
    files.push({
      name: `plate-${String(plate)}.stl`,
      content: meshToStlBinary(plateMesh(nesting, plate, plan.meshes), `shadow-picture plate ${String(plate)}: ${ids.join(',')}`),
      mime: 'model/stl',
    });
    files.push({
      name: `plate-${String(plate)}.svg`,
      content: plateMapSvg(nesting, plate, plan.footprints),
      mime: 'image/svg+xml',
    });
  }
  const spec = gnomonSpec(options.gnomon);
  files.push({
    name: 'template.svg',
    content: templateSvg(
      assembly,
      { spec, angle: plan.gnomonAngle },
      {
        holderDiameterMm: manifest.lampHole.diameterMm,
        ...(options.templateMarginMm !== undefined ? { marginMm: options.templateMarginMm } : {}),
        ...(options.part ? { part: options.part } : {}),
      },
    ),
    mime: 'image/svg+xml',
  });
  files.push({
    name: 'gnomon.stl',
    // Foot centred on the origin, for the slicer; the frame is in gnomon.ts.
    content: meshToStlBinary(
      translateMesh(gnomonMesh(spec), { x: -(spec.radiusMm - GNOMON_FOOT_LENGTH_MM / 2), y: 0, z: 0 }), `shadow-picture gnomon h=${String(spec.heightMm)} r=${String(spec.radiusMm)}`),
    mime: 'model/stl',
  });
  files.push({ name: 'assembly.json', content: JSON.stringify(manifest, null, 2), mime: 'application/json' });
  files.push({ name: 'assembly.md', content: buildInstructions(assembly, manifest), mime: 'text/markdown' });
  return files;
}

export type { GnomonOptions } from './gnomon';
export type { KitManifest, ManifestPiece } from './manifest';
export type { PartOptions } from './parts';
export type { NestOptions, Nesting, Placement } from './plate';
