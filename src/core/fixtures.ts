/**
 * Reference targets shared by the tests and `tools/render.ts`: the blob, the
 * head in profile and the swept-wing bird the numeric prototype was judged on
 * (`docs/redesign/prototype/proto.py`). Defined on a 400 mm board in the
 * prototype's frame (origin top-left, y down) and scaled to any board.
 */

import { type GridSpec, type Mask, createMask, rasterizeRing } from './raster';
import { type Ring, type Vec2 } from './types';

export type FixtureName = 'blob' | 'head' | 'bird' | 'disc';

type Pt = readonly [number, number];

function ellipse(cx: number, cy: number, rx: number, ry: number, rot = 0, k = 120): Pt[] {
  const out: Pt[] = [];
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (let i = 0; i < k; i++) {
    const t = (i * 2 * Math.PI) / k;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    out.push([cx + c * x - s * y, cy + s * x + c * y]);
  }
  return out;
}

/** Polygon round a quadratic Bézier centreline whose width tapers w0 → w1. */
function tube(ctrl: readonly [Pt, Pt, Pt], w0: number, w1: number, k = 60): Pt[] {
  const [p0, p1, p2] = ctrl;
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < k; i++) {
    const t = i / (k - 1);
    const cx = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0];
    const cy = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1];
    const dx = 2 * (1 - t) * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
    const dy = 2 * (1 - t) * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
    const len = Math.hypot(dx, dy);
    const w = (w0 + (w1 - w0) * t) / 2;
    left.push([cx - (dy / len) * w, cy + (dx / len) * w]);
    right.push([cx + (dy / len) * w, cy - (dx / len) * w]);
  }
  return [...left, ...right.reverse()];
}

function polygons(name: FixtureName): Pt[][] {
  switch (name) {
    case 'disc':
      return [ellipse(200, 200, 120, 120, 0, 240)];
    case 'blob': {
      const out: Pt[] = [];
      for (let i = 0; i < 360; i++) {
        const t = (i * 2 * Math.PI) / 360;
        const r = 120 * (1 + 0.12 * Math.sin(3 * t + 1) + 0.08 * Math.cos(5 * t));
        out.push([200 + r * Math.cos(t), 200 + r * Math.sin(t)]);
      }
      return [out];
    }
    case 'head':
      return [
        ellipse(222, 165, 98, 108),
        [
          [140, 110],
          [128, 150],
          [122, 170],
          [98, 198],
          [100, 206],
          [122, 210],
          [114, 222],
          [122, 230],
          [118, 240],
          [128, 262],
          [150, 270],
          [185, 268],
          [190, 300],
          [200, 180],
        ],
        [
          [175, 240],
          [270, 240],
          [275, 400],
          [168, 400],
        ],
        ellipse(300, 150, 30, 45),
      ];
    case 'bird':
      return [
        ellipse(200, 235, 38, 62, 0.15),
        ellipse(205, 165, 22, 22),
        [
          [222, 158],
          [262, 170],
          [224, 176],
        ],
        tube(
          [
            [185, 215],
            [110, 230],
            [25, 50],
          ],
          46,
          7,
        ),
        tube(
          [
            [220, 210],
            [330, 260],
            [375, 95],
          ],
          42,
          6,
        ),
        [
          [188, 280],
          [212, 280],
          [250, 375],
          [215, 340],
          [200, 385],
          [185, 340],
          [148, 372],
        ],
      ];
  }
}

/** Fixture polygons in world mm on `grid`'s board (square boards assumed). */
export function fixtureRings(name: FixtureName, grid: GridSpec): Ring[] {
  const s = Math.min(grid.board.width, grid.board.height) / 400;
  return polygons(name).map((poly) => poly.map(([x, y]): Vec2 => ({ x: (x - 200) * s, y: (200 - y) * s })));
}

/** Rasterise a fixture onto `grid`. Union of its parts, like the prototype. */
export function fixtureMask(name: FixtureName, grid: GridSpec): Mask {
  const out = createMask(grid.width, grid.height);
  for (const ring of fixtureRings(name, grid)) {
    const part = createMask(grid.width, grid.height);
    rasterizeRing(grid, ring, part);
    for (let i = 0; i < out.data.length; i++) if (part.data[i] === 1) out.data[i] = 1;
  }
  return out;
}
