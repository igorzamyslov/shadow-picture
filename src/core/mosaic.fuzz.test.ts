import { describe, it, expect } from 'vitest';
import { fixtureMask, silhouetteMask } from './fixtures';
import { DEFAULT_MOSAIC_GAP_MM, fitSilhouette, solveMosaic } from './mosaic';
import { checkTiles } from './mosaic.testutil';
import { buildProfile } from './profile';
import { gridAtResolution } from './raster';
import { mulberry32 } from './random';
import { defaultScene } from './scene';

// Its own file so vitest runs it beside mosaic.test.ts: a dozen solves plus a
// build-rule check of every tile is the slowest thing the mosaic tests do.
// Six seeds per style: ten found nothing six did not.
// A 1 mm raster keeps it quick; the promises do not depend on it.
const scene = defaultScene(1, 400);
const g1 = gridAtResolution(scene.board, 1);
const head1 = fixtureMask('head', g1);
const heart = silhouetteMask('heart', 240, 220);
const disc = silhouetteMask('trench-disc', 240, 240);

describe('mosaic fuzz', () => {
  it('fuzz: 6 seeds × both styles keep every promise', () => {
    for (const [sil, tileStyle] of [
      [heart, 'shards'],
      [disc, 'masonry'],
    ] as const) {
      const f = fitSilhouette(scene, g1, head1, sil, { moveLamp: false });
      const sc = { ...scene, lamp: { ...scene.lamp, ...f.placement.lamp } };
      const prof = buildProfile(g1, head1, sc.lamp, { filterRadiusMm: 0 });
      for (let seed = 1; seed <= 6; seed++) {
        const res = solveMosaic(
          sc,
          g1,
          head1,
          prof,
          sil,
          { pieces: 0, gapMm: DEFAULT_MOSAIC_GAP_MM, tileStyle, placement: f.placement },
          mulberry32(seed),
        );
        expect(res.pieces.length, `${tileStyle} seed ${String(seed)}`).toBeGreaterThanOrEqual(15);
        checkTiles(sc, prof, res, DEFAULT_MOSAIC_GAP_MM);
      }
    }
  });
});
