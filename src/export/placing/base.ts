/**
 * The base: a plate 0.8 mm thick with the blocks printed on it in their places.
 *
 * It fills the narrow gaps between neighbours and ends right at the outer
 * blocks, inside their own shadow. Block tops stay where they were, since the
 * plate takes up the lowest 0.8 mm of the blocks and adds nothing under them.
 *
 * Between two sections the joint runs in the middle of the gaps between the
 * blocks, so it cuts none. There is no room for a key in a gap of 1 mm, so the
 * keys are under the blocks: a T-shaped tongue on the section that is put down
 * first, and a pocket under a block of the next one, which is set down over it.
 * Two sections that meet have two of them, as far apart as their joint allows,
 * because it is that distance which keeps the angle.
 *
 * On the underside, which nobody sees later, are the section's number and, near
 * each joint, that of the section it meets there.
 */

import { type TriangleMesh, mergeMeshes, regionMesh } from '../../core/mesh';
import { type Bounds, bounds } from '../../core/polygon';
import { type Ring, type Vec2 } from '../../core/types';
import { type Field, anyOf, convexField, fieldArea, lineField, traceField } from './field';
import { Nearest } from './nearest';
import { BED_EDGE_MM, HUB_REACH_MM, type PlacingPlan } from './plan';
import { type Link } from './sections';
import {
  type Arrow,
  type Mark,
  add,
  arrowRing,
  arrowsOn,
  cellsField,
  isCross,
  labelStrokes,
  middle,
  openingMark,
  placeLabel,
  bedBox,
  boxField,
  searchBox,
  sectionExtent,
  stripOwner,
  unit,
} from './shapes';
import { insideField, raisedFloor } from './undersides';
import { BASE_MM, FIRST_LAYER_INSET_MM, OVERLAP_MM, SUNK_MM } from './layers';

/** Kept open on each side of a joint between two blocks, so that the plates meet 0.3 mm apart. */
export const JOINT_CLEARANCE_MM = 0.15;
/** Round a tongue in its pocket. */
export const KEY_CLEARANCE_MM = 0.2;
/** The base stands out this far round a block, so that no wall lies on another. */
const LIP_MM = 0.4;
const STRIP_HALF_MM = 3;
/** The pocket is higher than the tongue: its ceiling is printed across thin air and sags. */
const POCKET_MM = 1.2;
/** Least height of a block over a pocket: three layers and more of ceiling. */
const LEAST_OVER_POCKET_MM = 2.4;
const NECK_HALF_MM = 2.5;
/**
 * Tongues to choose from, the largest that fits under a block first: how far they go in, where
 * the head starts, and half its width. Its shoulders are square: slanted ones, like a
 * dovetail's, would let it slide three times as far as the clearance.
 */
const TONGUES = [
  { longMm: 8, neckMm: 3.5, halfMm: 5 },
  { longMm: 6.5, neckMm: 3, halfMm: 4.5 },
  { longMm: 5, neckMm: 2, halfMm: 4 },
] as const;
/** A key is not worth a wider bridge between two blocks than this. */
const KEY_GAP_MM = 8;
/** Two tongues need this much from one middle to the other. */
const KEYS_APART_MM = 14;
const ARROW = { standMm: 3, longMm: 7, wideMm: 7, clearMm: 25 } as const;
const PITCH_MM = 0.25;
const SAMPLE_MM = 1.5;

export interface Key {
  /** Places of the section that has the tongue and of the one that has the pocket. */
  readonly from: number;
  readonly to: number;
  /** Place of the block over the pocket. */
  readonly block: number;
  /** Where the tongue goes under that block, and which way. */
  readonly at: Vec2;
  readonly dir: Vec2;
  readonly tongue: Field;
}

export class BaseDrawing {
  private readonly nearest: Nearest;
  readonly keys: readonly Key[];
  private readonly solid: Field;
  readonly arrows: readonly Arrow[];
  private readonly outlines = new Map<number, Ring[]>();
  private readonly extents: Bounds[];
  /** Strips that end short of their block, which has no room for a pocket. */
  private readonly blunt = new Set<Link>();

