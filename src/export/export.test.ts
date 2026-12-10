import { describe, expect, it } from 'vitest';
import { meshBounds, meshOpenEdges, meshVolume, pieceMesh, triangleCount } from '../core/mesh';
import { area, bounds, centroid, pointInRing } from '../core/polygon';
import { type Assembly, type Piece } from '../core/types';
import {
  GNOMON_FOOT_LENGTH_MM,
  GNOMON_FOOT_THICKNESS_MM,
  GNOMON_FOOT_WIDTH_MM,
  GNOMON_POST_MM,
  gnomonMesh,
  gnomonSpec,
  lampHeightFromShadow,
  shadowTipRadius,
} from './gnomon';
import { buildKit, planKit } from './index';
import { buildInstructions, toJson } from './manifest';
import { DEFAULT_NOTCH_DEPTH_MM, DEFAULT_NOTCH_WIDTH_MM, orientationMark, partMesh, printedFootprint } from './parts';
import { type Placement, nestParts, plateMesh } from './plate';
import { escapeXml, templateSvg, templateTransform } from './template';
import { headAssembly, troubledAssembly } from './testAssembly';

const rect = (id: number, x: number, y: number, w: number, d: number): { id: number; footprint: Piece['footprint'] } => ({
  id,
  footprint: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + d },
    { x, y: y + d },
  ],
});

function boxesOverlap(a: Placement, b: Placement, gap: number): boolean {
  return a.min.x < b.max.x + gap - 1e-9 && b.min.x < a.max.x + gap - 1e-9 && a.min.y < b.max.y + gap - 1e-9 && b.min.y < a.max.y + gap - 1e-9;
}

describe('orientation groove', () => {
  const a = headAssembly();

  it('sits on an edge facing the lamp, and cuts exactly the groove area', () => {
    expect(a.pieces.length).toBeGreaterThan(5);
    for (const piece of a.pieces) {
      const mark = orientationMark(a.scene, piece);
      expect(mark, `piece ${String(piece.id)}`).not.toBeNull();
      if (!mark) continue;
      const toLamp = { x: a.scene.lamp.x - mark.point.x, y: a.scene.lamp.y - mark.point.y };
      expect(toLamp.x * mark.outward.x + toLamp.y * mark.outward.y).toBeGreaterThan(0);
      const cut = area(piece.footprint) - area(printedFootprint(a.scene, piece));
      expect(cut).toBeCloseTo((DEFAULT_NOTCH_WIDTH_MM * DEFAULT_NOTCH_DEPTH_MM) / 2, 6);
    }
  });

  it('keeps every part watertight and about as big as the plain piece', () => {
    for (const piece of a.pieces) {
      const mesh = partMesh(a.scene, a.profile, piece);
      expect(meshOpenEdges(mesh)).toBe(0);
      const plain = meshVolume(pieceMesh(a.scene, a.profile, piece));
      expect(meshVolume(mesh)).toBeLessThan(plain);
      expect(meshVolume(mesh)).toBeGreaterThan(plain * 0.97);
    }
  });

  it('can be switched off', () => {
    const piece = a.pieces[0];
    if (!piece) throw new Error('fixture');
    expect(printedFootprint(a.scene, piece, { notch: false }).length).toBe(piece.footprint.length);
  });
});

describe('nestParts', () => {
  it('drops nothing, never overlaps, stays on the bed and spills onto more plates', () => {
    const parts = Array.from({ length: 60 }, (_, i) => rect(i + 1, i * 7, -i * 3, 15 + (i % 7) * 6, 10 + (i % 5) * 7));
    const n = nestParts(parts, { bedWidthMm: 120, bedDepthMm: 100, spacingMm: 4 });
    expect(n.placements.map((p) => p.id).sort((x, y) => x - y)).toEqual(parts.map((p) => p.id));
    expect(n.plateCount).toBeGreaterThan(1);
    for (const p of n.placements) {
      expect(p.rotationDeg).toBe(0);
      expect(p.min.x).toBeGreaterThanOrEqual(4 - 1e-9);
      expect(p.min.y).toBeGreaterThanOrEqual(4 - 1e-9);
      expect(p.max.x).toBeLessThanOrEqual(116 + 1e-9);
      expect(p.max.y).toBeLessThanOrEqual(96 + 1e-9);
      const part = parts.find((q) => q.id === p.id);
      if (!part) throw new Error('lost');
      const b = bounds(part.footprint);
      expect(b.minX + p.offset.x).toBeCloseTo(p.min.x, 9);
      expect(b.minY + p.offset.y).toBeCloseTo(p.min.y, 9);
    }
    for (const p of n.placements) {
      for (const q of n.placements) {
        if (p.id < q.id && p.plate === q.plate) expect(boxesOverlap(p, q, 4), `${String(p.id)}/${String(q.id)}`).toBe(false);
      }
    }
  });

  it('puts an oversized part on its own plate and flags it', () => {
    const n = nestParts([rect(1, 0, 0, 20, 20), rect(2, 0, 0, 300, 20), rect(3, 0, 0, 30, 10)]);
    const big = n.placements.find((p) => p.id === 2);
    expect(big?.oversized).toBe(true);
    expect(n.placements.filter((p) => p.plate === big?.plate)).toHaveLength(1);
    expect(n.placements.filter((p) => p.oversized)).toHaveLength(1);
    expect(n.plateCount).toBe(2);
  });

  it('is empty for no parts', () => {
    expect(nestParts([]).plateCount).toBe(0);
  });
});

