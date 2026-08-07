/**
 * The parametric description of a build: everything needed to reproduce or
 * audit an assembly without re-running the solver, plus the human-readable
 * build guide derived from it.
 */

import { area as ringArea } from '../core/polygon';
import { type Assembly, type AssemblyMetrics, type Bulb, type Ring, type Vec2, type WallExtents } from '../core/types';

export interface ManifestScene {
  readonly wall: WallExtents;
  readonly bulb: Bulb;
  readonly frameDepth: number;
}

export interface ManifestPiece {
  readonly id: number;
  readonly top: number;
  readonly taper: number;
  readonly lean: Vec2;
  readonly topMagnification: number;
  readonly decorative: boolean;
  readonly baseAreaMm2: number;
  readonly base: Ring;
}

/** A plain, JSON-serialisable snapshot of an `Assembly`. */
export interface AssemblyManifest {
  readonly scene: ManifestScene;
  readonly pieces: readonly ManifestPiece[];
  readonly metrics: AssemblyMetrics;
}

export function buildManifest(assembly: Assembly): AssemblyManifest {
  return {
    scene: {
      wall: assembly.scene.wall,
      bulb: assembly.scene.bulb,
      frameDepth: assembly.scene.frameDepth,
    },
    pieces: assembly.pieces.map((piece) => ({
      id: piece.id,
      top: piece.top,
      taper: piece.taper,
      lean: piece.lean,
      topMagnification: piece.topMagnification,
      decorative: piece.decorative,
      baseAreaMm2: ringArea(piece.base),
      base: piece.base,
    })),
    metrics: assembly.metrics,
  };
}

function fmt(n: number): string {
  return n.toFixed(1);
}

/** Ordered, numbered Markdown build guide. */
export function buildInstructions(assembly: Assembly, manifest: AssemblyManifest): string {
  const { scene, metrics } = assembly;
  const bulbDiameter = scene.bulb.radius * 2;
  // `filamentMm3` is what a slicer actually extrudes — walls plus sparse
  // infill — not the enclosed solid volume, which runs 3-5x higher and would
  // make every result look unaffordable.
  const filamentCm3 = metrics.filamentMm3 / 1000;

  const lines: string[] = [
    '# Build guide',
    '',
    '## Bill of materials',
    '',
    `- Backboard: ${fmt(scene.wall.width)} x ${fmt(scene.wall.height)} mm, with at least ${fmt(scene.frameDepth)} mm clear in front of it`,
    `- Bulb: ${fmt(bulbDiameter)} mm diameter, mounted with its centre exactly ${fmt(scene.bulb.center.z)} mm in front of the board, on the axis at (${fmt(scene.bulb.center.x)}, ${fmt(scene.bulb.center.y)})`,
    `- ${String(manifest.pieces.length)} pieces, glued directly to the board — approximately ${fmt(filamentCm3)} cm³ of filament in total`,
    '',
    '## Assembly',
    '',
    '1. Print every plate (`plate-1.stl`, `plate-2.stl`, ...). Each piece prints sitting on its own base, so no supports are needed unless a piece is flagged with a steep lean.',
    '2. Print `template.svg` at 100% scale — do not let the printer "fit to page".',
    '3. Measure the template\'s 100 mm scale bar before cutting anything; reprint at the correct scale if it does not measure exactly 100 mm.',
    "4. Tape the template to the backboard, aligned to the board's edges via the registration rectangle.",
    '5. Glue each piece onto its own outline on the template, in ascending id order.',
    `6. Mount the bulb on the marked axis, centred exactly ${fmt(scene.bulb.center.z)} mm in front of the board.`,
    '',
    '## Measured performance',
    '',
    `- Soft-shadow IoU against the target: ${fmt(metrics.softIou * 100)}%`,
    `- Coverage / precision at 50% illumination: ${fmt(metrics.coverage * 100)}% / ${fmt(metrics.precision * 100)}%`,
    `- Contrast (how much darker the picture is than its surroundings): ${fmt(metrics.contrast * 100)}%`,
    `- Widest penumbra: ${fmt(metrics.maxBlur)} mm`,
    `- Tell-tale: ${fmt(metrics.tellTale * 100)}% — how much the unlit object gives away: lower is better, and this is the point of the design.`,
    '',
  ];
  return lines.join('\n');
}
