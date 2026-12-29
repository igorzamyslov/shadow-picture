/**
 * Which blocks share a section of the base, or a stencil.
 *
 * The blocks round a lamp reach further than most print beds, so what holds
 * them comes in sections. A block belongs to one section whole. A section has
 * to fit the bed and hang together: its blocks are joined by the narrow webs
 * between neighbours and, where a block stands apart, by a strip.
 *
 * Few sections beat many, since every joint adds its play, and among equals the
 * ones that reach in to the lamp win: their place is checked there directly.
 * Many cuts are tried, in fans round the lamp and in squares, and the best one
 * is kept. No chance is involved, so the same blocks give the same sections.
 */

import { type Bounds, bounds, centroid, closestPair } from '../../core/polygon';
import { type Ring, type Vec2 } from '../../core/types';

export interface PlacedBlock {
  readonly id: number;
  /** As printed, in its place in the picture. */
  readonly ring: Ring;
}

/** Two blocks that a web or a strip can join, by their places in the list. */
export interface Link {
  readonly a: number;
  readonly b: number;
  readonly d: number;
  /** The nearest points, on `a` and on `b`. */
  readonly from: Vec2;
  readonly to: Vec2;
  /** Too far apart for a web: a strip joins them. */
  readonly strip: boolean;
}

export interface Room {
  readonly width: number;
  readonly depth: number;
}

const boxGap = (a: Bounds, b: Bounds): number =>
  Math.hypot(
    Math.max(0, a.minX - b.maxX, b.minX - a.maxX),
    Math.max(0, a.minY - b.maxY, b.minY - a.maxY),
  );

/**
 * Every pair of blocks up to `webMm` apart, and the shortest strips that join
 * what is still in several groups then.
 */
export function linkBlocks(blocks: readonly PlacedBlock[], webMm: number): Link[] {
  const boxes = blocks.map((b) => bounds(b.ring));
  const group = blocks.map((_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (group[r] !== undefined && group[r] !== r) r = group[r] ?? r;
    return r;
  };
  const links: Link[] = [];
  const far: { a: number; b: number; gap: number }[] = [];
  blocks.forEach((p, a) => {
    blocks.forEach((q, b) => {
      const [boxA, boxB] = [boxes[a], boxes[b]];
      if (b <= a || !boxA || !boxB) return;
      const gap = boxGap(boxA, boxB);
      if (gap > webMm) {
        far.push({ a, b, gap });
        return;
      }
      const { d, from, to } = closestPair(p.ring, q.ring);
      if (d > webMm) {
        far.push({ a, b, gap: d });
        return;
      }
      links.push({ a, b, d, from, to, strip: false });
      group[root(a)] = root(b);
    });
  });
  // The shortest strips first. A box is never farther than its block, so the list can stop early.
  far.sort((p, q) => p.gap - q.gap || p.a - q.a || p.b - q.b);
  for (;;) {
    let best: Link | null = null;
    for (const { a, b, gap } of far) {
      if (best && gap >= best.d) break;
      if (root(a) === root(b)) continue;
      const [p, q] = [blocks[a], blocks[b]];
      if (!p || !q) continue;
      const pair = closestPair(p.ring, q.ring);
      if (!best || pair.d < best.d) best = { a, b, ...pair, strip: true };
    }
    if (!best) return links;
    links.push(best);
    group[root(best.a)] = root(best.b);
  }
}

interface Item {
  readonly box: Bounds;
  readonly at: Vec2;
  readonly r: number;
  readonly angle: number;
  /** Its section reaches the opening round the lamp here. */
  readonly inner: boolean;
}

const NO_BOX: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
const both = (a: Bounds, b: Bounds): Bounds => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
});

export interface SectionInput {
  readonly blocks: readonly PlacedBlock[];
  readonly links: readonly Link[];
  readonly lamp: Vec2;
  /** Radius of the opening round the lamp. */
  readonly openingMm: number;
  /** How far from a block its section still reaches in to that opening. */
  readonly reachMm: number;
  /** What the blocks of one section may cover: the bed, less what stands out past them. */
  readonly room: Room;
}

/** Steps in which a fan of sections is turned round the lamp. */
const TURNS = 24;

class Cutter {
  private readonly items: readonly Item[];
  private readonly next: readonly (readonly number[])[];

