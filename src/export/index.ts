/**
 * The build kit: every file someone needs to make the piece from a solved
 * `Assembly`. Returned as a flat list; bundling is the caller's business
 * (no zip dependency here).
 */

import { pieceMaxHeight } from '../core/cone';
import { type TriangleMesh } from '../core/mesh';
import { type Assembly, type Ring, type Scene } from '../core/types';
import { meshToStlBinary } from '../io/stl';
import { type Group, templateDrawing } from './drawing';
import { gaugeSheetHtml } from './gaugeSheet';
import { guide } from './guide';
import { type KitManifest, buildManifest } from './manifest';
import { type MeasuringBed, type MeasuringParts, measuringParts } from '../core/centreRing';
import { measuringFiles } from './measuring';
import {
  type OrientationMark,
  type PartOptions,
  orientationMark,
  partMesh,
  printedFootprint,
} from './parts';
import { type BlockPlacement, placementCsv, placementTable, referencePoints } from './placement';
import { type NestOptions, type Nesting, nestParts, plateMesh } from './plate';
import { type KitProblem, nestingProblems } from './problems';
import {
  DEFAULT_HOLDER_DIAMETER_MM,
  type Mounting,
  type PlateMarks,
  plateMapSvg,
  templateSvg,
} from './template';
import { type Paper, type TileLayout, layoutTiles, templatePdf } from './tiles';
import { blockGrams } from './weights';

export interface ExportedFile {
  readonly name: string;
  readonly content: string | ArrayBuffer;
  readonly mime: string;
}

/** What the app needs to open the kit again. Opaque here, except for the seed. */
export interface KitProject {
  readonly settings: unknown;
  readonly seed: number;
  /** Data URLs. */
  readonly pictures: { readonly target: string; readonly silhouette?: string };
}

export interface BuildKitOptions {
  /** Printer: `{ widthMm, depthMm, heightMm, spacingMm }`. Default 220 × 220 × 250. */
  readonly bed?: NestOptions;
  /** Pages of `template.pdf`. Default A4. */
  readonly paper?: Paper;
  /** Written to the kit as `project.json`; without it the kit has none. */
  readonly project?: KitProject;
  /** Sampling pitch of the blocks' tops, mm. Default `PRINT_PITCH_MM` (1). */
  readonly meshPitchMm?: number;
  /** Orientation groove. */
  readonly part?: PartOptions;
  /** What the blocks are fixed to. Default a board with a hole. */
  readonly mounting?: Mounting;
  /** Lamp hole diameter, or the fitting's on a wall or ceiling, mm. Default 30 (E14). */
  readonly holderDiameterMm?: number;
  /** Blank border round the board on `template.svg`, mm. */
  readonly templateMarginMm?: number;
}

/** What the kit will be, cheap enough to show before the download. */
export interface KitSummary {
  readonly blocks: number;
  readonly plates: number;
  readonly bedMm: { readonly width: number; readonly depth: number; readonly height: number };
  readonly filamentGrams: number;
  readonly paper: Paper;
  /** Pages of `template.pdf`, its overview page included. */
  readonly templatePages: number;
  readonly problems: readonly KitProblem[];
}

interface KitLayout {
  readonly nesting: Nesting;
  readonly manifest: KitManifest;
  readonly footprints: ReadonlyMap<number, Ring>;
  readonly marks: ReadonlyMap<number, OrientationMark | null>;
  readonly measuring: MeasuringParts;
  readonly placement: readonly BlockPlacement[];
  readonly drawing: readonly Group[];
  readonly tiles: TileLayout;
  readonly problems: readonly KitProblem[];
  readonly summary: KitSummary;
}

export interface KitPlan extends KitLayout {
  /** Per piece: the part's solid in world coordinates (groove cut). */
  readonly meshes: ReadonlyMap<number, TriangleMesh>;
}

export interface Kit {
  readonly files: readonly ExportedFile[];
  readonly summary: KitSummary;
}

function partOptions(options: BuildKitOptions): PartOptions {
  return {
    ...options.part,
    ...(options.meshPitchMm !== undefined ? { pitchMm: options.meshPitchMm } : {}),
  };
}

/** Everything but the meshes, which take nearly all of the time. */
function layoutKit(assembly: Assembly, options: BuildKitOptions): KitLayout {
  const { scene, profile } = assembly;
  const part = partOptions(options);
  const footprints = new Map<number, Ring>();
  const marks = new Map<number, OrientationMark | null>();
  const heights = new Map<number, number>();
  for (const piece of assembly.pieces) {
    footprints.set(piece.id, printedFootprint(scene, piece, part));
    marks.set(piece.id, part.notch === false ? null : orientationMark(scene, piece, part));
    heights.set(piece.id, pieceMaxHeight(scene, profile, piece));
  }
  const nesting = nestParts(
    assembly.pieces.map((p) => ({
      id: p.id,
      footprint: footprints.get(p.id) ?? p.footprint,
      heightMm: heights.get(p.id) ?? 0,
    })),
    options.bed,
  );
  const problems = nestingProblems(nesting, heights);
  const placement = placementTable(assembly, marks);
  const holderDiameterMm = options.holderDiameterMm ?? DEFAULT_HOLDER_DIAMETER_MM;
  const mounting = options.mounting ?? 'board';
  const measuring = measuringParts(scene, mounting, holderDiameterMm, nesting.bed);
  const drawing = templateDrawing({
    assembly,
    footprints,
    marks,
    ring: measuring.ring,
    holderDiameterMm,
    mounting,
    flagNoGroove: part.notch !== false,
  });
  const tiles = layoutTiles(assembly, drawing, options.paper ?? 'a4', mounting);
  const manifest = buildManifest({
    assembly,
    nesting,
    marks,
    heights,
    grams: blockGrams(assembly),
    mounting,
    placement,
    problems,
    holderDiameterMm,
    measuring,
    ...(options.project ? { project: options.project } : {}),
  });
  const { width, depth, height } = nesting.bed;
  return {
    nesting,
    manifest,
    footprints,
    marks,
    measuring,
    placement,
    drawing,
    tiles,
    problems,
    summary: {
      blocks: assembly.pieces.length,
      plates: nesting.plateCount,
      bedMm: { width, depth, height },
      filamentGrams: assembly.metrics.filamentGrams,
      paper: tiles.paper,
      templatePages: tiles.pageCount,
      problems,
    },
  };
}

