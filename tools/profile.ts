/**
 * Times scatter solves of a fixture, whole and split by stage (dev aid; also
 * usable with --cpu-prof). The split replays `solve`'s scatter path stage by
 * stage, so it must be kept in step with `src/core/solve.ts`.
 * Usage: vite-node tools/profile.ts [fixture|heart] [runs]
 */
import { fixtureMask, silhouetteMask, type FixtureName } from '../src/core/fixtures';
import { rasterizeAssembly } from '../src/core/heightfield';
import { computeMetrics } from '../src/core/metrics';
import { buildProfile, chooseLamp, prefilterTarget } from '../src/core/profile';
import { gridAtResolution } from '../src/core/raster';
import { mulberry32 } from '../src/core/random';
import { solveScatter } from '../src/core/scatter';
import { defaultScene } from '../src/core/scene';
import { renderShadow } from '../src/core/simulate';
import { DEFAULT_CLUSTER_SIZE, defaultSolveOptions, filterParams, solve } from '../src/core/solve';

const which = process.argv[2] ?? 'bird';
const runs = Number(process.argv[3] ?? 3);
const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
const target = fixtureMask(which === 'heart' ? 'head' : (which as FixtureName), grid);
const times: number[] = [];
for (let k = 0; k < runs; k++) {
  const t0 = performance.now();
  const base = { ...defaultSolveOptions(scene, target), seed: 1 };
  const a = solve(
    which === 'heart'
      ? { ...base, silhouette: silhouetteMask('heart', 360, 330), tileStyle: 'shards', gapMm: 1.1 }
      : base,
  );
  times.push(performance.now() - t0);
  if (k === runs - 1)
    console.warn(
      which,
      'min',
      Math.min(...times).toFixed(0),
      'median',
      [...times].sort((p, q) => p - q)[Math.floor(runs / 2)]?.toFixed(0),
      'ms',
      a.pieces.length,
    );
}
if (which !== 'heart') {
  const lap = (() => {
    let t = performance.now();
    return (): string => {
      const n = performance.now();
      const d = n - t;
      t = n;
      return d.toFixed(0);
    };
  })();
  const choice = chooseLamp(grid, target, scene);
  const s = choice ? { ...scene, lamp: { ...scene.lamp, x: choice.x, y: choice.y } } : scene;
  const tLamp = lap();
  const fp = filterParams(s, grid, target, DEFAULT_CLUSTER_SIZE);
  const filtered = prefilterTarget(grid, target, fp.filterRadiusMm);
  const profile = buildProfile(grid, filtered, s.lamp, {
    filterRadiusMm: 0,
    mergeGapMm: fp.mergeGapMm,
  });
  const tProfile = lap();
  const res = solveScatter(
    s,
    grid,
    filtered,
    profile,
    { clusterSize: DEFAULT_CLUSTER_SIZE, pieces: 0.5, gapMm: 1 },
    mulberry32(1),
  );
  const tScatter = lap();
  const hf = rasterizeAssembly(s, profile, res.pieces, 1);
  const tRaster = lap();
  const field = renderShadow(s, hf, hf.grid, { samples: 32 });
  const tSim = lap();
  // The repair pass's extra cost: the same solve with it, less the one
  // without and less the full simulation it shares with the metrics.
  solveScatter(
    s,
    grid,
    filtered,
    profile,
    {
      clusterSize: DEFAULT_CLUSTER_SIZE,
      pieces: 0.5,
      gapMm: 1,
      repair: { target, mmPerPx: 1, samples: 32 },
    },
    mulberry32(1),
  );
  const tRepair = String(Number(lap()) - Number(tScatter) - Number(tSim));
  computeMetrics({
    scene: s,
    profile,
    pieces: res.pieces,
    hf,
    field,
    clusterSize: DEFAULT_CLUSTER_SIZE,
    infeasibleBins: 0,
    droppedFeatures: 0,
    target,
  });
  const tMetrics = lap();
  console.warn(
    `split: lamp ${tLamp}  profile ${tProfile}  scatter ${tScatter}  repair ≈ ${tRepair}  raster ${tRaster}  sim ${tSim}  metrics ${tMetrics} ms`,
  );
}
