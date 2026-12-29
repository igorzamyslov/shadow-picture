/**
 * The stencil: a flat frame with a hole for every block, 0.2 mm wider than the
 * block on every side. It lies on the board, the blocks are glued in its holes,
 * and it is lifted off. Blocks have upright walls, so nothing holds it down.
 *
 * Where the blocks need more than one stencil they are used one after another,
 * and each has holes, or parts of holes, for the blocks along its edge that
 * stand already. So the next stencil is held by blocks that are glued down, on
 * all the sides it shares with earlier ones, and the last one only goes on when
 * the round has closed as it should.
 *
 * The groove of a block has its counterpart in the hole: a small tooth, so that
 * a block goes in one way round even where its outline would allow another.
 */

import { type TriangleMesh, mergeMeshes, regionMesh } from '../../core/mesh';
import { type Bounds, bounds, signedArea, toCounterClockwise } from '../../core/polygon';
import { type Ring, type Vec2 } from '../../core/types';
import { SINK_MM, cellSolid } from '../raised';
import { type Field, anyOf, fieldArea, lineField, traceField } from './field';
import { Nearest } from './nearest';
import { COLLAR_MM, HOLE_CLEARANCE_MM, type PlacingPlan, STANDS_OUT_MM } from './plan';
import {
  add,
  cellsField,
  type Mark,
  labelStrokes,
  openingMark,
  placeLabel,
  bedBox,
  boxField,
  searchBox,
  sectionExtent,
  stripOwner,
  unit,
} from './shapes';

export const STENCIL_MM = 2.4;
export const RAISED_MM = 0.6;
/** Corners of a hole are cut out a little further: a nozzle rounds them, and a block's bulge. */
const CORNER_RELIEF_MM = 0.2;
const STRIP_HALF_MM = 4;
/** Between two blocks of other stencils the frame reaches in only this far, or it would end in splinters. */
const FOREIGN_REACH_MM = 3;
const FOREIGN_GAP_MM = 4;
const PITCH_MM = 0.25;
const SAMPLE_MM = 2;
/** The raised lines that are set over those on the board. */
const LINE_HALF_MM = 0.5;
const LEAST_LINE_MM = 3;

/** Corners that stick out of a block sharply enough to jam. */
function sharpCorners(ring: Ring): Vec2[] {
  return ring.filter((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length] ?? p;
    const b = ring[(i + 1) % ring.length] ?? p;
    const [u, v] = [unit(a, p), unit(p, b)];
    return Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y) > 0.6;
  });
}

export class StencilDrawing {
  private readonly nearest: Nearest;
  private readonly corners: readonly (readonly Vec2[])[];
  private readonly shapes = new Map<number, Field>();

  constructor(readonly plan: PlacingPlan) {
    const { blocks } = plan.input;
    this.nearest = new Nearest(
      blocks.map((b) => b.ring),
      STANDS_OUT_MM.stencil + 4,
    );
    this.corners = blocks.map((b) => sharpCorners(b.ring));
  }

  /** Where on the board the bed is under this stencil when it is printed. */
  bedOf(section: number): Bounds {
    return bedBox(this.plan, sectionExtent(this.plan, section));
  }

  private boxOf(section: number): Bounds {
    return searchBox(sectionExtent(this.plan, section), this.bedOf(section));
  }

