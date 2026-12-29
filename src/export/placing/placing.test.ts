/** The base and the stencils: that they fit the bed, each other and the blocks, and print. */

import { beforeAll, describe, expect, it } from 'vitest';
import { rasterizeAssembly } from '../../core/heightfield';
import { meshBounds, meshOpenEdges, meshVolume, regionMesh } from '../../core/mesh';
import { bounds, centroid, pointInRing } from '../../core/polygon';
import { gridAtResolution, pixelToWorld } from '../../core/raster';
import { renderShadow } from '../../core/simulate';
import { type Assembly, type Ring, type Vec2 } from '../../core/types';
import { type BuildKitOptions, type KitPlan, makeKit, planKit, summariseKit } from '../index';
import { enlarged, headAssembly, heartHeadMosaic } from '../testAssembly';
import { fieldArea, lineField, regionArea, traceField } from './field';
import { BaseDrawing, type Drawing, StencilDrawing, accuracyOf, sectionMeshes } from './index';
import { BASE_MM } from './layers';
import { Nearest } from './nearest';
import { BED_EDGE_MM, HOLE_CLEARANCE_MM, MOST_SECTIONS, planPlacing } from './plan';
import { playOf } from './play';

const kitOptions = (placing: 'base' | 'stencil', side: number): BuildKitOptions => ({
  placing,
  bed: { widthMm: side, depthMm: side, heightMm: 250 },
  meshPitchMm: 4,
});

function drawn(
  a: Assembly,
  placing: 'base' | 'stencil',
  side: number,
  more = {},
): KitPlan & { sections: Drawing } {
  const plan = planKit(a, { ...kitOptions(placing, side), ...more });
  const { sections } = plan;
  if (!sections) throw new Error(`no ${placing}: ${JSON.stringify(plan.summary.placing.no)}`);
  return { ...plan, sections };
}

/** Points along a ring, a millimetre or less apart. */
const along = (ring: Ring): Vec2[] =>
  ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
    return Array.from({ length: n }, (_, k) => ({
      x: a.x + ((b.x - a.x) * k) / n,
      y: a.y + ((b.y - a.y) * k) / n,
    }));
  });
/** To the nearest edge of any of them, whichever side the point is on. */
function edgesOf(rings: readonly Ring[]): (p: Vec2) => number {
  const each = rings.map((r) => new Nearest([r], 12));
  return (p) => Math.min(12, ...each.map((n) => Math.abs(n.two(p).first.d)));
}
const inside = (rings: readonly Ring[], p: Vec2): boolean =>
  rings.filter((r) => pointInRing(r, p)).length % 2 === 1;

const CASES = [
  ['a scatter', headAssembly],
  ['a silhouette', heartHeadMosaic],
] as const;

describe('outlines from fields', () => {
  it('traces a bar with round ends to a hundredth of a millimetre', () => {
    const bar = lineField({ x: 0, y: 0 }, { x: 20, y: 0 }, 3);
    const box = { minX: -5, minY: -5, maxX: 25, maxY: 5 };
    const rings = traceField(bar, box, 0.25);
    expect(rings).toHaveLength(1);
    expect(regionArea(rings)).toBeCloseTo(120 + 9 * Math.PI, 0);
    for (const p of rings.flat()) expect(Math.abs(bar(p))).toBeLessThan(0.02);
    expect(fieldArea(bar, box, 0.5)).toBeCloseTo(120 + 9 * Math.PI, -1);
  });

  it('makes a closed plate with a hole of the right volume', () => {
    const square = (h: number): Vec2[] => [
      { x: -h, y: -h },
      { x: h, y: -h },
      { x: h, y: h },
      { x: -h, y: h },
    ];
    const mesh = regionMesh([square(10), square(4).reverse()], 0, 2);
    expect(meshOpenEdges(mesh)).toBe(0);
    expect(meshVolume(mesh)).toBeCloseTo(2 * (400 - 64), 6);
  });
});

