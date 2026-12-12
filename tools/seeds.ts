/**
 * Headline metrics over several seeds (dev aid): one seed's random path can
 * hide or fake an improvement.
 * Usage: vite-node tools/seeds.ts [seeds=4] [fixture ...]
 */
import { fixtureMask, type FixtureName } from '../src/core/fixtures';
import { gridAtResolution } from '../src/core/raster';
import { defaultScene } from '../src/core/scene';
import { defaultSolveOptions, solve } from '../src/core/solve';

const seeds = Number(process.argv[2] ?? 4);
const names = (process.argv.slice(3).length > 0 ? process.argv.slice(3) : ['bird', 'bird-thin', 'blob', 'head']) as FixtureName[];
const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
for (const name of names) {
  const target = fixtureMask(name, grid);
  const rows: string[] = [];
  let lit = 0;
  let later = 0;
  let ms = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const t0 = performance.now();
    const a = solve({ ...defaultSolveOptions(scene, target), seed });
    const dt = performance.now() - t0;
    const m = a.metrics;
    const run2 = m.runCoverage[1]?.darkFraction ?? 1;
    lit += m.litBeyondClusterPct / seeds;
    later += run2 / seeds;
    ms += dt / seeds;
    rows.push(`${m.litBeyondClusterPct.toFixed(2)}%/${(100 * run2).toFixed(0)}%/${m.iouBeyondCluster.toFixed(3)}/${m.outlineErrorP95Mm.toFixed(1)}/${String(m.pieces)}/${dt.toFixed(0)}`);
  }
  console.warn(`${name.padEnd(10)} mean lit ${lit.toFixed(2)} %  run2 dark ${(100 * later).toFixed(1)} %  ${ms.toFixed(0)} ms | lit/run2/IoU/p95/pieces/ms: ${rows.join('  ')}`);
}
