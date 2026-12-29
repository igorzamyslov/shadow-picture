/**
 * What places the blocks without paper or pencil: a thin base they are printed
 * on, or a stencil that is lifted off once they are glued. Both come in
 * sections where the blocks cover more than the print bed (`sections.ts`).
 *
 * This file decides whether it can be done and how it is divided, which is
 * quick enough for the count before the download. The shapes are drawn in
 * `base.ts` and `stencil.ts`.
 */

import { type Bounds, bounds, ringDistance } from '../../core/polygon';
import { type Vec2 } from '../../core/types';
import { type Link, type PlacedBlock, cutSections, linkBlocks } from './sections';

/** `paper` is the template and the table, which every kit has. */
export type Placing = 'base' | 'stencil' | 'paper';
type Printed = Exclude<Placing, 'paper'>;

/** Kept free along each edge of the bed. */
export const BED_EDGE_MM = 5;
/** What stands out past the blocks of a section: a base's webs and arrows, a stencil's border. */
export const STANDS_OUT_MM = { base: 5, stencil: 8 } as const;
/** Printed holes come out small and blocks a little large; under this per side a block jams. */
export const HOLE_CLEARANCE_MM = 0.2;
/** The thinnest wall between two holes that still prints as a whole line. */
const LEAST_WALL_MM = 0.45;
/** The narrowest gap between blocks that leaves room for such a wall. */
export const LEAST_STENCIL_GAP_MM = 2 * HOLE_CLEARANCE_MM + LEAST_WALL_MM;
/**
 * More sections than this are not offered. Up to 1 m the examples take 5 to 12
 * on a bed of 180 mm; past that a section holds one or two blocks, so that
 * nearly every block has a joint of its own and the base places nothing.
 */
export const MOST_SECTIONS = 12;
/** A strip to a block that stands apart is thin and bends: a longer one places nothing. */
const LONGEST_JOINT_STRIP_MM = 80;
/** How far from a block its section still reaches in to the opening round the lamp. */
export const HUB_REACH_MM = 12;
/** A stencil goes round blocks of earlier ones up to this far from its own. */
const HOLD_FROM_MM = 12;
/** How far the end of a base's strip reaches under the block it leads to. */
export const TONGUE_REACH_MM = 9;
/** The width of the frame round a block of an earlier stencil. */
export const COLLAR_MM = 5;

export interface PlacingInput {
  readonly blocks: readonly PlacedBlock[];
  readonly lamp: Vec2;
  /** Radius of the lamp hole, or of the room kept for the fitting. */
  readonly openingMm: number;
  readonly bed: { readonly width: number; readonly depth: number };
  /**
   * Half a side of the centre ring, whose straight sides then show where the
   * arrows go; null where a cross through the middle of the lamp does.
   */
  readonly ringHalfMm: number | null;
}

/** Why the blocks are placed with paper after all. */
export type NoPlacing =
  /** One block fills the bed, with no room left for what holds it. */
  | { readonly why: 'block-too-big'; readonly block: number; readonly bedMm: number }
  | { readonly why: 'too-many-sections'; readonly sections: number; readonly most: number }
  | { readonly why: 'gap-too-narrow'; readonly gapMm: number; readonly leastMm: number };

export interface Section {
  /** From 1, in the order they are put down. */
  readonly number: number;
  /** Places in the list of blocks. */
  readonly blocks: readonly number[];
  /**
   * Places of the blocks of earlier stencils that this one goes right round: two, as far
   * apart as the bed allows, hold it by what stands already.
   */
  readonly holds: readonly number[];
}

/** A line the arrows on the sections point along, through `at`. */
export interface MarkLine {
  readonly at: Vec2;
  readonly dir: Vec2;
}

export interface PlacingPlan {
  readonly way: Printed;
  readonly input: PlacingInput;
  /** Blocks this near are joined by a web. */
  readonly webMm: number;
  readonly sections: readonly Section[];
  /** By place in the list of blocks, the place of its section. */
  readonly sectionOf: readonly number[];
  /** The strips to blocks that stand apart, within a section or between two. */
  readonly strips: readonly Link[];
  readonly lines: readonly MarkLine[];
}