/** The kit's plates, pages and problems without building it (no meshes). */
export function summariseKit(assembly: Assembly, options: BuildKitOptions = {}): KitSummary {
  return layoutKit(assembly, options).summary;
}

/** Everything `makeKit` derives, before serialising; useful for previews and tests. */
export function planKit(assembly: Assembly, options: BuildKitOptions = {}): KitPlan {
  const part = partOptions(options);
  const meshes = new Map<number, TriangleMesh>();
  for (const piece of assembly.pieces) {
    meshes.set(piece.id, partMesh(assembly.scene, assembly.profile, piece, part));
  }
  return { ...layoutKit(assembly, options), meshes };
}

/** The kit's files, with the problems the app should show beside them. */
export function makeKit(assembly: Assembly, options: BuildKitOptions = {}): Kit {
  const plan = planKit(assembly, options);
  const { nesting, manifest, drawing, tiles } = plan;
  const { scene } = assembly;
  const { ring } = plan.measuring;
  const points = new Map(
    assembly.pieces.map((piece) => [
      piece.id,
      referencePoints(scene, piece.footprint, plan.marks.get(piece.id) ?? null),
    ]),
  );
  const marksOf = (id: number): PlateMarks =>
    points.get(id) ?? { at: { x: 0, y: 0 }, farCorner: { x: 0, y: 0 } };
  const byId = new Map(manifest.pieces.map((p) => [p.id, p]));
  const words = guide({
    assembly,
    manifest,
    placement: plan.placement,
    problems: plan.problems,
    layout: tiles,
    blocks: assembly.pieces.map((p) => ({
      id: p.id,
      ring: plan.footprints.get(p.id) ?? p.footprint,
      ...marksOf(p.id),
    })),
    measuring: plan.measuring,
  });
  const files: ExportedFile[] = [
    { name: 'guide.html', content: words.html, mime: 'text/html' },
    { name: 'guide.md', content: words.markdown, mime: 'text/markdown' },
    ...measuringFiles(plan.measuring),
  ];
  for (let plate = 1; plate <= nesting.plateCount; plate++) {
    const ids = nesting.placements.filter((p) => p.plate === plate).map((p) => String(p.id));
    files.push({
      name: `plate-${String(plate)}.stl`,
      content: meshToStlBinary(
        plateMesh(nesting, plate, plan.meshes),
        `shadow-picture plate ${String(plate)}: ${ids.join(',')}`,
      ),
      mime: 'model/stl',
    });
    files.push({
      name: `plate-${String(plate)}.svg`,
      content: plateMapSvg(nesting, plate, plan.footprints, points),
      mime: 'image/svg+xml',
    });
  }
  files.push(
    {
      name: 'template.pdf',
      content: templatePdf(assembly, drawing, tiles),
      mime: 'application/pdf',
    },
    {
      name: 'template.svg',
      content: templateSvg(scene, drawing, options.templateMarginMm, manifest.mounting),
      mime: 'image/svg+xml',
    },
    {
      name: 'placement.csv',
      content: placementCsv(
        plan.placement,
        (id) => ({
          plate: byId.get(id)?.plate ?? 0,
          grams: byId.get(id)?.massGrams ?? 0,
        }),
        ring?.rimMm,
      ),
      mime: 'text/csv',
    },
    {
      name: 'assembly.json',
      content: JSON.stringify(manifest, null, 2),
      mime: 'application/json',
    },
  );
  if (options.project) {
    files.push({
      name: 'project.json',
      content: JSON.stringify(options.project, null, 2),
      mime: 'application/json',
    });
  }
  return { files, summary: plan.summary };
}

/**
 * The gauge by itself with the page that says how to use it, to measure a lamp
 * before there is a kit. Empty when no gauge can be made for this lamp.
 */
export function gaugeKit(
  scene: Scene,
  mounting: Mounting,
  fittingMm: number,
  bed: MeasuringBed,
): ExportedFile[] {
  const { gauge } = measuringParts(scene, mounting, fittingMm, bed);
  if (!gauge.ok) return [];
  return [
    ...measuringFiles({ gauge, ring: null }),
    {
      name: 'lamp-gauge.html',
      content: gaugeSheetHtml(gauge.plan, scene.lamp.heightMm, mounting),
      mime: 'text/html',
    },
  ];
}

/** Just the files; `makeKit` also returns the summary and the problems. */
export function buildKit(assembly: Assembly, options: BuildKitOptions = {}): ExportedFile[] {
  return [...makeKit(assembly, options).files];
}

export type { KitManifest, ManifestPiece } from './manifest';
export type { PartOptions } from './parts';
export type { BlockPlacement } from './placement';
export type { NestOptions, Nesting, Placement } from './plate';
export type { BlockTooBig, KitProblem } from './problems';
export type { Mounting } from './template';
export type { Paper } from './tiles';