  private plain(section: number): Field {
    const { plan, corners } = this;
    const { lamp, openingMm } = plan.input;
    const { sectionOf } = plan;
    const mine = (k: number): boolean => sectionOf[k] === section;
    const other = (k: number): boolean => sectionOf[k] !== section;
    const strips: Field[] = [];
    for (const l of plan.strips) {
      if (stripOwner(plan, l) !== section) continue;
      strips.push(lineField(l.from, l.to, STRIP_HALF_MM));
    }
    const held = plan.sections[section]?.holds ?? [];
    strips.push((p) => {
      const near = this.nearest.two(p, (k) => held.includes(k)).first;
      return near.d - COLLAR_MM;
    });
    const strip = anyOf(strips);
    const bed = boxField(this.bedOf(section));
    return (p) => {
      const { first, second } = this.nearest.two(p);
      const own = mine(first.block) ? first : this.nearest.two(p, mine).first;
      const foreign = this.nearest.two(p, other);
      const splinters = Math.min(
        own.d - FOREIGN_REACH_MM,
        (FOREIGN_GAP_MM - foreign.first.d - foreign.second.d) / 2,
      );
      const covered = Math.min(Math.max(own.d - STANDS_OUT_MM.stencil, splinters), strip(p));
      let hole = HOLE_CLEARANCE_MM - first.d;
      for (const k of [first.block, second.block])
        for (const c of corners[k] ?? [])
          hole = Math.max(
            hole,
            HOLE_CLEARANCE_MM + CORNER_RELIEF_MM - Math.hypot(p.x - c.x, p.y - c.y),
          );
      const opening = openingMm - Math.hypot(p.x - lamp.x, p.y - lamp.y);
      return Math.max(covered, hole, opening, bed(p));
    };
  }

  /**
   * Where the frame lies over the lines it is set by. There it has a raised line of its
   * own; the one on the board shows in the holes and past the edge, and the two must meet.
   */
  lines(section: number): { readonly from: Vec2; readonly to: Vec2; readonly line: number }[] {
    const { plan } = this;
    const shape = this.shape(section);
    const box = boxField(this.boxOf(section));
    return plan.lines.flatMap(({ at, dir }, line) => {
      const spans: { from: Vec2; to: Vec2; line: number }[] = [];
      let from: number | null = null;
      const far = this.far();
      for (let r = -far; r <= far; r += 0.25) {
        const p = add(at, dir, r);
        const on = box(p) < 0 && Math.max(shape(p), shape(add(p, { x: -dir.y, y: dir.x }, 1))) < 0;
        if (on) from ??= r;
        else if (from !== null) {
          if (r - from > LEAST_LINE_MM)
            spans.push({ from: add(at, dir, from), to: add(at, dir, r - 0.25), line });
          from = null;
        }
      }
      return spans;
    });
  }

  /** What this stencil is set by when no block that stands already holds it. */
  marks(section: number): Mark[] {
    return [
      ...openingMark(this.plan, section, STANDS_OUT_MM.stencil),
      ...this.lines(section).flatMap(({ from, to, line }) => [
        { at: from, line },
        { at: to, line },
      ]),
    ];
  }

  /** The stencils whose blocks this one goes round. */
  holders(section: number): number[] {
    const { sectionOf, sections } = this.plan;
    return [...new Set((sections[section]?.holds ?? []).map((i) => sectionOf[i] ?? 0))];
  }

  private far(): number {
    const { blocks, lamp } = this.plan.input;
    const r = blocks.flatMap((b) => b.ring.map((q) => Math.hypot(q.x - lamp.x, q.y - lamp.y)));
    return r.reduce((a, b) => Math.max(a, b), 0) + STANDS_OUT_MM.stencil + 4;
  }

  private shape(section: number): Field {
    const known = this.shapes.get(section);
    if (known) return known;
    const made = this.plain(section);
    this.shapes.set(section, made);
    return made;
  }

  /** The frame seen from above: its outline and its holes. */
  outline(section: number): Ring[] {
    const rings = traceField(this.shape(section), this.boxOf(section), PITCH_MM);
    // What is not joined to the frame would only fall out of it.
    const outer = rings
      .filter((r) => signedArea(r) > 0)
      .reduce<Ring | null>(
        (most, r) => (!most || signedArea(r) > signedArea(most) ? r : most),
        null,
      );
    if (!outer) return [];
    const b = bounds(outer);
    return [
      outer,
      ...rings.filter((r) => {
        const q = bounds(r);
        return (
          signedArea(r) < 0 &&
          q.minX > b.minX &&
          q.maxX < b.maxX &&
          q.minY > b.minY &&
          q.maxY < b.maxY
        );
      }),
    ];
  }