describe('sections', () => {
  for (const [name, assembly] of CASES)
    for (const way of ['base', 'stencil'] as const)
      it(`${name}, ${way}: every block is in one section, and every section fits beds of 180 to 350 mm`, () => {
        const a = assembly();
        for (const side of [180, 220, 256, 300, 350]) {
          const { sections, nesting, summary } = drawn(a, way, side);
          const { plan } = sections;
          const ids = plan.sections.flatMap((s) => [...s.blocks]).sort((p, q) => p - q);
          expect(ids).toEqual(a.pieces.map((_, i) => i));
          expect(summary.placing).toMatchObject({ way, sections: plan.sections.length, no: null });
          expect(summary.plates).toBe(plan.sections.length * (way === 'base' ? 1 : 2));
          plan.sections.forEach((section, s) => {
            const outline = sections.outline(s);
            const b = bounds(outline.flat());
            expect(b.maxX - b.minX).toBeLessThanOrEqual(side - 2 * BED_EDGE_MM + 0.01);
            expect(b.maxY - b.minY).toBeLessThanOrEqual(side - 2 * BED_EDGE_MM + 0.01);
            for (const p of nesting.placements.filter((q) => q.plate === section.number)) {
              expect(Math.min(p.min.x, p.min.y)).toBeGreaterThanOrEqual(BED_EDGE_MM);
              expect(Math.max(p.max.x, p.max.y)).toBeLessThanOrEqual(side - BED_EDGE_MM);
            }
          });
        }
      }, 60_000);

  it('comes to more of them on a small bed than on a large one', () => {
    const count = (side: number): number =>
      summariseKit(heartHeadMosaic(), kitOptions('base', side)).placing.sections;
    expect(count(350)).toBe(1);
    expect(count(120)).toBeGreaterThan(1);
  });

  it('gives the same sections and outlines every time', () => {
    const of = (): unknown => {
      const { sections } = drawn(headAssembly(), 'base', 180);
      return sections.plan.sections.map((_, i) => sections.outline(i));
    };
    expect(of()).toEqual(of());
  });
});