  constructor(private readonly input: SectionInput) {
    const { blocks, links, lamp, openingMm, reachMm } = input;
    this.items = blocks.map(({ ring }) => {
      const c = centroid(ring);
      const near = ring.reduce(
        (best, p) => {
          const r = Math.hypot(p.x - lamp.x, p.y - lamp.y);
          return r < best.r ? { r, p } : best;
        },
        { r: Infinity, p: c },
      );
      const inner = near.r - openingMm <= reachMm;
      const k = openingMm / Math.max(near.r, 1e-9);
      const edge = { x: lamp.x + (near.p.x - lamp.x) * k, y: lamp.y + (near.p.y - lamp.y) * k };
      return {
        box: inner ? both(bounds(ring), bounds([edge])) : bounds(ring),
        at: c,
        r: Math.hypot(c.x - lamp.x, c.y - lamp.y),
        angle: Math.atan2(c.x - lamp.x, c.y - lamp.y),
        inner,
      };
    });
    const next: number[][] = blocks.map(() => []);
    for (const { a, b } of links) {
      next[a]?.push(b);
      next[b]?.push(a);
    }
    this.next = next;
  }

  private boxOf(ids: readonly number[]): Bounds {
    return ids.reduce((box, i) => both(box, this.items[i]?.box ?? NO_BOX), NO_BOX);
  }

  private fits(b: Bounds): boolean {
    const { width, depth } = this.input.room;
    return b.maxX - b.minX <= width && b.maxY - b.minY <= depth;
  }

  /** The groups of `ids` that hang together. */
  private connected(ids: readonly number[]): number[][] {
    const left = new Set(ids);
    const out: number[][] = [];
    for (const start of ids) {
      if (!left.delete(start)) continue;
      const group = [start];
      for (const i of group) for (const j of this.next[i] ?? []) if (left.delete(j)) group.push(j);
      out.push(group);
    }
    return out;
  }

  /** In order of `order`, a new section whenever the next block no longer fits. */
  private sweep(order: readonly number[]): number[][] {
    const out: number[][] = [];
    let now: number[] = [];
    let box = NO_BOX;
    for (const i of order) {
      const grown = both(box, this.items[i]?.box ?? NO_BOX);
      if (now.length > 0 && !this.fits(grown)) {
        out.push(now);
        now = [];
        box = this.items[i]?.box ?? NO_BOX;
      } else box = grown;
      now.push(i);
    }
    if (now.length > 0) out.push(now);
    return out;
  }

  /** Loose groups join a neighbour that has room; so do whole sections, smallest first. */
  private mend(sections: readonly (readonly number[])[]): number[][] {
    let groups = sections.flatMap((s) => this.connected(s));
    const linked = (a: readonly number[], b: readonly number[]): boolean => {
      const other = new Set(b);
      return a.some((i) => (this.next[i] ?? []).some((j) => other.has(j)));
    };
    for (let changed = true; changed;) {
      changed = false;
      groups.sort((a, b) => a.length - b.length || (a[0] ?? 0) - (b[0] ?? 0));
      for (const small of groups) {
        const others = groups.filter((g) => g !== small);
        const host = others.find(
          (g) => linked(small, g) && this.fits(both(this.boxOf(small), this.boxOf(g))),
        );
        if (host) {
          groups = [...others.filter((g) => g !== host), [...host, ...small]];
          changed = true;
          break;
        }
        const spread = this.dissolve(small, others);
        if (spread) {
          groups = spread;
          changed = true;
          break;
        }
      }
    }
    return groups;
  }

  /** The blocks of one section shared out among the others, or null when they do not all fit. */
  private dissolve(
    small: readonly number[],
    others: readonly (readonly number[])[],
  ): number[][] | null {
    const groups = others.map((g) => ({ ids: [...g], box: this.boxOf(g) }));
    const left = new Set(small);
    for (let moved = true; moved && left.size > 0;) {
      moved = false;
      for (const i of left) {
        const mine = this.items[i]?.box ?? NO_BOX;
        const host = groups.find(
          (g) =>
            (this.next[i] ?? []).some((j) => g.ids.includes(j)) && this.fits(both(g.box, mine)),
        );
        if (!host) continue;
        host.ids.push(i);
        host.box = both(host.box, mine);
        left.delete(i);
        moved = true;
      }
    }
    return left.size === 0 ? groups.map((g) => g.ids) : null;
  }

  private byAngle(ids: readonly number[], turn: number, clockwise: boolean): number[] {
    const at = (i: number): number => {
      const a = ((this.items[i]?.angle ?? 0) - turn) / (2 * Math.PI);
      const f = a - Math.floor(a);
      return clockwise ? f : 1 - f;
    };
    return [...ids].sort((a, b) => at(a) - at(b) || a - b);
  }

