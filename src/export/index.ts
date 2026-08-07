/**
 * Assemble the full build kit: every file someone needs to actually make the
 * piece, from a solved `Assembly`. No archive format — bundling files into a
 * zip is the caller's job (the UI can offer them individually or zip them with
 * a browser-side library), so this just returns the flat list.
 */

import { meshToStlBinary } from '../io/stl';
import { type TriangleMesh } from '../core/mesh';
import { type Assembly } from '../core/types';
import { buildInstructions, buildManifest } from './manifest';
import { nestParts, plateMesh, type NestOptions, type PartToNest } from './plate';
import { tilePartFootprint, tilePartMesh, type TilePartOptions } from './parts';
import { drillingTemplateSvg, type TemplateOptions } from './template';

export interface ExportedFile {
  readonly name: string;
  readonly content: string | ArrayBuffer;
  readonly mime: string;
}

export interface BuildKitOptions {
  readonly nest?: NestOptions;
  readonly template?: TemplateOptions;
  readonly part?: TilePartOptions;
}

export function buildKit(assembly: Assembly, options: BuildKitOptions = {}): ExportedFile[] {
  const standoffByTileId = new Map(assembly.standoffs.map((s) => [s.tileId, s]));

  const partMeshes = new Map<number, TriangleMesh>();
  const partsToNest: PartToNest[] = [];
  for (const tile of assembly.tiles) {
    // Every tile the solver produces gets exactly one standoff; this guard is
    // defensive rather than expected, so a partial or hand-built `Assembly`
    // fails by omission instead of throwing.
    const standoff = standoffByTileId.get(tile.id);
    if (!standoff) continue;
    partMeshes.set(tile.id, tilePartMesh(tile, standoff, options.part));
    partsToNest.push({ tileId: tile.id, footprint: tilePartFootprint(tile) });
  }

  const { plates } = nestParts(partsToNest, options.nest);

  const files: ExportedFile[] = plates.map((plate, index) => ({
    name: `plate-${String(index + 1)}.stl`,
    content: meshToStlBinary(plateMesh(plate, partMeshes), `shadow-picture plate ${String(index + 1)}`),
    mime: 'model/stl',
  }));

  files.push({
    name: 'template.svg',
    content: drillingTemplateSvg(assembly, options.template),
    mime: 'image/svg+xml',
  });

  const manifest = buildManifest(assembly);
  files.push({
    name: 'assembly.json',
    content: JSON.stringify(manifest, null, 2),
    mime: 'application/json',
  });
  files.push({
    name: 'assembly.md',
    content: buildInstructions(assembly, manifest),
    mime: 'text/markdown',
  });

  return files;
}