describe('gnomon', () => {
  const spec = gnomonSpec();

  it('is 25 mm tall with its far face 40 mm from the lamp axis, closed', () => {
    expect(spec).toEqual({ heightMm: 25, radiusMm: 40 });
    const mesh = gnomonMesh(spec);
    expect(meshOpenEdges(mesh)).toBe(0);
    const b = meshBounds(mesh);
    expect(b.min.z).toBe(0);
    expect(b.max.z).toBe(25);
    expect(b.max.x).toBe(40);
    expect(b.min.x).toBe(40 - GNOMON_FOOT_LENGTH_MM);
    const foot = GNOMON_FOOT_LENGTH_MM * GNOMON_FOOT_WIDTH_MM * GNOMON_FOOT_THICKNESS_MM;
    const post = GNOMON_POST_MM * GNOMON_POST_MM * (25 - GNOMON_FOOT_THICKNESS_MM);
    expect(meshVolume(mesh)).toBeCloseTo(foot + post, 3);
  });

  it('Lz = h·R/(R − r) inverts the shadow tip', () => {
    for (const lz of [35, 40, 47.5]) expect(lampHeightFromShadow(spec, shadowTipRadius(spec, lz))).toBeCloseTo(lz, 9);
    // At Lz = 40: R = 40·40/15.
    expect(shadowTipRadius(spec, 40)).toBeCloseTo(1600 / 15, 9);
    expect(lampHeightFromShadow(spec, 30)).toBeNaN();
  });
});

describe('template.svg', () => {
  const a = headAssembly();
  const angle = 0.5;
  const svg = templateSvg(a, { spec: gnomonSpec(), angle }, { holderDiameterMm: 32 });

  it('is 1:1 in mm with a matching viewBox', () => {
    const w = a.scene.board.width + 50;
    expect(svg).toContain(`width="${String(w)}mm"`);
    expect(svg).toContain(`viewBox="0 0 ${String(w)} ${String(a.scene.board.height + 50)}"`);
    expect(svg).toMatch(/<g id="scale-bar"[^]*?x1="25" y1="[\d.]+" x2="125"/);
    expect(svg).toContain('100 mm');
  });

  it('flips world +y (up) to SVG +y (down)', () => {
    const t = templateTransform(a.scene, 25);
    const top = t({ x: 0, y: a.scene.board.height / 2 });
    const bottom = t({ x: 0, y: -a.scene.board.height / 2 });
    expect(top.y).toBe(25);
    expect(bottom.y).toBe(25 + a.scene.board.height);
    // The highest piece's label lands nearest the top of the sheet.
    const highest = [...a.pieces].sort((p, q) => centroid(q.footprint).y - centroid(p.footprint).y)[0];
    if (!highest) throw new Error('fixture');
    const label = new RegExp(`<g id="piece-${String(highest.id)}"[^>]*>.*?<text x="[\\d.]+" y="([\\d.]+)"`).exec(svg);
    const ys = [...svg.matchAll(/<g id="piece-\d+"[^>]*>.*?<text x="[\d.]+" y="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(Number(label?.[1])).toBe(Math.min(...ys));
  });

  it('draws every piece exactly once with its id, tick and outline', () => {
    for (const p of a.pieces) {
      expect(svg.split(`id="piece-${String(p.id)}"`)).toHaveLength(2);
      expect(svg).toMatch(new RegExp(`id="piece-${String(p.id)}"[^>]*><path d="M[^"]+Z"/><line[^>]*class="orientation"[^>]*/><text[^>]*>${String(p.id)}</text>`));
    }
  });

  it('draws the lamp hole at the configured diameter, a centre cross and the gnomon', () => {
    expect(svg).toMatch(/<g id="lamp-hole"[^]*?<circle [^>]*r="16"/);
    expect(svg).toContain('Ø32 mm');
    expect(svg).toContain('<g id="gnomon"');
    expect(svg).toContain('<g id="gnomon-ruler"');
  });

  it('escapes text', () => {
    expect(escapeXml(`<a & "b" 'c'>`)).toBe('&lt;a &amp; &quot;b&quot; &apos;c&apos;&gt;');
    expect(svg).not.toMatch(/>[^<]*&(?!amp;|lt;|gt;|quot;|apos;)[^<]*</);
  });
});

describe('manifest and instructions', () => {
  it('assembly.json round-trips and lists every piece once with its plate', () => {
    const a = headAssembly();
    const plan = planKit(a);
    const text = JSON.stringify(plan.manifest);
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(toJson(plan.manifest))));
    expect(JSON.parse(text)).toEqual(plan.manifest);
    const ids = plan.manifest.pieces.map((p) => p.id).sort((x, y) => x - y);
    expect(ids).toEqual(a.pieces.map((p) => p.id).sort((x, y) => x - y));
    for (const p of plan.manifest.pieces) {
      expect(p.plate).toBeGreaterThanOrEqual(1);
      expect(p.maxHeightMm).toBeGreaterThan(0);
      expect(p.rotationDeg).toBe(0);
    }
    expect(plan.manifest.gnomon.formula).toBe('Lz = h·R/(R − r)');
  });

  it('non-finite metrics become null rather than breaking JSON', () => {
    const plan = planKit(troubledAssembly());
    const parsed = JSON.parse(JSON.stringify(plan.manifest)) as { metrics: { iouBeyondCluster: unknown } };
    expect(parsed.metrics.iouBeyondCluster).toBeNull();
    expect(JSON.parse(JSON.stringify(plan.manifest))).toEqual(plan.manifest);
  });

  it('assembly.md states every report item plainly', () => {
    const a = troubledAssembly();
    const md = buildInstructions(a, planKit(a).manifest);
    expect(md).toContain('7 infeasible outline bins');
    expect(md).toContain('Dropped feature');
    expect(md).toContain('no chip fits this feature');
    expect(md).toContain('Lamp gate failed');
    expect(md).toContain('×1.37');
    expect(md).toContain('Silhouette overhang 420 mm²');
    expect(md).toContain('a <note> & "quotes"');
  });

  it('assembly.md carries the BOM, steps, tolerances, bulb and gnomon guidance', () => {
    const a = headAssembly();
    const md = buildInstructions(a, planKit(a).manifest);
    for (const s of [
      'clear',
      'compact',
      'LED filament strips',
      'PETG',
      `${a.scene.lamp.heightMm.toFixed(1)} mm above the board`,
      'Lz = h·R/(R − r)',
      'exactly 100 mm',
      'do not glue pieces to the paper',
      'Cut the lamp hole',
      'Glue the pieces in id order',
      'groove toward the lamp',
      '± 1 mm',
      '± 0.5 mm',
      'None: every outline direction was covered',
    ]) {
      expect(md, s).toContain(s);
    }
    for (const p of a.pieces) expect(md).toMatch(new RegExp(`^\\| ${String(p.id)} \\|`, 'm'));
  });
});

