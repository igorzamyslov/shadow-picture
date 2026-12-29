/**
 * How far a section can shift and turn in its joints, worked out from the shapes
 * themselves: the error that the clearances let in.
 *
 * Each point of its edge that lies close to something fixed may move toward it by
 * the room there is and no more. Together these limits leave a small set of
 * moves, and the worst of them for any point is at one of its corners.
 */

import { type Ring, type Vec2 } from '../../core/types';
import { type Field } from './field';

interface Limit {
  /** a·x + b·y + c·w ≤ room, `w` being the turn times `ARM_MM`. */
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly room: number;
}

/** A turn is measured by what it moves this far out, so that all three are lengths. */
const ARM_MM = 50;
/** Moves past this are not play but a part that is not held. */
export const LOOSE_MM = 5;
const DIRECTIONS = 20;

export interface Play {
  /** The most that a point can move, mm; `LOOSE_MM` or more where nothing stops it. */
  readonly at: (p: Vec2) => number;
}

/** `room` says how far a point is from the nearest thing that does not move. */
export function playOf(outline: readonly Ring[], room: Field, reachMm = 0.45): Play {
  const contacts: { p: Vec2; n: Vec2; room: number }[] = [];
  for (const ring of outline)
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length] ?? a;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l < 0.3) return;
      const n = { x: (b.y - a.y) / l, y: (a.x - b.x) / l };
      for (const t of [0.1, 0.5, 0.9]) {
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const r = room(p);
        if (r > reachMm) continue;
        // Only what lies in front of the edge stops it.
        if (room({ x: p.x + n.x * 0.1, y: p.y + n.y * 0.1 }) > r - 0.05) continue;
        contacts.push({ p, n, room: Math.max(0, r) });
      }
    });
  const mid = {
    x: contacts.reduce((s, c) => s + c.p.x, 0) / Math.max(1, contacts.length),
    y: contacts.reduce((s, c) => s + c.p.y, 0) / Math.max(1, contacts.length),
  };
  const turnOf = ({ p, n }: { p: Vec2; n: Vec2 }): number =>
    ((p.x - mid.x) * n.y - (p.y - mid.y) * n.x) / ARM_MM;
  // Of all that face one way, the two farthest apart say the most.
  const groups = new Map<number, { p: Vec2; n: Vec2; room: number }[]>();
  for (const c of contacts) {
    const k = Math.round((Math.atan2(c.n.y, c.n.x) / (2 * Math.PI)) * DIRECTIONS) % DIRECTIONS;
    const key = (k + DIRECTIONS) % DIRECTIONS;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const limits: Limit[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort((p, q) => turnOf(p) - turnOf(q));
    for (const c of new Set([sorted[0], sorted.at(-1)]))
      if (c) limits.push({ a: c.n.x, b: c.n.y, c: turnOf(c), room: c.room });
  }
  for (const s of [1, -1])
    limits.push(
      { a: s, b: 0, c: 0, room: LOOSE_MM },
      { a: 0, b: s, c: 0, room: LOOSE_MM },
      { a: 0, b: 0, c: s, room: LOOSE_MM },
    );
  const corners: { x: number; y: number; w: number }[] = [];
  limits.forEach((p, i) => {
    limits.slice(i + 1).forEach((q, j) => {
      for (const r of limits.slice(i + j + 2)) {
        const det =
          p.a * (q.b * r.c - q.c * r.b) -
          p.b * (q.a * r.c - q.c * r.a) +
          p.c * (q.a * r.b - q.b * r.a);
        if (Math.abs(det) < 1e-9) continue;
        const x =
          (p.room * (q.b * r.c - q.c * r.b) -
            p.b * (q.room * r.c - q.c * r.room) +
            p.c * (q.room * r.b - q.b * r.room)) /
          det;
        const y =
          (p.a * (q.room * r.c - q.c * r.room) -
            p.room * (q.a * r.c - q.c * r.a) +
            p.c * (q.a * r.room - q.room * r.a)) /
          det;
        const w =
          (p.a * (q.b * r.room - q.room * r.b) -
            p.b * (q.a * r.room - q.room * r.a) +
            p.room * (q.a * r.b - q.b * r.a)) /
          det;
        if (limits.every((l) => l.a * x + l.b * y + l.c * w <= l.room + 1e-6))
          corners.push({ x, y, w });
      }
    });
  });
  return {
    at: (p) =>
      corners.reduce(
        (most, c) =>
          Math.max(
            most,
            Math.hypot(c.x - (c.w / ARM_MM) * (p.y - mid.y), c.y + (c.w / ARM_MM) * (p.x - mid.x)),
          ),
        0,
      ),
  };
}
