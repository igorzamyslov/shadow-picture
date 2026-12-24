import { describe, expect, it } from 'vitest';
import { meshBounds, meshOpenEdges, meshVolume, pieceMesh, triangleCount } from '../core/mesh';
import { area, bounds, centroid, pointInRing } from '../core/polygon';
import { type Assembly, type Piece } from '../core/types';
import {
  GNOMON_FOOT_LENGTH_MM,
  GNOMON_FOOT_THICKNESS_MM,
  GNOMON_FOOT_WIDTH_MM,
  GNOMON_POST_MM,
  gaugeWorks,
  gnomonMesh,
  gnomonSpec,
  lampHeightFromShadow,
  shadowTipRadius,
} from './gnomon';
import { stringTolerance } from './guide';
import { type BuildKitOptions, buildKit, planKit, summariseKit } from './index';
import { toJson } from './manifest';
import {
  DEFAULT_NOTCH_DEPTH_MM,
  DEFAULT_NOTCH_WIDTH_MM,
  orientationMark,
  partMesh,
  printedFootprint,
} from './parts';
import { type Placement, nestParts, plateMesh } from './plate';
import { escapeXml } from './svg';
import { templateSvg, templateTransform } from './template';
import { enlarged, headAssembly, heartHeadMosaic, troubledAssembly } from './testAssembly';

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

function fileText(a: Assembly, name: string, options: BuildKitOptions = {}): string {
  const content = buildKit(a, { meshPitchMm: 4, ...options }).find((f) => f.name === name)?.content;
  if (typeof content !== 'string') throw new Error(`no text file ${name}`);
  return content;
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
      const svg = templateSvg(m.scene, planKit(m, { meshPitchMm: 4 }).drawing);
      const toSvg = templateTransform(m.scene, 25);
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
        const tick = new RegExp(
          `id="piece-${String(piece.id)}"[^>]*><path [^>]*/><line x1="([\\d.]+)" y1="([\\d.]+)" x2="([\\d.]+)" y2="([\\d.]+)"[^>]*class="orientation"`,
        ).exec(svg);
        expect(tick, id).not.toBeNull();
        const p0 = toSvg(mark.point);
        const p1 = toSvg({ x: mark.point.x + mark.outward.x, y: mark.point.y + mark.outward.y });
        const [x1, y1, x2, y2] = [1, 2, 3, 4].map((i) => Number(tick?.[i]));
        expect(Math.hypot((x1 ?? NaN) - p0.x, (y1 ?? NaN) - p0.y), id).toBeLessThan(0.002);
        expect(
          ((x2 ?? NaN) - (x1 ?? NaN)) * (p1.x - p0.x) + ((y2 ?? NaN) - (y1 ?? NaN)) * (p1.y - p0.y),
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
    const md = fileText(m, 'guide.md');
    expect(md).toMatch(/^\| 999 \* \|/m);
    expect(md).toContain('Block 999 has no groove');
    expect(planKit(m).manifest.pieces.find((p) => p.id === 999)).toMatchObject({
      groove: false,
      orientationMark: null,
      placement: { point: 'nearest corner' },
    });
    const svg = templateSvg(m.scene, planKit(m, { meshPitchMm: 4 }).drawing);
    expect(svg).toMatch(/id="piece-999"[^]*?class="no-groove"[^>]*>no groove/);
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
    for (const lz of [35, 40, 47.5])
      expect(lampHeightFromShadow(spec, shadowTipRadius(spec, lz))).toBeCloseTo(lz, 9);
    // At Lz = 40: R = 40·40/15.
    expect(shadowTipRadius(spec, 40)).toBeCloseTo(1600 / 15, 9);
    expect(lampHeightFromShadow(spec, 30)).toBeNaN();
  });
});