describe('buildKit', () => {
  const a: Assembly = headAssembly();
  const files = buildKit(a, { bed: { bedWidthMm: 120, bedDepthMm: 120 } });
  const byName = new Map(files.map((f) => [f.name, f]));

  it('emits plates, plate maps, template, gnomon and the manifest', () => {
    const plates = files.filter((f) => /^plate-\d+\.stl$/.test(f.name));
    expect(plates.length).toBeGreaterThan(1);
    expect(files.filter((f) => /^plate-\d+\.svg$/.test(f.name))).toHaveLength(plates.length);
    for (const name of ['template.svg', 'gnomon.stl', 'assembly.json', 'assembly.md']) expect(byName.has(name), name).toBe(true);
  });

  it('every STL header count matches its size, and every plate is watertight', () => {
    const plan = planKit(a, { bed: { bedWidthMm: 120, bedDepthMm: 120 } });
    for (const f of files) {
      if (!f.name.endsWith('.stl')) continue;
      if (!(f.content instanceof ArrayBuffer)) throw new Error('binary STL expected');
      const count = new DataView(f.content).getUint32(80, true);
      expect(f.content.byteLength).toBe(84 + 50 * count);
      expect(count).toBeGreaterThan(0);
    }
    let total = 0;
    for (let plate = 1; plate <= plan.nesting.plateCount; plate++) {
      const mesh = plateMesh(plan.nesting, plate, plan.meshes);
      expect(meshOpenEdges(mesh)).toBe(0);
      const b = meshBounds(mesh);
      expect(b.min.x).toBeGreaterThanOrEqual(0);
      expect(b.max.x).toBeLessThanOrEqual(120);
      expect(b.min.z).toBe(0);
      total += triangleCount(mesh);
    }
    let parts = 0;
    for (const m of plan.meshes.values()) parts += triangleCount(m);
    expect(total).toBe(parts);
  });

  it('places every part on its plate where the manifest says', () => {
    const manifest = JSON.parse(byName.get('assembly.json')?.content as string) as ReturnType<typeof planKit>['manifest'];
    for (const p of manifest.pieces) {
      const piece = a.pieces.find((q) => q.id === p.id);
      if (!piece) throw new Error('lost');
      const c = centroid(piece.footprint);
      expect(c.x + p.plateOffset.x).toBeCloseTo(p.platePosition.x, 0);
      const moved = piece.footprint.map((q) => ({ x: q.x + p.plateOffset.x, y: q.y + p.plateOffset.y }));
      expect(pointInRing(moved, { x: p.platePosition.x, y: p.platePosition.y })).toBe(true);
    }
  });
});