describe('the base', () => {
  let plan: KitPlan & { sections: Drawing };
  let base: BaseDrawing;
  let outlines: Ring[][];
  beforeAll(() => {
    // A bed small enough for several sections.
    plan = drawn(heartHeadMosaic(), 'base', 130);
    if (!(plan.sections instanceof BaseDrawing)) throw new Error('not a base');
    base = plan.sections;
    outlines = base.plan.sections.map((_, i) => base.outline(i));
  });

  it('has no joint through a block: each stands on its own section whole, on no other', () => {
    expect(outlines.length).toBeGreaterThan(1);
    const { blocks } = base.plan.input;
    base.plan.sections.forEach((section, s) => {
      for (const i of section.blocks) {
        const block = blocks[i];
        if (!block) throw new Error('lost');
        for (const p of along(block.ring)) {
          const others = outlines.filter((o, k) => k !== s && inside(o, p));
          // Only a tongue reaches in under a block of another section.
          if (others.length > 0)
            expect(base.keys.some((k) => k.block === i && k.tongue(p) <= 0.05)).toBe(true);
          else if (!base.keys.some((k) => k.block === i && k.tongue(p) < 0.3))
            expect(inside(outlines[s] ?? [], p), `block ${String(block.id)}`).toBe(true);
        }
      }
    });
  });

  it('joints keep their clearance: 0.3 mm between sections, 0.2 mm round a tongue, all within a tenth', () => {
    outlines.forEach((outline, s) => {
      const others = outlines.flatMap((o, k) => (k === s ? [] : o));
      const near = edgesOf(others);
      let least = Infinity;
      for (const p of outline.flatMap(along)) {
        expect(outlines.some((o, k) => k !== s && inside(o, p))).toBe(false);
        least = Math.min(least, near(p));
      }
      expect(least).toBeGreaterThan(0.1);
      expect(least).toBeLessThan(0.35);
    });
  });

  it('has a tongue between sections that meet, under a block with room for it', () => {
    expect(base.keys.length).toBeGreaterThan(0);
    for (const key of base.keys) {
      expect(key.from).toBeLessThan(key.to);
      expect(base.plan.sectionOf[key.block]).toBe(key.to);
      const tip = { x: key.at.x + 4 * key.dir.x, y: key.at.y + 4 * key.dir.y };
      expect(inside(outlines[key.from] ?? [], tip)).toBe(true);
      expect(inside(outlines[key.to] ?? [], tip)).toBe(false);
    }
  });

  it('is closed, lies flat on the bed and leaves every block as high as it was', () => {
    const meshes = sectionMeshes(base, plan.meshes);
    meshes.forEach((mesh, s) => {
      expect(meshOpenEdges(mesh)).toBe(0);
      expect(meshVolume(mesh)).toBeGreaterThan(0);
      const { min, max } = meshBounds(mesh);
      expect(min.z).toBe(0);
      expect(Math.min(min.x, min.y)).toBeGreaterThanOrEqual(BED_EDGE_MM - 0.01);
      expect(Math.max(max.x, max.y)).toBeLessThanOrEqual(130 - BED_EDGE_MM + 0.01);
      const own = plan.manifest.pieces.filter((p) => p.plate === s + 1);
      const alone = own.map(({ id }) => meshBounds(plan.meshes.get(id) ?? mesh).max.z);
      expect(max.z).toBeCloseTo(Math.max(...alone), 5);
    });
  });

  it('changes the shadow nowhere but right beside the plate itself', () => {
    const { scene, profile, pieces } = headAssembly();
    const { sections } = drawn(headAssembly(), 'base', 180);
    if (!(sections instanceof BaseDrawing)) throw new Error('not a base');
    const hf = rasterizeAssembly(scene, profile, pieces, 1);
    const rings = sections.plan.sections.flatMap((_, i) => sections.outline(i));
    const at = (i: number): Vec2 =>
      pixelToWorld(hf.grid, i % hf.grid.width, Math.floor(i / hf.grid.width));
    const heights = hf.heights.map((h, i) => (h === 0 && inside(rings, at(i)) ? BASE_MM : h));
    const ids = hf.ids.map((id, i) => (id < 0 && (heights[i] ?? 0) > 0 ? pieces.length : id));
    const grid = gridAtResolution(scene.board, 1);
    const before = renderShadow(scene, hf, grid);
    const after = renderShadow(scene, { ...hf, heights, ids }, grid);
    const plate = edgesOf(rings);
    let beside = 0;
    before.data.forEach((d, i) => {
      if ((ids[i] ?? -1) >= 0 || Math.abs(d - (after.data[i] ?? 0)) <= 0.1) return;
      beside++;
      expect(plate(at(i))).toBeLessThan(6);
    });
    expect(beside).toBeLessThan(0.002 * before.data.length);
  });

  it('goes round fittings of 30 to 400 mm, on a bed of 180 mm', () => {
    const { scene, pieces } = headAssembly();
    for (const fittingMm of [30, 60, 120, 250, 400]) {
      // The blocks pushed out from the lamp until they clear the fitting.
      const blocks = pieces.map((p) => {
        const c = centroid(p.footprint);
        const [dx, dy] = [c.x - scene.lamp.x, c.y - scene.lamp.y];
        const r = Math.hypot(dx, dy);
        const k = (r + fittingMm / 2) / r - 1;
        return {
          id: p.id,
          ring: p.footprint.map((q) => ({ x: q.x + dx * k, y: q.y + dy * k })),
        };
      });
      const choice = planPlacing('base', {
        blocks,
        lamp: scene.lamp,
        openingMm: fittingMm / 2,
        bed: { width: 180, depth: 180 },
        ringHalfMm: null,
      });
      if (!choice.ok) {
        // Only where the blocks are flung so far out that it takes too many.
        expect(choice.no.why).toBe('too-many-sections');
        expect(fittingMm).toBeGreaterThan(120);
        continue;
      }
      const round = new BaseDrawing(choice.plan, () => 10);
      choice.plan.sections.forEach((_, s) => {
        for (const p of round.outline(s).flat())
          expect(Math.hypot(p.x - scene.lamp.x, p.y - scene.lamp.y)).toBeGreaterThan(
            fittingMm / 2 - 0.03,
          );
      });
    }
  });
});

