/**
 * `assembly.json` (machine-readable) and `assembly.md` (the build guide).
 *
 * The guide states every measured number and every problem the solver
 * reported in plain words: a builder who learns about a dropped feature only
 * after printing 40 parts has been let down.
 */

import { pieceMaxHeight } from '../core/cone';
import { bounds, centroid } from '../core/polygon';
import { GLASS_CLEARANCE_MM, SOCKET_KEEP_OUT_MM } from '../core/scene';
import { type Assembly, type PieceRole, type Ring, type Vec2 } from '../core/types';
import { type GnomonSpec, shadowTipRadius } from './gnomon';
import { type OrientationMark } from './parts';
import { type Nesting } from './plate';

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** Deep copy with non-finite numbers as `null`, so the manifest survives JSON. */
export function toJson(value: unknown): Json {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((v: unknown) => toJson(v));
  if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>, (v) => toJson(v));
  if (typeof value === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = toJson(v);
    return out;
  }
  return null;
}

export interface ManifestPiece {
  readonly id: number;
  readonly role: PieceRole;
  /** Board footprint as designed (world mm, CCW). The printed part adds the groove. */
  readonly footprint: Ring;
  readonly centroid: Vec2;
  /** Footprint bounding-box size, mm. */
  readonly size: { readonly x: number; readonly y: number };
  readonly maxHeightMm: number;
  readonly plate: number;
  /** World → bed translation; the part is not rotated (`rotationDeg` 0). */
  readonly plateOffset: Vec2;
  /** Footprint centroid on the bed, mm from the bed's front-left corner. */
  readonly platePosition: Vec2;
  readonly rotationDeg: 0;
  readonly oversized: boolean;
  /** Orientation groove (and template tick) position, world mm; null if none. */
  readonly orientationMark: Vec2 | null;
}

export interface KitManifest {
  readonly format: 'shadow-picture-kit';
  readonly version: 1;
  readonly units: 'mm';
  readonly mode: Assembly['mode'];
  readonly clusterSize: number;
  readonly scene: Json;
  readonly lampHole: { readonly x: number; readonly y: number; readonly diameterMm: number };
  readonly gnomon: {
    readonly heightMm: number;
    readonly radiusMm: number;
    readonly angleDeg: number;
    readonly expectedShadowRadiusMm: number | null;
    readonly formula: string;
  };
  readonly bed: Nesting['bed'];
  readonly plates: number;
  readonly pieces: readonly ManifestPiece[];
  readonly metrics: Json;
  readonly report: Json;
}

export interface ManifestInput {
  readonly assembly: Assembly;
  readonly nesting: Nesting;
  readonly marks: ReadonlyMap<number, OrientationMark | null>;
  readonly holderDiameterMm: number;
  readonly gnomon: { readonly spec: GnomonSpec; readonly angle: number };
}

const round = (v: number, d = 3): number => Number(v.toFixed(d));

export function buildManifest(input: ManifestInput): KitManifest {
  const { assembly, nesting, marks, holderDiameterMm, gnomon } = input;
  const { scene, profile } = assembly;
  const placement = new Map(nesting.placements.map((p) => [p.id, p]));
  const pieces = assembly.pieces.map((piece): ManifestPiece => {
    const p = placement.get(piece.id);
    const c = centroid(piece.footprint);
    const bb = bounds(piece.footprint);
    const mark = marks.get(piece.id) ?? null;
    const offset = p?.offset ?? { x: 0, y: 0 };
    return {
      id: piece.id,
      role: piece.role,
      footprint: piece.footprint.map((q) => ({ x: round(q.x, 4), y: round(q.y, 4) })),
      centroid: { x: round(c.x), y: round(c.y) },
      size: { x: round(bb.maxX - bb.minX, 2), y: round(bb.maxY - bb.minY, 2) },
      maxHeightMm: round(pieceMaxHeight(scene, profile, piece), 2),
      plate: p?.plate ?? 0,
      plateOffset: { x: round(offset.x), y: round(offset.y) },
      platePosition: { x: round(c.x + offset.x, 1), y: round(c.y + offset.y, 1) },
      rotationDeg: 0,
      oversized: p?.oversized ?? false,
      orientationMark: mark ? { x: round(mark.point.x), y: round(mark.point.y) } : null,
    };
  });
  const tip = shadowTipRadius(gnomon.spec, scene.lamp.heightMm);
  return {
    format: 'shadow-picture-kit',
    version: 1,
    units: 'mm',
    mode: assembly.mode,
    clusterSize: assembly.clusterSize,
    scene: toJson(scene),
    lampHole: { x: scene.lamp.x, y: scene.lamp.y, diameterMm: holderDiameterMm },
    gnomon: {
      heightMm: gnomon.spec.heightMm,
      radiusMm: gnomon.spec.radiusMm,
      angleDeg: round((gnomon.angle * 180) / Math.PI, 1),
      expectedShadowRadiusMm: Number.isFinite(tip) ? round(tip, 1) : null,
      formula: 'Lz = h·R/(R − r)',
    },
    bed: nesting.bed,
    plates: nesting.plateCount,
    pieces,
    metrics: toJson(assembly.metrics),
    report: toJson(assembly.report),
  };
}

