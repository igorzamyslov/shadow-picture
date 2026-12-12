/** Times three solves of a fixture, for --cpu-prof runs (dev aid). */
import { fixtureMask, silhouetteMask } from '../src/core/fixtures';
import { gridAtResolution } from '../src/core/raster';
import { defaultScene } from '../src/core/scene';
import { defaultSolveOptions, solve } from '../src/core/solve';
const which = process.argv[2] ?? 'bird';
const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
for (let k = 0; k < 3; k++) {
  const t0 = performance.now();
  const base = { ...defaultSolveOptions(scene, fixtureMask(which === 'heart' ? 'head' : (which as 'bird'), grid)), seed: 1 };
  const a = solve(which === 'heart' ? { ...base, silhouette: silhouetteMask('heart', 360, 330), tileStyle: 'shards', gapMm: 1.1 } : base);
  console.warn(which, (performance.now() - t0).toFixed(0), 'ms', a.pieces.length);
}