export type PlacingChoice =
  | { readonly ok: true; readonly plan: PlacingPlan }
  | { readonly ok: false; readonly no: NoPlacing };

/** Neighbours at the usual distances are joined by their webs, whatever that is. */
const webFor = (gapMm: number): number => Math.max(3, 1.8 * gapMm);

const grow = (b: Bounds, more: Bounds, by: number): Bounds => ({
  minX: Math.min(b.minX, more.minX - by),
  minY: Math.min(b.minY, more.minY - by),
  maxX: Math.max(b.maxX, more.maxX + by),
  maxY: Math.max(b.maxY, more.maxY + by),
});

/** From each block to its nearest neighbour, the narrowest gap first. */
function gapsBetween(blocks: readonly PlacedBlock[]): number[] {
  const boxes = blocks.map(({ ring }) => bounds(ring));
  const nearest = blocks.map(() => Infinity);
  blocks.forEach(({ ring }, i) => {
    for (let j = 0; j < i; j++) {
      const [a, b, other] = [boxes[i], boxes[j], blocks[j]];
      if (!a || !b || !other) continue;
      const apart = Math.max(a.minX - b.maxX, b.minX - a.maxX, a.minY - b.maxY, b.minY - a.maxY);
      if (apart >= Math.max(nearest[i] ?? 0, nearest[j] ?? 0)) continue;
      const d = ringDistance(ring, other.ring);
      nearest[i] = Math.min(nearest[i] ?? d, d);
      nearest[j] = Math.min(nearest[j] ?? d, d);
    }
  });
  return nearest.sort((a, b) => a - b);
}

/** The two blocks of earlier stencils to go round, or the one there is. */
function holdsOf(
  ids: readonly number[],
  section: number,
  {
    blocks,
    links,
    sectionOf,
    strips,
    usable,
  }: {
    readonly blocks: readonly PlacedBlock[];
    readonly links: readonly Link[];
    readonly sectionOf: readonly number[];
    readonly strips: readonly Link[];
    readonly usable: { readonly width: number; readonly depth: number };
  },
): number[] {
  const boxOf = (k: number, by: number): Bounds => {
    const b = bounds(blocks[k]?.ring ?? []);
    return grow(b, b, by);
  };
  const own = ids.map((i) => boxOf(i, STANDS_OUT_MM.stencil)).reduce((a, b) => grow(a, b, 0));
  const led = new Set<number>();
  const found = new Set<number>();
  for (const l of links) {
    const [a, b] = [sectionOf[l.a] ?? 0, sectionOf[l.b] ?? 0];
    if (a === b || Math.max(a, b) !== section) continue;
    const held = a === section ? l.b : l.a;
    if (!l.strip) found.add(held);
  }
  for (const l of strips) {
    const [a, b] = [sectionOf[l.a] ?? 0, sectionOf[l.b] ?? 0];
    if (a !== b && Math.max(a, b) === section) led.add(a === section ? l.b : l.a);
  }
  const fits = (more: readonly number[]): boolean => {
    const g = [...led, ...more].reduce((box, k) => grow(box, boxOf(k, COLLAR_MM), 0), own);
    return g.maxX - g.minX <= usable.width && g.maxY - g.minY <= usable.depth;
  };
  const all = [...new Set([...led, ...found])].sort((a, b) => a - b);
  let best: number[] = [...led];
  let far = -1;
  all.forEach((p, i) => {
    for (const q of all.slice(i)) {
      if (!fits([p, q])) continue;
      const [a, b] = [boxOf(p, 0), boxOf(q, 0)];
      const d = Math.hypot(a.minX + a.maxX - b.minX - b.maxX, a.minY + a.maxY - b.minY - b.maxY);
      if (d <= far) continue;
      far = d;
      best = [...new Set([...led, p, q])];
    }
  });
  return best;
}

