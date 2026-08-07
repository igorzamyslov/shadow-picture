/**
 * The parametric description of a build: everything needed to reproduce or
 * audit an assembly without re-running the solver, plus the human-readable
 * build guide derived from it.
 */

import { area as ringArea } from '../core/polygon';
import { type Assembly, type AssemblyMetrics, type Bulb, type Ring, type Vec2 } from '../core/types';

export interface ManifestScene {
  readonly wall: { readonly width: number; readonly height: number };
  readonly bulb: Bulb;
  readonly frameDepth: number;
}

export interface ManifestTile {
  readonly id: number;
  readonly z: number;
  readonly thickness: number;
  readonly magnification: number;
  readonly decorative: boolean;
  readonly areaMm2: number;
  readonly outline: Ring;
}

export interface ManifestPeg {
  readonly id: number;
  readonly wallPoint: Vec2;
  readonly length: number;
  readonly diameter: number;
  readonly insertDepth: number;
}

/** A plain, JSON-serialisable snapshot of an `Assembly`. */
export interface AssemblyManifest {
  readonly scene: ManifestScene;
  readonly tiles: readonly ManifestTile[];
  readonly pegs: readonly ManifestPeg[];
  readonly metrics: AssemblyMetrics;
}

export function buildManifest(assembly: Assembly): AssemblyManifest {
  return {
    scene: {
      wall: assembly.scene.wall,
      bulb: assembly.scene.bulb,
      frameDepth: assembly.scene.frameDepth,
    },
    tiles: assembly.tiles.map((tile) => ({
      id: tile.id,
      z: tile.z,
      thickness: tile.thickness,
      magnification: tile.magnification,
      decorative: tile.decorative,
      areaMm2: ringArea(tile.outline),
      outline: tile.outline,
    })),
    // A peg is identified by the tile it holds — there is exactly one per
    // tile — so `tileId` doubles as the peg's own id.
    pegs: assembly.standoffs.map((standoff) => ({
      id: standoff.tileId,
      wallPoint: standoff.wallPoint,
      length: standoff.length,
      diameter: standoff.diameter,
      insertDepth: standoff.insertDepth,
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
  const filamentCm3 = metrics.volumeMm3 / 1000;

  const lines: string[] = [
    '# Build guide',
    '',
    '## Bill of materials',
    '',
    `- Backboard: ${fmt(scene.wall.width)} x ${fmt(scene.wall.height)} mm, with at least ${fmt(scene.frameDepth)} mm clear in front of it`,
    `- Bulb: ${fmt(bulbDiameter)} mm diameter, mounted with its centre exactly ${fmt(scene.bulb.center.z)} mm in front of the board, on the board's centre axis`,
    `- ${String(manifest.pegs.length)} tiles, each printed with its peg attached — approximately ${fmt(filamentCm3)} cm³ of filament in total`,
    '',
    '## Assembly',
    '',
    '1. Print every plate (`plate-1.stl`, `plate-2.stl`, ...). Each tile prints back-face-down with its peg pointing straight up, so no supports are needed.',
    "2. Print or cut the backboard to size, then tape `template.svg` to it at 1:1 scale — measure its 100 mm scale bar before drilling to catch a printer that silently rescaled the page.",
    '3. Drill every marked hole to the diameter shown next to it.',
    `4. Mount the bulb on the marked axis, centred exactly ${fmt(scene.bulb.center.z)} mm in front of the board.`,
    '5. Push each peg into its hole in ascending tile-id order, adding glue if the fit is loose.',
    '',
    '## Measured performance',
    '',
    `- Soft-shadow IoU against the target: ${fmt(metrics.softIou * 100)}%`,
    `- Coverage / precision at 50% illumination: ${fmt(metrics.coverage * 100)}% / ${fmt(metrics.precision * 100)}%`,
    `- Contrast (how much darker the picture is than its surroundings): ${fmt(metrics.contrast * 100)}%`,
    `- Tiles: ${String(metrics.tileCount)} total, ${String(metrics.decorativeCount)} decorative (filling the face-on silhouette only)`,
    `- Widest penumbra: ${fmt(metrics.maxBlur)} mm`,
    `- Silhouette fill: ${fmt(metrics.silhouetteFill * 100)}%`,
    `- Unshadeable disc: a bright disc of radius ${fmt(metrics.unshadeableRadius)} mm around the bulb that cannot be shadowed — this is a property of the physics, not a defect.`,
    '',
  ];
  return lines.join('\n');
}
