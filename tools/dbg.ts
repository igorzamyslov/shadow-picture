/** Splits the lit picture beyond the cluster by cause (dev aid). */
import { fixtureMask, type FixtureName } from '../src/core/fixtures';
import { rasterizeAssembly } from '../src/core/heightfield';
import { CLUSTER_ZONE_FACTOR } from '../src/core/metrics';
import { binOfDirection } from '../src/core/profile';
import { gridAtResolution } from '../src/core/raster';
import { defaultScene } from '../src/core/scene';
import { renderShadow } from '../src/core/simulate';
import { defaultSolveOptions, solve } from '../src/core/solve';
const fx = (process.argv[2] ?? 'bird') as FixtureName;
const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
const target = fixtureMask(fx, grid);
const a = solve({ ...defaultSolveOptions(scene, target), seed: Number(process.argv[3] ?? 1) });
const hf = rasterizeAssembly(a.scene, a.profile, a.pieces, 0.5);
const field = renderShadow(a.scene, hf, hf.grid, { samples: 32 });
const px = 0.5;
const cnt = { run1: 0, runK: 0, filtered: 0, spill: 0, area1: 0, areaK: 0 };
for (let i = 0; i < hf.ids.length; i++) {
  if ((hf.ids[i] ?? -1) >= 0) continue;
  const x = -200 + ((i % hf.grid.width) + 0.5) * px;
  const y = 200 - (Math.floor(i / hf.grid.width) + 0.5) * px;
  const dx = x - a.profile.center.x;
  const dy = y - a.profile.center.y;
  const r = Math.hypot(dx, dy);
  const runs = a.profile.runs[binOfDirection(a.profile.bins, dx, dy)] ?? [];
  const b1 = runs[0]?.b;
  if (b1 !== undefined && r <= a.clusterSize * b1 * CLUSTER_ZONE_FACTOR) continue;
  const k = runs.findIndex((q) => r >= q.a && r <= q.b);
  const dark = (field.data[i] ?? 0) >= 0.5;
  if (target.data[i] === 1) {
    if (k === 0) cnt.area1++; else if (k > 0) cnt.areaK++;
    if (!dark) { if (k === 0) cnt.run1++; else if (k > 0) cnt.runK++; else cnt.filtered++; }
  } else if (dark) cnt.spill++;
}
const mm = (v: number): string => (v * 0.25).toFixed(0);
console.warn(fx, `lit run1 ${mm(cnt.run1)}/${mm(cnt.area1)} mm², later runs ${mm(cnt.runK)}/${mm(cnt.areaK)} mm², filtered away ${mm(cnt.filtered)} mm², spill ${mm(cnt.spill)} mm²; metrics lit ${a.metrics.litBeyondClusterMm2.toFixed(0)}`);