  /**
   * Its own number, between two bars, and those of the blocks beside whose holes
   * there is room. In the middle of the blocks the walls are too thin to
   * carry one; every block has its number on its underside too.
   */
  numbers(section: number): { readonly strokes: Ring[][]; readonly blocks: readonly number[] } {
    const { plan } = this;
    const own = plan.sections[section];
    if (!own) return { strokes: [], blocks: [] };
    const shape = this.shape(section);
    const box = this.boxOf(section);
    const strokes: Ring[][] = [];
    const numbered: number[] = [];
    let taken: Field = () => -Infinity;
    const free: Field = (p) => Math.max(shape(p), taken(p));
    const keep = (drawn: readonly Ring[][]): void => {
      strokes.push(...drawn);
      const now = cellsField(drawn.flat());
      const before = taken;
      taken = (p): number => Math.max(before(p), 1.2 - now(p));
    };
    for (const { from, to } of this.lines(section)) {
      const u = unit(from, to);
      const side = { x: -u.y * LINE_HALF_MM, y: u.x * LINE_HALF_MM };
      const [a, b] = [add(from, u, 0.4), add(to, u, -0.4)];
      keep([
        [toCounterClockwise([add(a, side), add(a, side, -1), add(b, side, -1), add(b, side)])],
      ]);
    }
    const label = placeLabel(String(own.number), [6.5, 5.5, 4.5], free, box, {
      toward: { x: box.minX, y: box.maxY },
      stepMm: 1,
      marginMm: 0.6,
      turns: [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2],
    });
    if (label) {
      keep(labelStrokes(label, false));
      // The bars tell it from the number of a block.
      const [c, s] = [Math.cos(label.turn), Math.sin(label.turn)];
      const w = 0.3 * label.heightMm * label.text.length + 1.6;
      const h = label.heightMm / 2 + 0.6;
      const at = (x: number, y: number): Vec2 => ({
        x: label.at.x + x * c - y * s,
        y: label.at.y + x * s + y * c,
      });
      for (const x of [-w, w])
        keep([[[at(x - 0.4, -h), at(x + 0.4, -h), at(x + 0.4, h), at(x - 0.4, h)]]]);
    }
    for (const i of own.blocks) {
      const block = plan.input.blocks[i];
      if (!block) continue;
      const b = bounds(block.ring);
      const near = 7;
      // Beside its own hole and nearer to it than to any other.
      const beside: Field = (p) => {
        const { first } = this.nearest.two(p);
        return Math.max(free(p), first.block === i ? -9 : 1);
      };
      const spot = placeLabel(
        String(block.id),
        [4.5, 3.8],
        beside,
        { minX: b.minX - near, minY: b.minY - near, maxX: b.maxX + near, maxY: b.maxY + near },
        {
          toward: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
          stepMm: 0.75,
          marginMm: 0.5,
          turns: [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4],
        },
      );
      if (!spot) continue;
      keep(labelStrokes(spot, false));
      numbered.push(block.id);
    }
    return { strokes, blocks: numbered };
  }

  /** All of the stencils together, about, mm³. */
  volume(): number {
    return this.plan.sections.reduce(
      (sum, _, i) => sum + STENCIL_MM * fieldArea(this.shape(i), this.boxOf(i), SAMPLE_MM),
      0,
    );
  }

  mesh(section: number): TriangleMesh {
    return mergeMeshes([
      regionMesh(this.outline(section), 0, STENCIL_MM),
      ...this.numbers(section).strokes.map((cells) =>
        cellSolid(
          cells,
          (p) => ({ ...p, z: STENCIL_MM - SINK_MM }),
          (p) => ({ ...p, z: STENCIL_MM + RAISED_MM }),
        ),
      ),
    ]);
  }
}