describe('the stencils', () => {
  for (const [name, assembly] of CASES)
    it(`${name}: every hole takes its block with 0.2 mm to spare all round, and lets go of it upward`, () => {
      const { sections, meshes } = drawn(assembly(), 'stencil', 180);
      if (!(sections instanceof StencilDrawing)) throw new Error('not a stencil');
      const { plan } = sections;
      plan.sections.forEach((section, s) => {
        const frame = sections.outline(s);
        const wall = edgesOf(frame);
        for (const i of [...section.blocks, ...section.holds])
          for (const p of along(plan.input.blocks[i]?.ring ?? [])) {
            expect(inside(frame, p)).toBe(false);
            expect(wall(p)).toBeGreaterThan(HOLE_CLEARANCE_MM - 0.05);
          }
        for (const i of section.blocks) {
          const ring = plan.input.blocks[i]?.ring ?? [];
          const gaps = along(ring).map((p) => wall(p));
          // It holds the block, too: most of the way round the wall is right there.
          gaps.sort((p, q) => p - q);
          expect(gaps[Math.floor(gaps.length / 4)]).toBeLessThan(HOLE_CLEARANCE_MM + 0.05);
        }
      });
      for (const mesh of [...sectionMeshes(sections, meshes), ...meshes.values()]) {
        expect(meshOpenEdges(mesh)).toBe(0);
        expect(meshVolume(mesh)).toBeGreaterThan(0);
        expect(meshBounds(mesh).min.z).toBe(0);
      }
    }, 60_000);

  it('holds each after the first by blocks that stand already', () => {
    const { sections } = drawn(heartHeadMosaic(), 'stencil', 130);
    const { plan } = sections;
    expect(plan.sections.length).toBeGreaterThan(1);
    plan.sections.slice(1).forEach((section, k) => {
      expect(section.holds.length).toBeGreaterThan(0);
      for (const i of section.holds) expect(plan.sectionOf[i]).toBeLessThan(k + 1);
    });
  });

  it('puts the number of a block under it, and most beside the holes too', () => {
    const { sections } = drawn(headAssembly(), 'stencil', 180);
    if (!(sections instanceof StencilDrawing)) throw new Error('not a stencil');
    const numbered = sections.plan.sections.flatMap((_, i) => sections.numbers(i).blocks);
    expect(new Set(numbered).size).toBe(numbered.length);
    expect(numbered.length).toBeGreaterThan(headAssembly().pieces.length / 2);
  });
});

describe('how exact it is', () => {
  it('finds the play of a square in a square hole, and lets an open side go', () => {
    const square: Ring = [
      { x: -10, y: -10 },
      { x: 10, y: -10 },
      { x: 10, y: 10 },
      { x: -10, y: 10 },
    ];
    const hole = (p: Vec2): number => 10.2 - Math.max(Math.abs(p.x), Math.abs(p.y));
    const { at } = playOf([square], hole);
    expect(at({ x: 0, y: 0 })).toBeCloseTo(0.2 * Math.SQRT2, 1);
    // Farther out a turn adds to it.
    expect(at({ x: 100, y: 0 })).toBeGreaterThan(1);
    const slot = (p: Vec2): number => 10.2 - Math.abs(p.y);
    expect(playOf([square], slot).at({ x: 0, y: 0 })).toBeGreaterThanOrEqual(5);
  });

  it('keeps every block of a small picture within 3 mm on the smallest bed', () => {
    for (const [, assembly] of CASES)
      for (const way of ['base', 'stencil'] as const) {
        const { mm, setBy } = accuracyOf(drawn(assembly(), way, 180).sections);
        expect(mm).toBeLessThan(3);
        expect(setBy[0]).toBe('marks');
      }
  });
});

describe('what cannot be made', () => {
  const noOf = (a: Assembly, options: BuildKitOptions): unknown => {
    const { placing, plates } = summariseKit(a, options);
    expect(placing).toMatchObject({ way: 'paper', sections: 0, grams: 0 });
    expect(plates).toBeGreaterThan(0);
    return placing.no;
  };

  it('says why, and the kit is the paper one', () => {
    const a = headAssembly();
    expect(noOf(enlarged(20), kitOptions('base', 180))).toMatchObject({ why: 'block-too-big' });
    expect(noOf(a, kitOptions('base', 45))).toMatchObject({ why: expect.any(String) as string });
    const kit = makeKit(enlarged(20), { ...kitOptions('base', 180), meshPitchMm: 200 });
    const names = kit.files.map((f) => f.name);
    expect(names).toContain('plate-1.stl');
    expect(names.some((n) => /^(?:base|stencil)-/.test(n))).toBe(false);
    const md = kit.files.find((f) => f.name === 'guide.md')?.content as string;
    expect(md).toContain('**This kit has no printed base.**');
    expect(md).toContain('Mark where the blocks go');
  });

  it('refuses gaps too narrow for a wall, and more sections than hold together', () => {
    const square = (x: number, y: number, side: number): Ring => [
      { x, y },
      { x: x + side, y },
      { x: x + side, y: y + side },
      { x, y: y + side },
    ];
    const input = {
      lamp: { x: 0, y: 0 },
      openingMm: 15,
      bed: { width: 180, depth: 180 },
      ringHalfMm: null,
    };
    const close = [
      { id: 0, ring: square(20, 0, 20) },
      { id: 1, ring: square(40.7, 0, 20) },
    ];
    expect(planPlacing('stencil', { ...input, blocks: close })).toMatchObject({
      ok: false,
      no: { why: 'gap-too-narrow' },
    });
    expect(planPlacing('base', { ...input, blocks: close }).ok).toBe(true);
    const many = Array.from({ length: 36 }, (_, i) => ({
      id: i,
      ring: square(100 * (i % 6) + 30, 100 * Math.floor(i / 6), 98),
    }));
    expect(planPlacing('base', { ...input, blocks: many })).toMatchObject({
      ok: false,
      no: { why: 'too-many-sections', most: MOST_SECTIONS },
    });
  });
});