describe('template.svg', () => {
  const a = headAssembly();
  const svg = templateSvg(a.scene, planKit(a, { holderDiameterMm: 32, meshPitchMm: 4 }).drawing);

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
    const highest = [...a.pieces].sort(
      (p, q) => centroid(q.footprint).y - centroid(p.footprint).y,
    )[0];
    if (!highest) throw new Error('fixture');
    const label = new RegExp(
      `<g id="piece-${String(highest.id)}"[^>]*>.*?<text x="[\\d.]+" y="([\\d.]+)"`,
    ).exec(svg);
    const ys = [...svg.matchAll(/<g id="piece-\d+"[^>]*>.*?<text x="[\d.]+" y="([\d.]+)"/g)].map(
      (m) => Number(m[1]),
    );
    expect(Number(label?.[1])).toBe(Math.min(...ys));
  });

  it('draws every piece exactly once with its id, tick and outline', () => {
    for (const p of a.pieces) {
      expect(svg.split(`id="piece-${String(p.id)}"`)).toHaveLength(2);
      expect(svg).toMatch(
        new RegExp(
          `id="piece-${String(p.id)}"[^>]*><path d="M[^"]+Z"[^>]*/><line[^>]*class="orientation"[^>]*/><text[^>]*>${String(p.id)}</text>`,
        ),
      );
    }
  });

  it('draws the lamp hole at the configured diameter, a centre cross and the gnomon', () => {
    expect(svg).toMatch(/<g id="lamp-hole"[^]*?<circle [^>]*r="16"/);
    expect(svg).toContain('>Ø32<');
    expect(svg).toContain('<g id="up"');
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
    const parsed = JSON.parse(JSON.stringify(plan.manifest)) as {
      metrics: { iouBeyondCluster: unknown };
    };
    expect(parsed.metrics.iouBeyondCluster).toBeNull();
    expect(JSON.parse(JSON.stringify(plan.manifest))).toEqual(plan.manifest);
  });

  it('records the seed, the settings and what else the assembly says about its solve', () => {
    const project = {
      settings: { gapMm: 1, threshold: 'auto' },
      seed: 42,
      pictures: { target: 'data:,x' },
    };
    const reasons = [{ code: 'lamp-off-picture' }] as const;
    const solved = { ...headAssembly(), reasons };
    const { manifest } = planKit(solved, { project, meshPitchMm: 4 });
    expect(manifest).toMatchObject({
      seed: 42,
      settings: project.settings,
      clusterSize: solved.clusterSize,
      solve: { reasons: [{ code: 'lamp-off-picture' }] },
    });
    // The raster behind the figures is not a solve option.
    expect(JSON.stringify(manifest.solve)).not.toContain('shadow');
    expect(planKit(solved, { meshPitchMm: 4 }).manifest.seed).toBeNull();
  });
});

