/** Which blocks are nearest to a point, and how far: what the bases and stencils are drawn from. */

import { type Bounds, bounds, pointInRing } from '../../core/polygon';
import { type Ring, type Vec2 } from '../../core/types';

/** Side of the squares the blocks are looked up in, mm. */
const SQUARE_MM = 6;

export interface Near {
  /** Distance to its edge, negative inside it; `reachMm` where there is none in reach. */
  readonly d: number;
  /** The nearest point of that edge. */
  readonly x: number;
  readonly y: number;
  /** Its place in the list, -1 for none. */
  readonly block: number;
}

export interface NearTwo {
  readonly first: Near;
  readonly second: Near;
}

export class Nearest {
  private readonly boxes: readonly Bounds[];
  private readonly squares = new Map<string, readonly number[]>();

  constructor(
    private readonly rings: readonly Ring[],
    readonly reachMm: number,
  ) {
    this.boxes = rings.map(bounds);
  }

  private around(p: Vec2): readonly number[] {
    const i = Math.floor(p.x / SQUARE_MM);
    const j = Math.floor(p.y / SQUARE_MM);
    const key = `${String(i)},${String(j)}`;
    const known = this.squares.get(key);
    if (known) return known;
    const far = this.reachMm;
    const found = this.boxes.flatMap((b, k) =>
      b.minX - far <= (i + 1) * SQUARE_MM &&
      b.maxX + far >= i * SQUARE_MM &&
      b.minY - far <= (j + 1) * SQUARE_MM &&
      b.maxY + far >= j * SQUARE_MM
        ? [k]
        : [],
    );
    this.squares.set(key, found);
    return found;
  }

  private to(k: number, p: Vec2): Near {
    const ring = this.rings[k] ?? [];
    let best = Infinity;
    let [x, y] = [p.x, p.y];
    let a = ring[ring.length - 1];
    for (const b of ring) {
      if (a) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l = dx * dx + dy * dy;
        const t = l > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
        const [qx, qy] = [a.x + t * dx, a.y + t * dy];
        const d = (p.x - qx) ** 2 + (p.y - qy) ** 2;
        if (d < best) {
          best = d;
          [x, y] = [qx, qy];
        }
      }
      a = b;
    }
    const d = Math.sqrt(best);
    const box = this.boxes[k];
    const inside =
      box !== undefined &&
      p.x > box.minX &&
      p.x < box.maxX &&
      p.y > box.minY &&
      p.y < box.maxY &&
      pointInRing(ring, p);
    return { d: inside ? -d : d, x, y, block: k };
  }

  private lastAt: Vec2 = { x: Number.NaN, y: Number.NaN };
  private last: readonly Near[] = [];
  /** Every block in reach; kept for the next question, which is mostly about the same point. */
  private all(p: Vec2): readonly Near[] {
    if (p.x !== this.lastAt.x || p.y !== this.lastAt.y) {
      this.last = this.around(p).map((k) => this.to(k, p));
      this.lastAt = p;
    }
    return this.last;
  }

  /** The two nearest of the blocks that `among` takes. */
  two(p: Vec2, among?: (block: number) => boolean): NearTwo {
    const none: Near = { d: this.reachMm, x: p.x, y: p.y, block: -1 };
    let first = none;
    let second = none;
    for (const near of this.all(p)) {
      if (among && !among(near.block)) continue;
      if (near.d < first.d) {
        second = first;
        first = near;
      } else if (near.d < second.d) second = near;
    }
    return { first, second };
  }
}
