/**
 * Headline metrics over several seeds (dev aid), as mean ± sample standard
 * deviation: one seed's random path can hide or fake an improvement.
 * Usage: vite-node tools/seeds.ts [seeds=8] [fixture|heart ...] [--rows]
 * `heart` is the mosaic of a heart in the head; `--rows` prints every seed.
 */
import { fixtureMask, silhouetteMask, type FixtureName } from '../src/core/fixtures';
import { gridAtResolution } from '../src/core/raster';
import { buildRuleViolations, gapViolations } from '../src/core/rules';
import { defaultScene } from '../src/core/scene';
import { defaultSolveOptions, solve } from '../src/core/solve';

const args = process.argv.slice(2).filter((a) => a !== '--rows');
const rowsWanted = process.argv.includes('--rows');
const seeds = Number(args[0] ?? 8);
const names = args.length > 1 ? args.slice(1) : ['bird', 'bird-thin', 'blob', 'head', 'star'];
const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);

/** "mean ± sd" of the values. */
function spread(values: readonly number[], digits: number): string {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const sd = Math.sqrt(
    values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, values.length - 1),
  );
  return `${mean.toFixed(digits)} ± ${sd.toFixed(digits)}`;
}

for (const name of names) {
  const mosaic = name === 'heart';
  const target = fixtureMask(mosaic ? 'head' : (name as FixtureName), grid);
  const base = {
    ...defaultSolveOptions(scene, target),
    ...(mosaic ? { silhouette: silhouetteMask('heart', 360, 330), gapMm: 1.1 } : {}),
  };
  // The first solve pays for compiling the code; it is not timed.
  solve({ ...base, seed: 1 });
  const got = Array.from({ length: seeds }, (_, i) => {
    const t0 = performance.now();
    const a = solve({ ...base, seed: i + 1 });
    const ms = performance.now() - t0;
    const broken =
      a.pieces.filter((p) => buildRuleViolations(a.scene, a.profile, p).length > 0).length +
      gapViolations(a.pieces, base.gapMm ?? 1).length;
    return { m: a.metrics, ms, run2: 100 * (a.metrics.runCoverage[1]?.darkFraction ?? 1), broken };
  });
  const cols = [
    `lit ${spread(
      got.map((g) => g.m.litBeyondClusterPct),
      2,
    )} %`,
    `spill ${spread(
      got.map((g) => 100 * g.m.spill),
      2,
    )} %`,
    `run2 dark ${spread(
      got.map((g) => g.run2),
      1,
    )} %`,
    `IoU ${spread(
      got.map((g) => g.m.iouBeyondCluster),
      3,
    )}`,
    `p95 ${spread(
      got.map((g) => g.m.outlineErrorP95Mm),
      1,
    )} mm`,
    `pieces ${spread(
      got.map((g) => g.m.pieces),
      0,
    )}`,
    `${spread(
      got.map((g) => g.ms),
      0,
    )} ms`,
    `broken rules ${String(got.reduce((s, g) => s + g.broken, 0))}`,
  ];
  console.warn(`${name.padEnd(10)} ${cols.join('  ')}`);
  if (rowsWanted) {
    got.forEach(({ m, ms, run2 }, i) => {
      console.warn(
        `  seed ${String(i + 1)}: lit ${m.litBeyondClusterPct.toFixed(2)}  run2 ${run2.toFixed(0)}  IoU ${m.iouBeyondCluster.toFixed(3)}  p95 ${m.outlineErrorP95Mm.toFixed(1)}  ${String(m.pieces)} pieces  ${ms.toFixed(0)} ms`,
      );
    });
  }
}
