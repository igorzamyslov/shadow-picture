import { describe, expect, it } from 'vitest';
import { meshBounds, meshOpenEdges, meshVolume, pieceMesh, triangleCount } from '../core/mesh';
import { area, bounds, centroid } from '../core/polygon';
import { type Assembly, type Piece } from '../core/types';
import { stringTolerance } from './guide';
import { type Shape } from './drawing';
import { type BuildKitOptions, type KitPlan, buildKit, planKit, summariseKit } from './index';
import {
  DEFAULT_NOTCH_DEPTH_MM,
  DEFAULT_NOTCH_WIDTH_MM,
  orientationMark,
  partMesh,
  printedFootprint,
} from './parts';
import { type Placement, nestParts, plateMesh } from './plate';
import { escapeXml } from './svg';
import {
  enlarged,
  guideWords,
  headAssembly,
  heartHeadMosaic,
  troubledAssembly,
} from './testAssembly';

const rect = (
  id: number,
  x: number,
  y: number,
  w: number,
  d: number,
): { id: number; footprint: Piece['footprint'] } => ({
  id,
  footprint: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + d },
    { x, y: y + d },
  ],
});

function boxesOverlap(a: Placement, b: Placement, gap: number): boolean {
  return (
    a.min.x < b.max.x + gap - 1e-9 &&
    b.min.x < a.max.x + gap - 1e-9 &&
    a.min.y < b.max.y + gap - 1e-9 &&
    b.min.y < a.max.y + gap - 1e-9
  );
}

const guideOf = (a: Assembly, options: BuildKitOptions = {}): string =>
  guideWords(buildKit(a, { meshPitchMm: 4, ...options }));

/** The shapes the template draws for a group. */
const drawn = (plan: KitPlan, id: string): readonly Shape[] =>
  plan.drawing.find((g) => g.id === id)?.shapes ?? [];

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
    for (const m of [a, heartHeadMosaic()])
      for (const piece of m.pieces) {
        const mesh = partMesh(m.scene, m.profile, piece);
        expect(meshOpenEdges(mesh)).toBe(0);
        const plain = meshVolume(pieceMesh(m.scene, m.profile, piece));
        expect(meshVolume(mesh)).toBeLessThan(plain);
        expect(meshVolume(mesh)).toBeGreaterThan(plain * 0.97);
      }
  });

  // Curved mosaic tiles have no edge long enough for the groove; it used to
  // fall back to a wall facing away from the lamp (heart → head ids 11, 21, 42, 57).
  for (const [name, fixture] of [
    ['heart → head mosaic', heartHeadMosaic],
    ['head scatter', headAssembly],
  ] as const) {
    it(`${name}: every groove faces the lamp and the template tick sits on it`, () => {
      const m = fixture();
      expect(m.pieces.length).toBeGreaterThan(5);
      const plan = planKit(m, { meshPitchMm: 4 });
      for (const piece of m.pieces) {
        const id = `piece ${String(piece.id)}`;
        const mark = orientationMark(m.scene, piece);
        expect(mark, id).not.toBeNull();
        if (!mark) continue;
        const toLamp = { x: m.scene.lamp.x - mark.point.x, y: m.scene.lamp.y - mark.point.y };
        expect(toLamp.x * mark.outward.x + toLamp.y * mark.outward.y, id).toBeGreaterThan(0);
        // The printed outline has the V apex right behind the mouth centre…
        const ring = printedFootprint(m.scene, piece);
        const apex = {
          x: mark.point.x - mark.outward.x * DEFAULT_NOTCH_DEPTH_MM,
          y: mark.point.y - mark.outward.y * DEFAULT_NOTCH_DEPTH_MM,
        };
        const k = ring.findIndex((q) => Math.hypot(q.x - apex.x, q.y - apex.y) < 1e-9);
        expect(k, id).toBeGreaterThanOrEqual(0);
        const before = ring[(k - 1 + ring.length) % ring.length];
        const after = ring[(k + 1) % ring.length];
        if (!before || !after) throw new Error('ring');
        expect(
          Math.hypot(
            (before.x + after.x) / 2 - mark.point.x,
            (before.y + after.y) / 2 - mark.point.y,
          ),
          id,
        ).toBeLessThan(1e-9);
        expect(Math.hypot(after.x - before.x, after.y - before.y), id).toBeGreaterThan(
          DEFAULT_NOTCH_WIDTH_MM / 2,
        );
        // …the groove takes about the nominal V and nothing else…
        const cut = area(piece.footprint) - area(ring);
        expect(cut, id).toBeGreaterThan(0);
        expect(cut, id).toBeLessThan(DEFAULT_NOTCH_WIDTH_MM * DEFAULT_NOTCH_DEPTH_MM * 2);
        // …and the template's tick starts at that mouth centre, pointing out.
        const tick = drawn(plan, `piece-${String(piece.id)}`).find((q) => q.kind === 'line');
        if (!tick) throw new Error(id);
        expect(tick.a, id).toEqual(mark.point);
        expect(
          (tick.b.x - tick.a.x) * mark.outward.x + (tick.b.y - tick.a.y) * mark.outward.y,
          id,
        ).toBeGreaterThan(0);
      }
    }, 60_000);
  }

  it('flags a piece with no room for a groove in the guide and on the template', () => {
    const base = headAssembly();
    const first = base.pieces[0];
    if (!first) throw new Error('fixture');
    const c = centroid(first.footprint);
    // A 1 mm square: too small for any groove.
    const tiny: Piece = { ...first, id: 999, footprint: rect(999, c.x, c.y, 1, 1).footprint };
    const m: Assembly = { ...base, pieces: [...base.pieces, tiny] };
    expect(orientationMark(m.scene, tiny)).toBeNull();
    const md = guideOf(m);
    expect(md).toMatch(/^\| 999 \* \|/m);
    expect(md).toContain('Block 999 has no groove');
    const plan = planKit(m, { meshPitchMm: 4 });
    expect(plan.manifest.pieces.find((p) => p.id === 999)?.groove).toBe(false);
    expect(plan.placement.find((p) => p.block === 999)?.point).toBe('nearest corner');
    expect(drawn(plan, 'piece-999')).toContainEqual(
      expect.objectContaining({ kind: 'text', text: 'no groove: match outline' }),
    );
  });

  it('can be switched off', () => {
    const piece = a.pieces[0];
    if (!piece) throw new Error('fixture');
    expect(printedFootprint(a.scene, piece, { notch: false }).length).toBe(piece.footprint.length);
  });
});