const f1 = (v: number): string => (Number.isFinite(v) ? v.toFixed(1) : 'n/a');
const pct = (v: number): string => (Number.isFinite(v) ? `${(100 * v).toFixed(1)} %` : 'n/a');

/** Every problem in the solve report, one plain sentence each. */
export function reportLines(assembly: Assembly): string[] {
  const r = assembly.report;
  const out: string[] = [];
  if (r.lampGate) {
    out.push(
      // A warning, not a failure: the solver still produced pieces.
      `**The picture is small around the lamp**; enlarge it ×${r.lampGate.scaleNeeded.toFixed(2)} (or use a bigger board) for a cleaner shadow.`,
    );
  }
  if (r.infeasibleBins > 0) {
    out.push(
      `**${String(r.infeasibleBins)} infeasible outline bins** (of ${String(assembly.profile.bins)} directions × runs): no piece could be placed to cast them, so the outline will be missing there (each bin is ${(360 / assembly.profile.bins).toFixed(1)}°).`,
    );
  }
  for (const d of r.droppedFeatures) {
    out.push(
      `**Dropped feature** (run ${String(d.run)} on ${String(d.bins)} directions, ${String(d.uncoveredBins)} left uncovered): ${d.reason}. That part of the picture will be lit.`,
    );
  }
  if (r.silhouetteOverhang !== undefined && r.silhouetteOverhang > 0) {
    out.push(
      `**Silhouette overhang ${pct(r.silhouetteOverhang)}** of its area: the mosaic silhouette could not fit inside the picture; some tiles stand outside it and will cast beyond the outline.`,
    );
  }
  return out;
}

function pieceTable(manifest: KitManifest): string[] {
  const rows = [
    '| id | role | plate | position on plate (x, y) mm | footprint x × y mm | height mm | notes |',
    '|---:|---|---:|---|---|---:|---|',
  ];
  for (const p of [...manifest.pieces].sort((a, b) => a.id - b.id)) {
    const notes = [p.oversized ? 'OVERSIZED for the bed' : '', p.orientationMark ? '' : 'NO GROOVE: orient by the outline (flagged on the template)'].filter(
      (s) => s !== '',
    );
    rows.push(
      `| ${String(p.id)} | ${p.role} | ${String(p.plate)} | ${f1(p.platePosition.x)}, ${f1(p.platePosition.y)} | ${f1(p.size.x)} × ${f1(p.size.y)} | ${f1(p.maxHeightMm)} | ${notes.join('; ')} |`,
    );
  }
  return rows;
}