describe('the guide', () => {
  it('says every reported problem in plain words, and keeps the raw notes in assembly.json', () => {
    const a = troubledAssembly();
    const md = fileText(a, 'guide.md');
    expect(md).toContain('## Good to know');
    expect(md).toContain('A little of the outline has no block to draw it');
    expect(md).toContain('1 detail of the picture stays lit');
    expect(md).toContain('Make it 1.4 times bigger in the app');
    expect(md).toContain('4.2 % of the silhouette sticks out');
    expect(md).not.toContain('a <note>');
    expect(md).not.toContain('no chip fits');
    expect(fileText(a, 'assembly.json')).toContain('no chip fits this feature');
    expect(fileText(headAssembly(), 'guide.md')).not.toContain('Good to know');
  });

  it('puts the lamp before the blocks, and sends the builder to the app, not to a formula', () => {
    const md = fileText(headAssembly(), 'guide.md');
    const order = [
      'Print the gauge',
      'Cut the lamp hole',
      'Measure the light',
      'Set the height in the app',
      'Print the blocks',
      'Mark where the blocks go',
      'Glue the blocks',
      'Check the shadow',
    ].map((s, i) => md.indexOf(`### Step ${String(i + 1)}. ${s}`));
    expect(Math.min(...order)).toBeGreaterThan(0);
    expect([...order].sort((p, q) => p - q)).toEqual(order);
    expect(md).toContain('press "Set height"');
    expect(md).not.toMatch(/Lz|h·R/);
  });

  it('measures a tall lamp directly, where the gauge would say nothing', () => {
    const base = headAssembly();
    const tall: Assembly = {
      ...base,
      scene: { ...base.scene, lamp: { ...base.scene.lamp, heightMm: 200 } },
    };
    const md = fileText(tall, 'guide.md');
    expect(md).toContain('### Step 1. Cut the lamp hole');
    expect(md).not.toContain('Print the gauge');
    expect(md).toContain('200 mm, within 5 mm');
    expect(gaugeWorks(gnomonSpec(), 40, 150)).toBe(true);
    expect(gaugeWorks(gnomonSpec(), 40, 100)).toBe(false);
    expect(gaugeWorks(gnomonSpec(), 25, 1e6)).toBe(false);
  });

  it('for a wall or ceiling speaks of no board, no hole and no holder from behind', () => {
    const a = headAssembly();
    const options = { mounting: 'surface', holderDiameterMm: 100 } as const;
    const md = fileText(a, 'guide.md', options);
    expect(md).not.toMatch(/\bboard\b|\bhole\b|from behind|\bglue\b/i);
    const order = [
      'Print the gauge',
      'Mark the middle of the lamp',
      'Measure the light',
      'Set the height in the app',
      'Print the blocks',
      'Mark where the blocks go',
      'Fix the blocks',
      'Check the shadow',
    ].map((s, i) => md.indexOf(`### Step ${String(i + 1)}. ${s}`));
    expect(Math.min(...order)).toBeGreaterThan(0);
    // The string is the way, whatever the number of pages; paper is the other one.
    expect(md.indexOf('With a string from the lamp')).toBeLessThan(
      md.indexOf('With paper instead'),
    );
    expect(md).toContain('`template.pdf` is optional');
    expect(md).toContain('At most 100 mm wide');
    const { manifest, drawing } = planKit(a, { ...options, meshPitchMm: 4 });
    const heaviest = manifest.pieces.reduce((m, p) => (p.massGrams > m.massGrams ? p : m));
    expect(md).toContain(`The heaviest block is number ${String(heaviest.id)}`);
    expect(manifest).toMatchObject({ mounting: 'surface', lampHole: { diameterMm: 100 } });
    // The drawings: no edges of a board, and a fitting where the hole was.
    expect(drawing.some((g) => g.id === 'board')).toBe(false);
    const svg = fileText(a, 'template.svg', options);
    expect(svg).toContain('>fitting<');
    expect(svg.replace(/id="[^"]*"/g, '')).not.toMatch(/\bboard\b|\bhole\b/i);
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
    const md = fileText(enlarged(20), 'guide.md', { meshPitchMm: 200 });
    expect(md).not.toContain('0.5 mm on');
    expect(md).toMatch(/Blocks: within \d+ mm with the string, or \d+ mm with paper/);
    expect(md).toContain('the most care with the outermost blocks');
  });

  it('splits a job of many plates into batches, and asks for a brighter bulb over it', () => {
    const big = fileText(enlarged(20), 'guide.md', { meshPitchMm: 200, mounting: 'surface' });
    expect(big).toContain('### Work in batches');
    expect(big).toContain('an ordinary bulb looks dim');
    const small = fileText(headAssembly(), 'guide.md');
    expect(small).not.toMatch(/batches|looks dim/);
  });

  it('lists every block, in both formats', () => {
    const a = headAssembly();
    const md = fileText(a, 'guide.md');
    const html = fileText(a, 'guide.html');
    for (const p of a.pieces) {
      expect(md).toMatch(new RegExp(`^\\| ${String(p.id)} \\|`, 'm'));
      expect(html).toContain(`<tr><td>${String(p.id)}</td>`);
    }
  });

  it('guide.html stands alone: nothing to fetch, no markup left over', () => {
    const html = fileText(headAssembly(), 'guide.html');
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
      const md = files.find((f) => f.name === 'guide.md')?.content as string;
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
  const byName = new Map(files.map((f) => [f.name, f]));

  it('emits plates, plate maps, template, gnomon and the manifest', () => {
    const plates = files.filter((f) => /^plate-\d+\.stl$/.test(f.name));
    expect(plates.length).toBeGreaterThan(1);
    expect(files.filter((f) => /^plate-\d+\.svg$/.test(f.name))).toHaveLength(plates.length);
    for (const name of [
      'guide.html',
      'guide.md',
      'template.pdf',
      'template.svg',
      'placement.csv',
      'gnomon.stl',
      'assembly.json',
    ])
      expect(byName.has(name), name).toBe(true);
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

  it('places every part on its plate where the manifest says', () => {
    const manifest = JSON.parse(byName.get('assembly.json')?.content as string) as ReturnType<
      typeof planKit
    >['manifest'];
    for (const p of manifest.pieces) {
      const piece = a.pieces.find((q) => q.id === p.id);
      if (!piece) throw new Error('lost');
      const c = centroid(piece.footprint);
      expect(c.x + p.plateOffset.x).toBeCloseTo(p.platePosition.x, 0);
      const moved = piece.footprint.map((q) => ({
        x: q.x + p.plateOffset.x,
        y: q.y + p.plateOffset.y,
      }));
      expect(pointInRing(moved, { x: p.platePosition.x, y: p.platePosition.y })).toBe(true);
    }
  });
});