describe('nestParts', () => {
  it('drops nothing, never overlaps, stays on the bed and spills onto more plates', () => {
    const parts = Array.from({ length: 60 }, (_, i) =>
      rect(i + 1, i * 7, -i * 3, 15 + (i % 7) * 6, 10 + (i % 5) * 7),
    );
    const n = nestParts(parts, { widthMm: 120, depthMm: 100, spacingMm: 4 });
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
        if (p.id < q.id && p.plate === q.plate)
          expect(boxesOverlap(p, q, 4), `${String(p.id)}/${String(q.id)}`).toBe(false);
      }
    }
  });

  it('prints a part that just fills the bed by itself, without calling it a problem', () => {
    const n = nestParts([rect(1, 0, 0, 220, 218), rect(2, 0, 0, 20, 20)]);
    const p = n.placements.find((q) => q.id === 1);
    expect(p).toMatchObject({ oversized: false, over: [], min: { x: 0, y: 1 } });
    expect(n.plateCount).toBe(2);
  });

  it('checks the height too', () => {
    const n = nestParts([{ ...rect(1, 0, 0, 20, 20), heightMm: 120 }], { heightMm: 100 });
    expect(n.placements[0]).toMatchObject({ oversized: true, over: ['height'] });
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

describe('the template', () => {
  const a = headAssembly();
  const plan = planKit(a, { holderDiameterMm: 30, meshPitchMm: 4 });

  it('has every block once with its number, and no edges of a board', () => {
    for (const p of a.pieces) {
      expect(plan.drawing.filter((g) => g.id === `piece-${String(p.id)}`)).toHaveLength(1);
      expect(drawn(plan, `piece-${String(p.id)}`)).toContainEqual(
        expect.objectContaining({ kind: 'text', text: String(p.id) }),
      );
    }
    expect(plan.drawing).toHaveLength(a.pieces.length + 2);
  });

  it('has the fitting at its width, and the ring round a wide one', () => {
    expect(drawn(plan, 'lamp-hole')).toContainEqual(
      expect.objectContaining({ kind: 'circle', r: 15 }),
    );
    expect(drawn(plan, 'up').length).toBeGreaterThan(0);
    expect(drawn(plan, 'centre-ring')).toEqual([]);
    const wide = planKit(a, { holderDiameterMm: 32, meshPitchMm: 4 });
    expect(drawn(wide, 'centre-ring')).toHaveLength(1);
  });

  it('escapes text', () => {
    expect(escapeXml(`<a & "b" 'c'>`)).toBe('&lt;a &amp; &quot;b&quot; &apos;c&apos;&gt;');
  });
});

describe('the guide', () => {
  it('says every reported problem in plain words, and none of the raw notes', () => {
    const a = troubledAssembly();
    const md = guideOf(a);
    expect(md).toContain('## Good to know');
    expect(md).toContain('A little of the outline has no block to draw it');
    expect(md).toContain('1 detail of the picture stays lit');
    expect(md).toContain('Make it 1.4 times bigger in the app');
    expect(md).toContain('4.2 % of the silhouette sticks out');
    expect(md).not.toContain('a <note>');
    expect(md).not.toContain('no chip fits');
    expect(guideOf(headAssembly())).not.toContain('Good to know');
  });

  it('puts the lamp before the blocks, and sends the builder to the app, not to a formula', () => {
    const md = guideOf(headAssembly());
    const order = [
      'Print the gauge',
      'Choose which way is up',
      'Measure the light',
      'Check the height in the app',
      'Print the blocks',
      'Mark where the blocks go',
      'Fix the blocks',
      'Check the shadow',
    ].map((s, i) => md.indexOf(`### Step ${String(i + 1)}. ${s}`));
    expect(Math.min(...order)).toBeGreaterThan(0);
    expect([...order].sort((p, q) => p - q)).toEqual(order);
    expect(md).toContain('open "Measure your lamp"');
    expect(md).toContain('press "Use these"');
    expect(md).not.toMatch(/Lz|h·R/);
  });

  it('measures a tall lamp directly, where a tape is as exact as the gauge', () => {
    const base = headAssembly();
    const tall: Assembly = {
      ...base,
      scene: { ...base.scene, lamp: { ...base.scene.lamp, heightMm: 260 } },
    };
    const md = guideOf(tall);
    expect(md).toContain('### Step 1. Mark the middle of the lamp');
    expect(md).toContain('in "Height of the light"');
    expect(md).not.toContain('Print the gauge');
    expect(md).toContain('260 mm, within 7 mm');
  });

  it('is one guide for a wall, a ceiling and a board, with the ring round a wide fitting', () => {
    const a = headAssembly();
    const options = { holderDiameterMm: 100 };
    const md = guideOf(a, options);
    expect(md).toContain('### Building on a board? First cut its hole');
    expect(md).toContain('Cut the hole 100 mm wide');
    expect(md).toContain('what holds the blocks carries weight over people');
    const order = [
      'Print the gauge and the ring',
      'Put the ring round the lamp',
      'Measure the light',
      'Check the height in the app',
      'Print the blocks',
      'Mark where the blocks go',
      'Fix the blocks',
      'Check the shadow',
    ].map((s, i) => md.indexOf(`### Step ${String(i + 1)}. ${s}`));
    expect(Math.min(...order)).toBeGreaterThan(0);
    const [tape, paper] = ['### With a tape measure from the ring', '### With paper'];
    expect(md.indexOf(paper)).toBeGreaterThan(0);
    // This small picture stands almost wholly where the ring lies; a big one does not.
    expect(md.indexOf(paper)).toBeLessThan(md.indexOf(tape));
    const big = guideOf(enlarged(5), { ...options, meshPitchMm: 50 });
    expect(big.indexOf(tape)).toBeGreaterThan(0);
    expect(big.indexOf(tape)).toBeLessThan(big.indexOf(paper));
    expect(big).not.toMatch(/from the middle of the (?:lamp|fitting|socket)/);
    expect(big).toContain('`template.pdf` is optional');
    expect(md).not.toContain('is optional');
    expect(md).toContain('At most 100 mm wide');
    const { manifest } = planKit(a, { ...options, meshPitchMm: 4 });
    const heaviest = manifest.pieces.reduce((m, p) => (p.massGrams > m.massGrams ? p : m));
    expect(md).toContain(`The heaviest block is number ${String(heaviest.id)}`);
  });

  it('shares the filament out over the blocks, so that their weights add up to the total', () => {
    const a = headAssembly();
    const { manifest } = planKit(a, { meshPitchMm: 4 });
    const sum = manifest.pieces.reduce((t, p) => t + p.massGrams, 0);
    expect(manifest.pieces.every((p) => p.massGrams > 0)).toBe(true);
    expect(Math.abs(sum - a.metrics.filamentGrams)).toBeLessThan(0.05 * a.pieces.length + 1e-6);
  });

  it('asks for what a string can give at that size, and most of the outermost blocks', () => {
    // The same circle: twice as far, about twice the error.
    expect(stringTolerance(250, 250)).toBe(2);
    expect(stringTolerance(2300, 573)).toBe(5);
    expect(stringTolerance(4600, 573)).toBe(9);
    const md = guideOf(enlarged(20), { meshPitchMm: 200 });
    expect(md).not.toContain('0.5 mm on');
    expect(md).toMatch(/Blocks: within \d+ mm with the string, or \d+ mm with paper/);
    expect(md).toContain('the most care with the outermost blocks');
  });

  it('splits a job of many plates into batches, and asks for a brighter bulb over it', () => {
    const big = guideOf(enlarged(20), { meshPitchMm: 200 });
    expect(big).toContain('### Work in batches');
    expect(big).toContain('an ordinary bulb looks dim');
    // In the order of the plates, which are printed and fixed one after another.
    const plates = [...big.matchAll(/^\| \d+ \| (\d+) \|/gm)].map((m) => Number(m[1]));
    expect(plates.length).toBeGreaterThan(5);
    expect(plates).toEqual([...plates].sort((p, q) => p - q));
    const small = guideOf(headAssembly());
    expect(small).not.toMatch(/batches|looks dim/);
  });

  it('lists every block, and draws every plate with its numbers', () => {
    const a = headAssembly();
    const md = guideOf(a);
    for (const p of a.pieces) expect(md).toMatch(new RegExp(`^\\| ${String(p.id)} \\|`, 'm'));
    const { nesting } = planKit(a, { meshPitchMm: 4 });
    for (let plate = 1; plate <= nesting.plateCount; plate++)
      expect(md).toMatch(new RegExp(`Plate ${String(plate)}[.,]`));
  });

  it('guide.html stands alone: nothing to fetch, no markup left over', () => {
    const files = buildKit(headAssembly(), { meshPitchMm: 4 });
    const html = files.find((f) => f.name === 'guide.html')?.content as string;
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).not.toMatch(/<link|<script|<img|url\(|https?:/);
    expect(html).toContain('@page');
    expect(html.replace(/<style>.*<\/style>/s, '')).not.toMatch(/\*\*|`/);
    for (const tag of ['table', 'ul', 'ol', 'figure', 'svg', 'g', 'main'])
      expect(html.split(new RegExp(`<${tag}[ >]`)).length, tag).toBe(
        html.split(`</${tag}>`).length,
      );
  });

  it('names only files the kit has', () => {
    const project = { settings: {}, seed: 1, pictures: { target: 'data:,x' } };
    for (const options of [{}, { project }]) {
      const files = buildKit(headAssembly(), { meshPitchMm: 4, ...options });
      const names = new Set(files.map((f) => f.name));
      const md = guideWords(files);
      for (const [, name] of md.matchAll(/`([\w-]+\.\w+)`/g)) expect(names, name).toContain(name);
      expect(names.has('project.json')).toBe('project' in options);
    }
  });
});

describe('kit problems', () => {
  it('reports a block that exceeds the printer as numbers, from the plan and the summary', () => {
    const a = headAssembly();
    const options: BuildKitOptions = { bed: { widthMm: 30, depthMm: 30, heightMm: 20 } };
    const { problems, summary, nesting } = planKit(a, { ...options, meshPitchMm: 4 });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems).toHaveLength(nesting.placements.filter((p) => p.oversized).length);
    for (const p of problems) {
      expect(p.code).toBe('block-too-big');
      expect(p.bedMm).toEqual({ width: 30, depth: 30, height: 20 });
      expect(p.over.length).toBeGreaterThan(0);
      for (const axis of p.over) expect(p.sizeMm[axis]).toBeGreaterThanOrEqual(p.bedMm[axis]);
    }
    expect(summariseKit(a, options)).toEqual(summary);
    expect(summariseKit(a)).toMatchObject({ blocks: a.pieces.length, problems: [], paper: 'a4' });
  });
});

describe('buildKit', () => {
  const a: Assembly = headAssembly();
  const files = buildKit(a, { bed: { widthMm: 120, depthMm: 120 } });

  it('has only what is printed, read or opened again', () => {
    const plates = files.filter((f) => /^plate-\d+\.stl$/.test(f.name));
    expect(plates.length).toBeGreaterThan(1);
    expect(files.filter((f) => !plates.includes(f)).map((f) => f.name)).toEqual([
      'guide.html',
      'template.pdf',
    ]);
    // Too small a bed for the gauge: the guide says to measure by hand.
    expect(guideWords(files)).toContain('it would not fit your printer');
    expect(buildKit(a, { meshPitchMm: 4 }).map((f) => f.name)).toContain('lamp-gauge.stl');
  });

  it('every STL header count matches its size, and every plate is watertight', () => {
    const plan = planKit(a, { bed: { widthMm: 120, depthMm: 120 } });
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
});