export function buildInstructions(assembly: Assembly, manifest: KitManifest): string {
  const { scene, metrics, report } = assembly;
  const lz = scene.lamp.heightMm;
  const hole = manifest.lampHole.diameterMm;
  const g = manifest.gnomon;
  const problems = reportLines(assembly);
  const oversized = manifest.pieces.filter((p) => p.oversized);
  const L: string[] = [];

  L.push('# Shadow picture — build guide', '');
  L.push(
    `${assembly.mode === 'mosaic' ? 'Mosaic' : 'Scatter'} mode, ${String(manifest.pieces.length)} pieces on ${String(manifest.plates)} plate(s). Lit by one bare bulb poking up through the board, the blocks cast the picture as their shadow.`,
    '',
  );

  L.push('## Problems reported by the solver', '');
  const ungrooved = manifest.pieces.filter((p) => p.orientationMark === null);
  if (oversized.length > 0) {
    problems.push(
      `**${String(oversized.length)} piece(s) larger than the ${String(manifest.bed.width)} × ${String(manifest.bed.depth)} mm bed** (ids ${oversized.map((p) => String(p.id)).join(', ')}): each is on a plate of its own and needs a bigger printer or splitting by hand.`,
    );
  }
  if (ungrooved.length > 0) {
    problems.push(
      `**${String(ungrooved.length)} piece(s) without an orientation groove** (ids ${ungrooved.map((p) => String(p.id)).join(', ')}): no lamp-side spot could hold one. Orient each by matching its outline on the template.`,
    );
  }
  // "None" stands alone; solver notes get their own heading so a bare
  // "None:" is never followed by a list that looks like problems.
  if (problems.length === 0) L.push('None: every outline direction was covered and no feature was dropped.');
  else for (const p of problems) L.push(`- ${p}`);
  L.push('');
  if (report.notes.length > 0) {
    L.push('### Solver notes', '');
    for (const n of report.notes) L.push(`- ${n}`);
    L.push('');
  }

  L.push('## Bill of materials', '');
  L.push(
    `- Board: ${f1(scene.board.width)} × ${f1(scene.board.height)} mm, flat, matte light colour (the shadow is drawn on it), ≥ 6 mm plywood or MDF.`,
    `- Lamp hole: Ø${f1(hole)} mm at (${f1(scene.lamp.x)}, ${f1(scene.lamp.y)}) mm from the board centre (+x right, +y up) — marked on the template.`,
    `- Bulb: a **clear** (not frosted) bulb with a **compact, short filament** and a **mirrored (crown-silvered) top**, E14 holder, glass Ø${f1(scene.lamp.glassDiameterMm)} mm. The sharpness of the shadow depends on the emitter's size: the design assumes ${f1(scene.lamp.emitterLateralMm)} mm wide × ${f1(scene.lamp.emitterAxialMm)} mm tall. **Long LED filament strips smear the picture** — avoid them. An LED with a small emitter runs cooler than an incandescent one.`,
    `- Lamp height: the **centre of the filament ${f1(lz)} mm above the board surface**. Mount the holder under the board so it can be adjusted ±5 mm.`,
    `- Pieces: ${String(manifest.pieces.length)} printed parts, ≈ ${f1(metrics.filamentGrams)} g of filament (tallest ${f1(metrics.tallestMm)} mm). Use **opaque** filament (light shining through a part shows as a pale patch in the shadow), **≥ 3 walls**; **15 % infill is fine**; 0.2 mm layers; no supports needed (every part is a vertical prism).`,
    `- Material near the lamp: every solid stays ≥ ${String(GLASS_CLEARANCE_MM)} mm from the glass, but a bulb gets hot — a small-emitter LED runs cooler; use PETG over PLA for pieces within ~60 mm of the lamp.`,
    `- Glue suited to the board (wood glue, or cyanoacrylate for PETG), a sharp pencil or fine marker, an awl.`,
    '',
  );

  L.push('## Steps', '');
  // Calibrate before marking: if the lamp height is off, the design must be
  // re-exported, and every mark and glued piece made before that is wasted.
  L.push(
    `1. **Print the plates** (${manifest.plates > 1 ? `\`plate-1.stl\` … \`plate-${String(manifest.plates)}.stl\`` : '`plate-1.stl`'}) and \`gnomon.stl\`, base down as exported, no supports; opaque filament, ≥ 3 walls, 15 % infill. \`plate-N.svg\` maps where each id sits on the bed: label parts as they come off (pencil on the base).`,
    '2. **Print `template.svg` at 100 % / actual size** (no "fit to page"; tile it across sheets if needed). **Measure the scale bar: it must be exactly 100 mm.** If it is not, fix the print scale before going on.',
    `3. **Cut the lamp hole**: tape the template on with its board outline on the board's edges, prick the lamp hole's centre cross and the gnomon's dashed outline through the paper with an awl, and take the paper off. Cut the hole Ø${f1(hole)} mm on the centre mark and fit the holder below so the filament centre sits ${f1(lz)} mm above the board.`,
    `4. **Calibrate the lamp height now, before marking or gluing anything.** Stand \`gnomon.stl\` on its pricked outline (post away from the lamp; its far face at r = ${f1(g.radiusMm)} mm from the hole centre). Room dark, lamp on. With a ruler, measure R on the board from the **centre of the lamp hole to the tip of the post's shadow**. Then **Lz = h·R/(R − r)** with h = ${f1(g.heightMm)} mm, r = ${f1(g.radiusMm)} mm. Expected R = ${g.expectedShadowRadiusMm === null ? 'n/a' : f1(g.expectedShadowRadiusMm)} mm for the design's Lz = ${f1(lz)} mm. **If your Lz differs from ${f1(lz)} mm by more than 1 mm**, move the lamp up or down and measure again — or enter the measured lamp height in the app and re-export the kit (the pieces change with it). Remove the gnomon.`,
    '5. **Mark the board**: tape the template back on, its centre cross over the hole centre and its board outline on the board\'s edges. Prick every footprint corner and each orientation tick through the paper and join the marks with a pencil. Remove the paper — **do not glue pieces to the paper**; it creeps and lifts.',
    `6. **Glue the pieces in id order**, each on its own outline, base down, with its **orientation groove toward the lamp** — the small V groove in one wall matches the tick on the outline. A slanted top glued the wrong way round casts the wrong shadow; if a part only fits its outline one way, that is the right way.`,
    '7. Lamp on, room dark: the shadow should draw the picture. Any piece lifting or shifted by more than 0.5 mm shows as a dent in the outline.',
    '',
  );

  L.push('## Tolerances', '');
  L.push(
    `- Lamp height (filament centre above the board): ${f1(lz)} ± 1 mm. An error moves the outline by several mm (≈ 6–9 mm for 2 mm low).`,
    `- Lamp hole: Ø${f1(hole)} ± 1 mm, centre within ± 1 mm of the cross. No piece is closer than ${String(SOCKET_KEEP_OUT_MM)} mm to the axis.`,
    '- Piece placement: ± 0.5 mm on the outline, orientation groove toward the lamp.',
    '- Template print scale: the scale bar within ± 0.5 mm of 100 mm.',
    '',
  );

  L.push('## Measured (simulated) result', '');
  L.push(
    `- Lit picture beyond the cluster (headline; lower is better): ${f1(metrics.litBeyondClusterMm2)} mm² (${f1(metrics.litBeyondClusterPct)} %).`,
    `- Outline error: mean ${f1(metrics.outlineErrorMeanMm)} mm, p95 ${f1(metrics.outlineErrorP95Mm)} mm.`,
    `- IoU beyond the cluster ${pct(metrics.iouBeyondCluster)}, coverage ${pct(metrics.coverageBeyondCluster)}, spill ${pct(metrics.spill)}, inner leak (lit inside the cluster, expected) ${pct(metrics.innerLeak)}.`,
  );
  for (const c of metrics.runCoverage) {
    L.push(
      `- Run ${String(c.run)}: ${String(c.binsCovered)} / ${String(c.bins)} directions covered, ${pct(c.darkFraction)} of its ${f1(c.targetMm2)} mm² dark.`,
    );
  }
  L.push(
    `- Infeasible bins: ${String(report.infeasibleBins)}. Dropped features: ${String(report.droppedFeatures.length)}.${report.lampGate ? ` Picture small around the lamp: enlarge ×${report.lampGate.scaleNeeded.toFixed(2)} for a cleaner shadow.` : ' Room round the lamp: enough.'}${report.silhouetteOverhang !== undefined ? ` Silhouette overhang: ${pct(report.silhouetteOverhang)}.` : ''}`,
    `- Pieces ${String(metrics.pieces)}, tallest ${f1(metrics.tallestMm)} mm, volume ${f1(metrics.volumeMm3 / 1000)} cm³, filament ≈ ${f1(metrics.filamentGrams)} g.`,
    '',
  );

  L.push('## Pieces', '');
  L.push(
    `Positions are footprint centroids on the bed, mm from its front-left corner. Parts are not rotated on the bed: the back of the bed is the top of the board.`,
    '',
  );
  L.push(...pieceTable(manifest), '');
  return L.join('\n');
}