describe('a picture of a metre or more', () => {
  // Blocks far from each other: long strips, and sections that go by marks made by hand.
  it.each(['base', 'stencil'] as const)(
    'has marks by hand for what the joints of a %s do not hold, made before the ring is off',
    (placing) => {
      const kit = makeKit(enlarged(2.6), {
        ...kitOptions(placing, 180),
        meshPitchMm: 30,
        mounting: 'surface',
        holderDiameterMm: 60,
      });
      const { sections } = drawn(enlarged(2.6), placing, 180, {
        mounting: 'surface',
        holderDiameterMm: 60,
      });
      const { setBy } = accuracyOf(sections);
      const md = kit.files.find((f) => f.name === 'guide.md')?.content as string;
      const byHand = setBy.filter((s) => s === 'table').length;
      expect(byHand).toBeGreaterThan(0);
      expect(md.match(/goes on marks:/g) ?? []).toHaveLength(byHand);
      expect(md.indexOf('by hand first')).toBeLessThan(md.indexOf('Then take the ring off'));
    },
    60_000,
  );
});

describe('the kit', () => {
  const guideOf = (options: BuildKitOptions): { md: string; names: string[] } => {
    const { files } = makeKit(headAssembly(), { ...options, meshPitchMm: 4 });
    return {
      md: files.find((f) => f.name === 'guide.md')?.content as string,
      names: files.map((f) => f.name),
    };
  };

  it('with a base: the blocks are on it, and paper is what to fall back on', () => {
    const { md, names } = guideOf(kitOptions('base', 180));
    expect(names).toContain('base-1.stl');
    expect(names.some((n) => n.startsWith('plate-'))).toBe(false);
    expect(names).toEqual(expect.arrayContaining(['template.pdf', 'placement.csv']));
    expect(md).toContain('Print the base and the blocks');
    expect(md).not.toContain('Mark where the blocks go');
    expect(md.indexOf('## Place blocks by hand')).toBeGreaterThan(md.indexOf('Check the shadow'));
    for (const [, name] of md.matchAll(/`([\w-]+\.\w+)`/g)) expect(names, name).toContain(name);
  });

  it('with stencils: each has the plate of its blocks beside it', () => {
    const { md, names } = guideOf(kitOptions('stencil', 180));
    const n = names.filter((f) => /^stencil-\d+\.stl$/.test(f)).length;
    expect(n).toBeGreaterThan(0);
    expect(names.filter((f) => /^plate-\d+\.stl$/.test(f))).toHaveLength(n);
    expect(md).toContain('It goes in one way round');
    for (const [, name] of md.matchAll(/`([\w-]+\.\w+)`/g)) expect(names, name).toContain(name);
  });

  it('on a wall or ceiling: set by the sides of the ring, with the bulb out', () => {
    const wall = { mounting: 'surface', holderDiameterMm: 60 } as const;
    const { md } = guideOf({ ...kitOptions('base', 180), ...wall });
    expect(md).toContain('carry two of its sides on with tape');
    expect(md).toContain('Fix the base');
    expect(md).not.toMatch(/\bglue\b/i);
    const { sections, measuring } = drawn(headAssembly(), 'base', 180, wall);
    const { lamp } = headAssembly().scene;
    expect(sections.plan.lines[0]?.at.x).toBeCloseTo(lamp.x + (measuring.ring?.halfMm ?? 0), 9);
  });

  it('records the choice in assembly.json', () => {
    const { manifest } = drawn(headAssembly(), 'base', 180);
    expect(manifest.placing).toMatchObject({ asked: 'base', way: 'base', no: null });
    expect(manifest.placing.grams).toBeGreaterThan(0);
  });
});