  constructor(
    readonly plan: PlacingPlan,
    /** Height of a block, by its place in the list, over a point. */
    private readonly topAt: (block: number, p: Vec2) => number,
  ) {
    const { input, strips, webMm } = plan;
    const { blocks, lamp, openingMm } = input;
    this.nearest = new Nearest(
      blocks.map((b) => b.ring),
      Math.max(HUB_REACH_MM, webMm, KEY_GAP_MM) + 4,
    );
    this.extents = plan.sections.map((_, i) => sectionExtent(plan, i));
    this.keys = this.findKeys();
    const strip = anyOf([
      ...strips.map((l) => this.stripField(l)),
      ...this.keys.map((k) => k.tongue),
    ]);
    // A little wider than the farthest pair it joins, or it would come to a point there.
    const web = webMm + 1.5;
    const plain: Field = (p) => {
      const { first, second } = this.nearest.two(p);
      const fromEdge = Math.hypot(p.x - lamp.x, p.y - lamp.y) - openingMm;
      const covered = Math.min(
        first.d - LIP_MM,
        (first.d + second.d - web) / 2,
        (first.d + fromEdge - HUB_REACH_MM) / 2,
        strip(p),
      );
      return Math.max(covered, -fromEdge);
    };
    const far = Math.max(
      0,
      ...blocks.flatMap((b) => b.ring.map((q) => Math.hypot(q.x - lamp.x, q.y - lamp.y))),
    );
    // None into the opening: the lamp is there.
    const orLamp: Field = (p) =>
      Math.min(plain(p), Math.hypot(p.x - lamp.x, p.y - lamp.y) - openingMm);
    this.arrows = arrowsOn(orLamp, plan.lines, far + 30, ARROW.standMm, ARROW.clearMm).filter(
      ({ tip }) => Math.hypot(tip.x - lamp.x, tip.y - lamp.y) > openingMm + 2 * ARROW.standMm,
    );
    const arrows = anyOf(
      this.arrows.map((a) => convexField(arrowRing(a, ARROW.longMm, ARROW.wideMm))),
    );
    this.solid = (p) => Math.min(plain(p), arrows(p));
  }