export function planPlacing(way: Printed, input: PlacingInput): PlacingChoice {
  const { blocks, lamp, openingMm, bed, ringHalfMm } = input;
  const out = STANDS_OUT_MM[way];
  const usable = { width: bed.width - 2 * BED_EDGE_MM, depth: bed.depth - 2 * BED_EDGE_MM };
  const room = { width: usable.width - 2 * out, depth: usable.depth - 2 * out };
  for (const { id, ring } of blocks) {
    const b = bounds(ring);
    const [w, d] = [b.maxX - b.minX, b.maxY - b.minY];
    if (w > room.width || d > room.depth)
      return {
        ok: false,
        no: {
          why: 'block-too-big',
          block: id,
          bedMm: Math.ceil(Math.max(w, d) + 2 * (out + BED_EDGE_MM)),
        },
      };
  }
  const tooMany = (sections: number): PlacingChoice => ({
    ok: false,
    no: { why: 'too-many-sections', sections, most: MOST_SECTIONS },
  });
  // Far too large to be worth cutting up: the blocks alone fill more beds than there may be sections.
  const covered = blocks.reduce((sum, { ring }) => {
    const b = bounds(ring);
    return sum + ((b.maxX - b.minX) * (b.maxY - b.minY)) / 2;
  }, 0);
  const least = Math.ceil(covered / (room.width * room.depth));
  if (least > MOST_SECTIONS) return tooMany(least);
  const gaps = gapsBetween(blocks);
  if (way === 'stencil') {
    const [least = Infinity] = gaps;
    // The hair forgives the rounding of a gap that was asked for exactly.
    if (least < LEAST_STENCIL_GAP_MM - 0.01)
      return {
        ok: false,
        no: {
          why: 'gap-too-narrow',
          gapMm: least,
          leastMm: Math.ceil(10 * LEAST_STENCIL_GAP_MM) / 10,
        },
      };
  }
  // The usual gap is what most blocks have to their nearest neighbour.
  const usual = gaps[Math.floor(gaps.length / 2)] ?? 0;
  const webMm = webFor(Number.isFinite(usual) ? usual : 0);
  const links = linkBlocks(blocks, webMm);
  // Blocks a stencil could go round, though the frame between them is no web.
  const near = way === 'stencil' ? linkBlocks(blocks, HOLD_FROM_MM) : links;
  const parts = cutSections({ blocks, links, lamp, openingMm, reachMm: HUB_REACH_MM, room });
  if (!parts || parts.length > MOST_SECTIONS) return tooMany(parts?.length ?? least);

  const sectionOf: number[] = [];
  parts.forEach((ids, s) => {
    for (const i of ids) sectionOf[i] = s;
  });
  const boxOf = (s: number): Bounds =>
    bounds((parts[s] ?? []).flatMap((i) => blocks[i]?.ring ?? []));
  const strips = links.filter((l) => {
    if (!l.strip) return false;
    const [a, b] = [sectionOf[l.a] ?? 0, sectionOf[l.b] ?? 0];
    if (a === b) return true;
    if (l.d > LONGEST_JOINT_STRIP_MM) return false;
    // Printed with one of the two, which it must not make too big for the bed (`stripOwner`).
    const first = a < b === (way === 'base');
    const other = first ? l.b : l.a;
    const end = way === 'base' ? [first ? l.to : l.from] : (blocks[other]?.ring ?? []);
    const own = boxOf(first ? a : b);
    const g = grow(
      { minX: own.minX - out, minY: own.minY - out, maxX: own.maxX + out, maxY: own.maxY + out },
      bounds(end),
      way === 'base' ? TONGUE_REACH_MM : COLLAR_MM,
    );
    return g.maxX - g.minX <= usable.width && g.maxY - g.minY <= usable.depth;
  });
  const holds = parts.map((ids, s) =>
    way === 'base' ? [] : holdsOf(ids, s, { blocks, links: near, sectionOf, strips, usable }),
  );
  const off = ringHalfMm ?? 0;
  return {
    ok: true,
    plan: {
      way,
      input,
      webMm,
      sections: parts.map((ids, s) => ({
        number: s + 1,
        blocks: ids,
        holds: holds[s] ?? [],
      })),
      sectionOf,
      strips,
      lines: [
        { at: { x: lamp.x + off, y: lamp.y }, dir: { x: 0, y: 1 } },
        { at: { x: lamp.x, y: lamp.y + off }, dir: { x: 1, y: 0 } },
      ],
    },
  };
}
