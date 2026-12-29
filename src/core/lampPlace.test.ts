import { describe, expect, it } from 'vitest';
import { solveWell, worth } from './automatic';
import { at, emblem, figure, figureOptions, gridOfPlaces, moth } from './lampPlace.testutil';
import { offAxis } from './mosaic';
import { solve } from './solve';

describe("the lamp's own place", () => {
  it.each([
    ['blocks that form an emblem', true],
    ['plain blocks', false],
  ])('is within a point of the best of a grid of places, for %s', (_, withEmblem) => {
    const options = figureOptions(withEmblem);
    const auto = solveWell(options);
    expect(auto.status).toBe('ok');
    const places = gridOfPlaces(options, 5);
    expect(places.length).toBeGreaterThan(6);
    const matches = places
      .map((p) => solve(at(options, p)))
      .filter((a) => a.status === 'ok')
      .map((a) => a.metrics.iouBeyondCluster);
    // With the emblem the place was once chosen without a look at how far its notch lets a block
    // throw its shadow: the match was 73 %, and 94 % elsewhere.
    expect(auto.metrics.iouBeyondCluster).toBeGreaterThan(Math.max(...matches) - 0.01);
  });

  it('is the same each time, and gives the blocks a person gets who puts the lamp there', () => {
    const auto = solveWell(figureOptions(true));
    const again = solveWell({ ...figureOptions(true), target: figure(), silhouette: emblem() });
    expect(again).toEqual(auto);
    expect(solveWell(at(figureOptions(true), auto.scene.lamp)).pieces).toEqual(auto.pieces);
  });
});

describe('a choice a person would make', () => {
  const silhouette = moth();
  const options = { ...figureOptions(true), silhouette };
  const auto = solveWell(options);

  it('does not wash out the head for a crisp hem, nor put the lamp in one wing', () => {
    // By the match alone the softest part, the head, faded over 79 mm of this 1 m picture.
    expect(auto.metrics.softestPartMm).toBeLessThan(68);
    expect(auto.metrics.iouBeyondCluster).toBeGreaterThan(0.96);
    expect(offAxis(silhouette, auto.placement?.anchor ?? { x: 0, y: 0 })).toBeLessThan(0.3);
  });

  it('is within a point of the best pair of places, in the picture and in the silhouette', () => {
    const { width, height } = silhouette;
    const pairs = gridOfPlaces(options, 5).flatMap((p) =>
      [0.3, 0.5, 0.7].map((x) =>
        solve({ ...at(options, p), silhouetteLamp: { x: x * width, y: 0.45 * height } }),
      ),
    );
    const worths = pairs.filter((a) => a.status === 'ok').map((a) => worth(a, silhouette));
    expect(worths.length).toBeGreaterThan(6);
    expect(worth(auto, silhouette)).toBeGreaterThan(Math.max(...worths) - 1);
  });

  it('knows a silhouette that is alike left and right, and no other', () => {
    expect(offAxis(silhouette, { x: silhouette.width / 2, y: 0 })).toBeLessThan(0.02);
    expect(offAxis(silhouette, { x: 0.95 * silhouette.width, y: 0 })).toBeGreaterThan(0.9);
    const half = moth();
    for (let i = 0; i < half.data.length; i++)
      if (i % half.width > half.width / 2 + 30) half.data[i] = 0;
    expect(offAxis(half, { x: 0, y: 0 })).toBe(0);
  });
});