  private *cuts(): Generator<readonly (readonly number[])[]> {
    const all = this.items.map((_, i) => i);
    const { width, depth } = this.input.room;
    const side = Math.min(width, depth);
    const farthest = Math.max(...this.items.map((i) => i.r));
    const rings: number[][] = [[]];
    for (const first of [0.3, 0.4, 0.5, 0.6, 0.7, 0.85])
      for (const step of [0.6, 0.8, 1]) {
        const at: number[] = [];
        for (let r = first * side; r < farthest; r += step * side) at.push(r);
        if (at.length > 0) rings.push(at);
      }
    for (const radii of rings) {
      const bands = [0, ...radii].map((from, k) => {
        const to = radii[k] ?? Infinity;
        return all.filter((i) => {
          const r = this.items[i]?.r ?? 0;
          return r >= from && r < to;
        });
      });
      for (let t = 0; t < TURNS; t++)
        for (const clockwise of [true, false])
          yield bands.flatMap((ids) =>
            this.sweep(this.byAngle(ids, (2 * Math.PI * t) / TURNS, clockwise)),
          );
    }
    const box = this.boxOf(all);
    for (const share of [0.7, 0.8, 0.9])
      for (const sx of [0, 0.25, 0.5, 0.75])
        for (const sy of [0, 0.25, 0.5, 0.75]) {
          const cells = new Map<string, number[]>();
          this.items.forEach(({ at }, i) => {
            const cx = Math.floor((at.x - box.minX) / (share * width) + sx);
            const cy = Math.floor((at.y - box.minY) / (share * depth) + sy);
            const key = `${String(cx)},${String(cy)}`;
            const cell = cells.get(key);
            if (cell) cell.push(i);
            else cells.set(key, [i]);
          });
          yield [...cells.values()].flatMap((ids) => this.sweep(ids));
        }
  }

  best(): number[][] | null {
    if (this.items.some(({ box }) => !this.fits(box))) return null;
    let best: { groups: number[][]; cost: number } | null = null;
    for (const cut of this.cuts()) {
      const groups = this.mend(cut);
      const cost = this.cost(groups);
      if (!best || cost < best.cost - 1e-9) best = { groups, cost };
    }
    return best?.groups ?? null;
  }

  /** Sections count most, then those that miss the lamp, then how sprawling they are. */
  private cost(groups: readonly (readonly number[])[]): number {
    const { width, depth } = this.input.room;
    let away = 0;
    let sprawl = 0;
    for (const g of groups) {
      if (!g.some((i) => this.items[i]?.inner)) away++;
      const b = this.boxOf(g);
      sprawl += ((b.maxX - b.minX) * (b.maxY - b.minY)) / (width * depth);
    }
    return groups.length + 0.3 * away + (0.2 * sprawl) / groups.length;
  }

  /** Nearest the lamp first, then clockwise from up: the order to put them down in. */
  ordered(groups: readonly (readonly number[])[]): number[][] {
    const { lamp } = this.input;
    return groups
      .map((ids) => {
        const at = centroidOf(ids.map((i) => this.items[i]?.at ?? lamp));
        const turn = Math.atan2(at.x - lamp.x, at.y - lamp.y) / (2 * Math.PI);
        return {
          ids: [...ids].sort((a, b) => a - b),
          inner: ids.some((i) => this.items[i]?.inner),
          r: Math.hypot(at.x - lamp.x, at.y - lamp.y),
          turn: turn - Math.floor(turn),
        };
      })
      .sort((a, b) =>
        a.inner !== b.inner ? (a.inner ? -1 : 1) : a.inner ? a.turn - b.turn : a.r - b.r,
      )
      .map(({ ids }) => ids);
  }
}

function centroidOf(points: readonly Vec2[]): Vec2 {
  const n = Math.max(1, points.length);
  return {
    x: points.reduce((s, p) => s + p.x, 0) / n,
    y: points.reduce((s, p) => s + p.y, 0) / n,
  };
}

/** The blocks of each section, by their places in the list; null when a block alone is too big. */
export function cutSections(input: SectionInput): number[][] | null {
  if (input.blocks.length === 0) return null;
  const cutter = new Cutter(input);
  const groups = cutter.best();
  return groups && cutter.ordered(groups);
}