  /** Where on the board the bed is under this section when it is printed. */
  bedOf(section: number): Bounds {
    const e = this.extents[section];
    return bedBox(this.plan, e ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 });
  }

  private boxOf(section: number): Bounds {
    const bed = this.bedOf(section);
    return searchBox(this.extents[section] ?? bed, bed);
  }

  private stripField(l: Link): Field {
    if (!this.blunt.has(l)) return lineField(l.from, l.to, STRIP_HALF_MM);
    const owner = stripOwner(this.plan, l);
    const [from, to] = this.plan.sectionOf[l.a] === owner ? [l.from, l.to] : [l.to, l.from];
    const short = STRIP_HALF_MM + LIP_MM + 2 * JOINT_CLEARANCE_MM;
    return lineField(from, add(to, unit(from, to), -short), STRIP_HALF_MM);
  }

  /** Whether the bed still takes a section with this key's tongue; if so its extent grows by it. */
  private takes({ from, at, dir }: Key): boolean {
    const now = this.extents[from];
    if (!now) return false;
    const reach = TONGUES[0].longMm + 1;
    const side = TONGUES[0].halfMm + 1;
    const end = add(at, dir, reach);
    const grown = {
      minX: Math.min(now.minX, end.x - side),
      minY: Math.min(now.minY, end.y - side),
      maxX: Math.max(now.maxX, end.x + side),
      maxY: Math.max(now.maxY, end.y + side),
    };
    const { width, depth } = this.plan.input.bed;
    if (grown.maxX - grown.minX > width - 2 * BED_EDGE_MM) return false;
    if (grown.maxY - grown.minY > depth - 2 * BED_EDGE_MM) return false;
    this.extents[from] = grown;
    return true;
  }

  /** The tongue from `c`, on a block of one section, that goes in under `block` at `p`. */
  private tongue(block: number, c: Vec2, p: Vec2, dir: Vec2): Omit<Key, 'from' | 'to'> | null {
    const inside = this.insideOf(block);
    for (const { longMm, neckMm, halfMm } of TONGUES) {
      const side = { x: -dir.y, y: dir.x };
      const [near, end] = [add(p, dir, neckMm), add(p, dir, longMm)];
      const head: Ring = [
        add(near, side, halfMm),
        add(near, side, -halfMm),
        add(end, side, -halfMm),
        add(end, side, halfMm),
      ];
      const corners = [...head, end, middle(near, end)];
      if (corners.some((q) => inside(q) > -1.2 - KEY_CLEARANCE_MM)) continue;
      if (corners.some((q) => this.topAt(block, q) < LEAST_OVER_POCKET_MM)) continue;
      return {
        block,
        at: p,
        dir,
        // The neck starts inside the block it comes from and runs on into the head.
        tongue: anyOf([
          lineField(add(c, unit(c, p), -2), add(p, dir, neckMm + 1), NECK_HALF_MM),
          convexField(head),
        ]),
      };
    }
    return null;
  }

  private readonly insides = new Map<number, Field>();
  private insideOf(block: number): Field {
    const known = this.insides.get(block);
    if (known) return known;
    const made = insideField(this.plan.input.blocks[block]?.ring ?? []);
    this.insides.set(block, made);
    return made;
  }

  /** Two keys for each pair of sections that meet, as far apart as they go; one for each strip. */
  private findKeys(): Key[] {
    const { sectionOf, strips, sections, input } = this.plan;
    const found = new Map<string, Key[]>();
    const keep = (key: Key): void => {
      const name = `${String(key.from)}-${String(key.to)}`;
      found.set(name, [...(found.get(name) ?? []), key]);
    };
    const out: Key[] = [];
    for (const l of strips) {
      if (!isCross(this.plan, l)) continue;
      const from = stripOwner(this.plan, l);
      const mine = sectionOf[l.a] === from;
      const [c, p, block] = mine ? [l.from, l.to, l.b] : [l.to, l.from, l.a];
      const straight = unit(c, p);
      // Turned a little where the block is too narrow straight ahead.
      for (const turn of [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6, 0.8, -0.8]) {
        const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
        const dir = {
          x: straight.x * cos - straight.y * sin,
          y: straight.x * sin + straight.y * cos,
        };
        const made = this.tongue(block, c, p, dir);
        if (!made) continue;
        const key = { ...made, from, to: sectionOf[block] ?? 0 };
        if (!this.takes(key)) continue;
        out.push(key);
        break;
      }
      if (!out.some((k) => k.block === block && k.at === p)) this.blunt.add(l);
    }
    sections.forEach(({ blocks }, to) => {
      for (const block of blocks) {
        const ring = input.blocks[block]?.ring ?? [];
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length] ?? a;
          const long = Math.hypot(b.x - a.x, b.y - a.y);
          const along = unit(a, b);
          const dir = { x: -along.y, y: along.x };
          for (let t = NECK_HALF_MM + 0.5; t <= long - NECK_HALF_MM - 0.5; t += 1.5) {
            const p = add(a, along, t);
            const { first } = this.nearest.two(p, (k) => (sectionOf[k] ?? 0) < to);
            if (first.block < 0 || first.d > KEY_GAP_MM) continue;
            const c = { x: first.x, y: first.y };
            const u = unit(c, p);
            if (u.x * dir.x + u.y * dir.y < 0.8) continue;
            const third = this.nearest.two(middle(c, p), (k) => k !== block && k !== first.block);
            if (third.first.d < NECK_HALF_MM + 0.5) continue;
            const made = this.tongue(block, c, p, dir);
            if (made) keep({ ...made, from: sectionOf[first.block] ?? 0, to });
          }
        });
      }
    });
    const clear = (k: Key): boolean =>
      out.every(
        (o) => Math.hypot(k.at.x - o.at.x, k.at.y - o.at.y) > KEYS_APART_MM || o.block !== k.block,
      );
    for (const [, keys] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) {
      // The farthest from the middle of them all first, then the farthest from that one.
      const mid = {
        x: keys.reduce((sum, k) => sum + k.at.x, 0) / keys.length,
        y: keys.reduce((sum, k) => sum + k.at.y, 0) / keys.length,
      };
      const farthest = (from: Vec2, least: number): Key | undefined =>
        keys
          .map((k) => ({ k, d: Math.hypot(k.at.x - from.x, k.at.y - from.y) }))
          .filter(({ d }) => d >= least)
          .sort((a, b) => b.d - a.d)
          .map(({ k }) => k)
          .find((k) => clear(k) && this.takes(k));
      const one = farthest(mid, 0);
      if (!one) continue;
      out.push(one);
      const two = farthest(one.at, KEYS_APART_MM);
      if (two) out.push(two);
    }
    return out;
  }

  /** Which side of the joints round a section a point is on, by the distance to the nearest. */
  private within(section: number): Field {
    const { plan } = this;
    const { sectionOf } = plan;
    const mine = (k: number): boolean => sectionOf[k] === section;
    const other = (k: number): boolean => sectionOf[k] !== section;
    const strips = plan.strips.map((l) => ({
      own: stripOwner(plan, l) === section,
      field: this.stripField(l),
    }));
    const own = anyOf([
      ...strips.filter((s) => s.own).map((s) => s.field),
      ...this.keys.filter((k) => k.from === section).map((k) => k.tongue),
    ]);
    const kept = anyOf([
      ...strips.filter((s) => !s.own).map((s) => s.field),
      ...this.keys.filter((k) => k.from !== section).map((k) => k.tongue),
    ]);
    return (p) => {
      const near = this.nearest.two(p, mine).first;
      const foreign = this.nearest.two(p, other).first;
      let half = 1;
      if (near.block >= 0) {
        // Halfway between the two; over its slope it is a true distance where they do not face.
        const [a, b] = [near, foreign].map(({ d, x, y, block }) =>
          Math.abs(d) > 1e-9 && block >= 0
            ? { x: (p.x - x) / d, y: (p.y - y) / d }
            : { x: 0, y: 0 },
        );
        const slope = Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0));
        half = (near.d - foreign.d) / Math.max(0.5, slope) + JOINT_CLEARANCE_MM;
      }
      // Tongues and strips cross the joint; what meets them keeps its distance.
      return Math.min(Math.max(half, KEY_CLEARANCE_MM - kept(p)), own(p));
    };
  }

  /** What this section is set by when no other holds it. */
  marks(section: number): Mark[] {
    const field = this.field(section);
    const own = this.arrows.filter(({ tip, dir }) => field(add(tip, dir, -1)) < 0);
    return [
      ...openingMark(this.plan, section, HUB_REACH_MM),
      ...own.map(({ tip, line }) => ({ at: tip, line })),
    ];
  }

  /** The sections put down before this one whose tongues go into its pockets. */
  holders(section: number): number[] {
    return [...new Set(this.keys.filter((k) => k.to === section).map((k) => k.from))];
  }

  /** One section seen from above. */
  field(section: number): Field {
    const within = this.within(section);
    const bed = boxField(this.bedOf(section));
    return (p) => Math.max(this.solid(p), within(p), bed(p));
  }

  outline(section: number): Ring[] {
    const known = this.outlines.get(section);
    if (known) return known;
    const made = traceField(this.field(section), this.boxOf(section), PITCH_MM, 3);
    this.outlines.set(section, made);
    return made;
  }

  /** What is sunk into the underside: numbers, mirrored to be read from below. */
  numbers(section: number): Ring[] {
    const { plan } = this;
    const { blocks } = plan.input;
    const own = plan.sections[section];
    if (!own) return [];
    const field = this.field(section);
    const b = bounds(own.blocks.flatMap((i) => blocks[i]?.ring ?? []));
    const cells: Ring[] = [];
    let taken: Field = () => -Infinity;
    const keep = (drawn: readonly Ring[], room: number): void => {
      cells.push(...drawn);
      const now = cellsField(drawn);
      const before = taken;
      taken = (p): number => Math.max(before(p), room - now(p));
    };
    const put = (text: string, heights: readonly number[], toward: Vec2, near?: number): void => {
      const label = placeLabel(
        text,
        heights,
        (p) => Math.max(field(p), taken(p)),
        near === undefined
          ? b
          : {
              minX: toward.x - near,
              minY: toward.y - near,
              maxX: toward.x + near,
              maxY: toward.y + near,
            },
        { toward, stepMm: near === undefined ? 3 : 1, marginMm: 0.8 },
      );
      if (label) keep(labelStrokes(label, true).flat(), 1.5);
    };
    put(String(own.number), [14, 11, 8, 6], {
      x: (b.minX + b.maxX) / 2,
      y: (b.minY + b.maxY) / 2,
    });
    for (const [other, spot] of this.neighbours(section)) put(String(other + 1), [5, 4], spot, 16);
    return cells;
  }

  /** Points on the blocks of a section that a joint runs past, with the section across it. */
  private facing(section: number): { a: Vec2; other: number }[] {
    const { input, sectionOf, webMm } = this.plan;
    return (this.plan.sections[section]?.blocks ?? []).flatMap((i) => {
      const ring = input.blocks[i]?.ring ?? [];
      return ring.flatMap((p, k) => {
        const q = ring[(k + 1) % ring.length] ?? p;
        const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 2));
        return Array.from({ length: n }, (_, j) => {
          const t = (j + 0.5) / n;
          return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        }).flatMap((a) => {
          const { first } = this.nearest.two(a, (m) => sectionOf[m] !== section);
          const other = sectionOf[first.block];
          return other !== undefined && first.d <= webMm + 1 ? [{ a, other }] : [];
        });
      });
    });
  }

  /** The sections that this one meets, and where. */
  neighbours(section: number): [number, Vec2][] {
    const spots = new Map<number, Vec2[]>();
    for (const { a, other } of this.facing(section))
      spots.set(other, [...(spots.get(other) ?? []), a]);
    for (const k of this.keys) {
      const other = k.from === section ? k.to : k.to === section ? k.from : -1;
      if (other >= 0 && !spots.has(other)) spots.set(other, [k.at]);
    }
    return [...spots]
      .sort(([a], [b]) => a - b)
      .map(([other, at]) => [other, at[Math.floor(at.length / 2)] ?? { x: 0, y: 0 }]);
  }

  /** What the base adds to the blocks, about, mm³. */
  volume(): number {
    const box = this.plan.sections.map((_, i) => this.boxOf(i));
    const besideBlocks: Field = (p) => Math.max(this.solid(p), -this.nearest.two(p).first.d);
    const all = box.reduce((a, b) => ({
      minX: Math.min(a.minX, b.minX),
      minY: Math.min(a.minY, b.minY),
      maxX: Math.max(a.maxX, b.maxX),
      maxY: Math.max(a.maxY, b.maxY),
    }));
    const step = Math.max(SAMPLE_MM, (all.maxX - all.minX) / 250);
    return BASE_MM * fieldArea(besideBlocks, all, step);
  }

  /** A section with its blocks on it, in its place in the picture. `solids` go by the blocks' places. */
  mesh(section: number, solids: readonly (TriangleMesh | undefined)[]): TriangleMesh {
    const { plan, keys } = this;
    const field = this.field(section);
    const marks = cellsField(this.numbers(section));
    const low = traceField(
      (p) => Math.max(field(p) + FIRST_LAYER_INSET_MM, -marks(p)),
      this.boxOf(section),
      PITCH_MM,
      3,
    );
    const parts = [
      regionMesh(low, 0, SUNK_MM + OVERLAP_MM),
      regionMesh(this.outline(section), SUNK_MM, BASE_MM),
    ];
    for (const i of plan.sections[section]?.blocks ?? []) {
      const solid = solids[i];
      const ring = plan.input.blocks[i]?.ring;
      if (!solid || !ring) continue;
      const over = keys.filter((k) => k.block === i);
      if (over.length === 0) {
        parts.push(raisedFloor(solid, SUNK_MM));
        continue;
      }
      // The block starts at the ceiling of its pocket; the layers under that go round it.
      const inside = this.insideOf(i);
      const tongue = anyOf(over.map((k) => k.tongue));
      const round = traceField(
        (p) => Math.max(inside(p) + 0.02, KEY_CLEARANCE_MM - tongue(p)),
        bounds(ring),
        0.25,
      );
      parts.push(
        regionMesh(round, BASE_MM - OVERLAP_MM, POCKET_MM + OVERLAP_MM),
        raisedFloor(solid, POCKET_MM),
      );
    }
    return mergeMeshes(parts);
  }
}
