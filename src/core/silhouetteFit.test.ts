/** What a person may say of the silhouette: how large it is at most, and where in it the lamp stands. */

import { describe, expect, it } from 'vitest';
import { lampInSilhouette, silhouetteExtent } from './mosaic';
import { type Mask, createMask } from './raster';
import { defaultScene, keepOutRadius } from './scene';
import { type SolveOptions, defaultSolveOptions, solve } from './solve';
import { type Assembly, type SolveReason } from './types';

const SIDE = 200;
const SCENE = defaultScene(1, 400);

function drawn(inside: (x: number, y: number) => boolean): Mask {
  const mask = createMask(SIDE, SIDE);
  for (let i = 0; i < mask.data.length; i++)
    if (inside((i % SIDE) + 0.5, Math.floor(i / SIDE) + 0.5)) mask.data[i] = 1;
  return mask;
}
const PICTURE = drawn((x, y) => Math.hypot((x - 100) / 85, (y - 100) / 70) < 1);
/** A large round part on the left, a smaller one on the right, and a bar between them. */
const DUMBBELL = drawn(
  (x, y) =>
    Math.hypot(x - 65, y - 100) < 45 ||
    Math.hypot(x - 155, y - 100) < 30 ||
    (Math.abs(y - 100) < 18 && x > 65 && x < 155),
);

const OPTIONS: SolveOptions = {
  ...defaultSolveOptions(SCENE, PICTURE),
  silhouette: DUMBBELL,
  solverMmPerPx: 2,
  metricsMmPerPx: 2,
};
const made = (more: Partial<SolveOptions> = {}): Assembly => solve({ ...OPTIONS, ...more });
const longer = ({ report }: Assembly): number =>
  Math.max(report.silhouetteMm?.width ?? 0, report.silhouetteMm?.height ?? 0);
const held = (a: Assembly): Extract<SolveReason, { code: 'silhouette-held-small' }> | undefined =>
  a.reasons.find((r) => r.code === 'silhouette-held-small');

const free = made();

describe('the largest size of a silhouette', () => {
  it('is measured over its dark part, whatever its margins', () => {
    expect(silhouetteExtent(DUMBBELL)).toEqual({ width: 165, height: 90 });
    expect(longer(free)).toBeCloseTo(165 * (free.placement?.mmPerPx ?? 0));
    expect(longer(free)).toBeGreaterThan(100);
  });

  it('changes nothing where the silhouette is smaller by itself', () => {
    expect(made({ silhouetteMaxMm: longer(free) + 1 }).pieces).toEqual(free.pieces);
  });

  it('is kept, every time in the same way', () => {
    const most = 0.8 * longer(free);
    const small = made({ silhouetteMaxMm: most });
    expect(longer(small)).toBeLessThanOrEqual(most + 1e-6);
    expect(longer(small)).toBeGreaterThan(0.9 * most);
    expect(small.pieces.length).toBeGreaterThan(0);
    expect(made({ silhouetteMaxMm: most }).pieces).toEqual(small.pieces);
  });

  it('gives way to the bulb, and says the least there can be', () => {
    const a = made({ silhouetteMaxMm: 40 });
    const least = held(a)?.leastMm ?? 0;
    expect(least).toBeGreaterThan(40);
    expect(longer(a)).toBeCloseTo(least);
    // The size it names is one that can be had.
    const again = made({ silhouetteMaxMm: Math.ceil(least) });
    expect(held(again)?.leastMm).toBeUndefined();
    expect(longer(again)).toBeLessThanOrEqual(Math.ceil(least) + 1e-6);
  });
});

describe("the lamp's place in a silhouette", () => {
  const RIGHT = { x: 155, y: 100 };

  it('is where the person put it, with the lamp still free in the picture', () => {
    const a = made({ silhouetteLamp: RIGHT });
    expect(a.placement?.anchor.x).toBeCloseTo(RIGHT.x, 0);
    expect(a.placement?.anchor.y).toBeCloseTo(RIGHT.y, 0);
    expect(free.placement?.anchor.x).toBeLessThan(130);
  });

  it('leaves only the size open when the lamp is held in the picture too', () => {
    const scene = { ...SCENE, lamp: { ...SCENE.lamp, x: -40, y: 10 } };
    const both = { scene, autoLamp: false, silhouetteLamp: { x: 70, y: 102 } };
    const a = made(both);
    expect(a.placement?.lamp).toEqual({ x: -40, y: 10 });
    expect(a.placement?.anchor.x).toBeCloseTo(70, 0);
    const most = 0.8 * longer(a);
    expect(longer(made({ ...both, silhouetteMaxMm: most }))).toBeLessThanOrEqual(most + 1e-6);
  });

  it('goes to the nearest one that hides the bulb', () => {
    const at = (x: number, y: number) => lampInSilhouette(DUMBBELL, { x, y }, SCENE, 400);
    expect(at(65, 100)).toEqual({ x: 65, y: 100 });
    const moved = at(198, 100);
    expect(moved.x).toBeLessThan(185);
    expect(moved.x).toBeGreaterThan(150);
    // It is as deep in as the bulb needs with the silhouette as wide as the board.
    expect((185 - moved.x) * (400 / 165)).toBeGreaterThanOrEqual(keepOutRadius(SCENE) - 3);
    // Where none hides it, the deepest.
    const [deepest] = [lampInSilhouette(DUMBBELL, { x: 198, y: 100 }, SCENE, 20)];
    expect(Math.hypot(deepest.x - 65, deepest.y - 100)).toBeLessThan(3);
  });
});
