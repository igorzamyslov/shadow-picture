import { describe, expect, it } from 'vitest';
import { type Candidate, Cluster } from './cluster';
import { fixtureMask } from './fixtures';
import { buildProfile, chooseLamp, prefilterTarget } from './profile';
import { mulberry32 } from './random';
import { gridAtResolution } from './raster';
import { defaultScene } from './scene';
import { filterParams } from './solve';
import { placeStrays } from './strays';

const RHO = 0.55;
const flat = defaultScene(1, 400);
const grid = gridAtResolution(flat.board, 1);
const picture = fixtureMask('bird', grid);
const lamp = chooseLamp(grid, picture, flat);
if (!lamp) throw new Error('the bird has room for a lamp');
const scene = { ...flat, lamp: { ...flat.lamp, x: lamp.x, y: lamp.y } };
const fp = filterParams(scene, grid, picture, RHO);
const target = prefilterTarget(grid, picture, fp.filterRadiusMm);
const profile = buildProfile(grid, target, scene.lamp, {
  filterRadiusMm: 0,
  mergeGapMm: fp.mergeGapMm,
});

/** A cluster on which only the first `starts` tries at the strays find room for any. */
class Crowded extends Cluster {
  private tries = 0;

  constructor(private readonly starts: number) {
    super(scene, grid, target, profile, { clusterSize: RHO, pieces: 0.5, gapMm: 1 }, mulberry32(1));
  }

  override keepOnly(keep: (index: number) => boolean): void {
    // Every start begins by clearing the board.
    if (!keep(0)) this.tries++;
    super.keepOnly(keep);
  }

  override evaluate(...args: Parameters<Cluster['evaluate']>): Candidate | null {
    return this.tries <= this.starts ? super.evaluate(...args) : null;
  }
}

describe('placeStrays', () => {
  it('keeps the best start when a later one places nothing', () => {
    const s = new Crowded(1);
    placeStrays(s, 20);
    expect(s.placed.length).toBeGreaterThan(0);
    // Put back whole: the bins they draw are counted again.
    expect(s.coverage.some((n) => n > 0)).toBe(true);
  });

  it('places nothing when no start does', () => {
    const s = new Crowded(0);
    placeStrays(s, 20);
    expect(s.placed).toEqual([]);
  });
});
