/** Times the shadow simulation alone on a solved fixture (dev aid). */
import { fixtureMask, type FixtureName } from '../src/core/fixtures';
import { rasterizeAssembly } from '../src/core/heightfield';
import { gridAtResolution } from '../src/core/raster';
import { defaultScene } from '../src/core/scene';
import { renderShadow } from '../src/core/simulate';
import { defaultSolveOptions, solve } from '../src/core/solve';
const fx = (process.argv[2] ?? 'bird') as FixtureName;
const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
const a = solve({ ...defaultSolveOptions(scene, fixtureMask(fx, grid)), seed: 1 });
const hf = rasterizeAssembly(a.scene, a.profile, a.pieces, 1);
let sum = 0;
for (let k = 0; k < 8; k++) {
  const t0 = performance.now();
  const f = renderShadow(a.scene, hf, hf.grid, { samples: 32 });
  const dt = performance.now() - t0;
  if (k >= 3) sum += dt;
  if (k === 7) {
    let s = 0;
    for (const v of f.data) s += v;
    console.warn(fx, 'sim', (sum / 5).toFixed(1), 'ms  checksum', s.toFixed(3));
  }
}
