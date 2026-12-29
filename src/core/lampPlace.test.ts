import { describe, expect, it } from 'vitest';
import { solveWell } from './automatic';
import { at, emblem, figure, figureOptions, gridOfPlaces } from './lampPlace.testutil';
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
