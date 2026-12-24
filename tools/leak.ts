/**
 * Why is the picture beyond the cluster lit? (dev aid)
 *
 * Splits every lit target pixel beyond the cluster zone by cause, judged on
 * the exact ray from the lamp axis through it:
 *  - penumbra:   dark for a point emitter, lit for the real one;
 *  - no blocker: lit even for a point emitter, and no footprint stands on
 *                the ray between the run's inner edge a_k and the pixel —
 *                the strip in front of the first stray, or an angular gap
 *                between strays;
 *  - short:      lit for a point emitter although a footprint stands in
 *                front of it in the same run: that piece's top casts short;
 *  - unprofiled: not in any profile run (filtered away by the opening).
 * Usage: vite-node tools/leak.ts [fixture] [seed]
 */
import { fixtureMask, type FixtureName } from '../src/core/fixtures';
import { rasterizeAssembly } from '../src/core/heightfield';
import { CLUSTER_ZONE_FACTOR } from '../src/core/metrics';
import { binOfDirection, prefilterTarget, runAt } from '../src/core/profile';
import { gridAtResolution } from '../src/core/raster';
import { defaultScene } from '../src/core/scene';
import { renderShadow } from '../src/core/simulate';
import { writePng } from './png';
import { DEFAULT_CLUSTER_SIZE, defaultSolveOptions, filterParams, solve } from '../src/core/solve';
import { MIN_PIECE_HEIGHT_MM } from '../src/core/scene';
import { type Field } from '../src/core/raster';

const fx = (process.argv[2] ?? 'bird') as FixtureName;
const seed = Number(process.argv[3] ?? 1);
const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
const target = fixtureMask(fx, grid);
const a = solve({ ...defaultSolveOptions(scene, target), seed });
const hf = rasterizeAssembly(a.scene, a.profile, a.pieces, 0.5);
const field = renderShadow(a.scene, hf, hf.grid, { samples: 48 });
const point = { ...a.scene, lamp: { ...a.scene.lamp, emitterLateralMm: 0, emitterAxialMm: 0 } };
const pfield = renderShadow(point, hf, hf.grid, { samples: 1 });
const px = 0.5;
const W = hf.grid.width;
const { x: cx, y: cy } = a.profile.center;
const lz = a.scene.lamp.heightMm;
const footAt = (x: number, y: number): number => {
  const ix = Math.floor((x + 200) / px);
  const iy = Math.floor((200 - y) / px);
  if (ix < 0 || iy < 0 || ix >= W || iy >= W) return -1;
  return hf.ids[iy * W + ix] ?? -1;
};
const cnt = { pen: 0, noBlock: 0, short: 0, unprof: 0, run1: 0 };
const gapDepth: number[] = [];
const shortBy: number[] = [];
for (let i = 0; i < hf.ids.length; i++) {
  if ((hf.ids[i] ?? -1) >= 0 || target.data[i] !== 1) continue;
  if ((field.data[i] ?? 0) >= 0.5) continue;
  const x = -200 + ((i % W) + 0.5) * px;
  const y = 200 - (Math.floor(i / W) + 0.5) * px;
  const dx = x - cx;
  const dy = y - cy;
  const r = Math.hypot(dx, dy);
  const runs = a.profile.runs[binOfDirection(a.profile.bins, dx, dy)] ?? [];
  const b1 = runs[0]?.b;
  if (b1 !== undefined && r <= a.clusterSize * b1 * CLUSTER_ZONE_FACTOR) continue;
  const k = runs.findIndex((q) => r >= q.a && r <= q.b);
  if (k < 0) {
    cnt.unprof++;
    continue;
  }
  if (k === 0) {
    cnt.run1++;
    continue;
  }
  if ((pfield.data[i] ?? 0) >= 0.5) {
    cnt.pen++;
    continue;
  }
  const run = runs[k];
  if (!run) continue;
  // March the exact ray from a_k to the pixel: first footprint, best reach.
  const ux = dx / r;
  const uy = dy / r;
  let first = -1;
  let reach = 0;
  for (let t = run.a; t < r - 0.3; t += 0.25) {
    const id = footAt(cx + t * ux, cy + t * uy);
    if (id < 0) continue;
    if (first < 0) first = t;
    const j = Math.floor((200 - (cy + t * uy)) / px) * W + Math.floor((cx + t * ux + 200) / px);
    const h = hf.heights[j] ?? 0;
    reach = Math.max(reach, (t * lz) / (lz - h));
  }
  if (first < 0) {
    cnt.noBlock++;
    gapDepth.push(r - run.a);
  } else {
    cnt.short++;
    shortBy.push(r - reach);
  }
}
const mm = (v: number): string => (v * px * px).toFixed(0);
const med = (v: number[]): string => {
  const s = [...v].sort((p, q) => p - q);
  return s.length
    ? `median ${(s[Math.floor(s.length / 2)] ?? 0).toFixed(1)} p90 ${(s[Math.floor(s.length * 0.9)] ?? 0).toFixed(1)} mm`
    : '-';
};
console.warn(
  `${fx} seed ${String(seed)}: lit beyond cluster — run1 ${mm(cnt.run1)} mm², later runs: penumbra ${mm(cnt.pen)}, no blocker ${mm(cnt.noBlock)} (${med(gapDepth)} past a_k), short ${mm(cnt.short)} (${med(shortBy)} short), unprofiled ${mm(cnt.unprof)} mm²`,
);

// The floor: ideal per-bin blockers. Every pixel a later-run piece could
// stand on (in the filtered picture, in a later run of its bin, cone ≥ h_min)
// is made solid at its cone height, on top of the real pieces. What stays lit
// in the later runs then is out of reach of any piece the rules allow.
const fp = filterParams(a.scene, grid, target, DEFAULT_CLUSTER_SIZE);
const filtered = prefilterTarget(grid, target, fp.filterRadiusMm);
const ideal = {
  grid: hf.grid,
  heights: Float32Array.from(hf.heights),
  ids: Int32Array.from(hf.ids),
};
for (let i = 0; i < ideal.ids.length; i++) {
  if (filtered.data[i] !== 1 || (ideal.ids[i] ?? -1) >= 0) continue;
  const x = -200 + ((i % W) + 0.5) * px;
  const y = 200 - (Math.floor(i / W) + 0.5) * px;
  const hit = runAt(a.profile, x, y);
  if (!hit || hit.index < 1) continue;
  const h = lz * (1 - hit.r / hit.run.b);
  if (h < MIN_PIECE_HEIGHT_MM) continue;
  ideal.ids[i] = 9999;
  ideal.heights[i] = h;
}
const laterLit = (f: Field, ids: Int32Array): number => {
  let n = 0;
  for (let i = 0; i < ids.length; i++) {
    if ((ids[i] ?? -1) >= 0 || target.data[i] !== 1 || (f.data[i] ?? 0) >= 0.5) continue;
    const x = -200 + ((i % W) + 0.5) * px;
    const y = 200 - (Math.floor(i / W) + 0.5) * px;
    const dx = x - cx;
    const dy = y - cy;
    const r = Math.hypot(dx, dy);
    const runs = a.profile.runs[binOfDirection(a.profile.bins, dx, dy)] ?? [];
    const b1 = runs[0]?.b;
    if (b1 !== undefined && r <= a.clusterSize * b1 * CLUSTER_ZONE_FACTOR) continue;
    // Later-run territory: beyond the first run's end on this bin.
    if (b1 !== undefined && r <= b1 + 0.5) continue;
    n++;
  }
  return n;
};
const fIdeal = renderShadow(a.scene, ideal, hf.grid, { samples: 48 });
const pIdeal = renderShadow(point, ideal, hf.grid, { samples: 1 });
console.warn(
  `  beyond run 1: actual ${mm(laterLit(field, hf.ids))} mm² lit; ideal per-bin blockers ${mm(laterLit(fIdeal, ideal.ids))} mm² (point emitter ${mm(laterLit(pIdeal, ideal.ids))} mm²)`,
);

// LEAK_ZOOM="x,y,size": a 4× close-up (mm, y up) of where pieces may stand.
// Grey: a later-run piece may stand here; yellow: in the filtered picture but
// not in its bin's run (the bins' staircase); red: lit picture; blue:
// footprints; dark: shadowed picture.
const zoom = (process.env['LEAK_ZOOM'] ?? '').split(',').map(Number);
if (zoom.length === 3) {
  const [zx = 0, zy = 0, zs = 40] = zoom;
  const f = 4;
  const side = Math.round(zs / px);
  const rgb = new Uint8Array(side * f * side * f * 3);
  for (let y = 0; y < side * f; y++) {
    for (let x = 0; x < side * f; x++) {
      const gx = Math.round((zx + 200) / px) + Math.floor(x / f);
      const gy = Math.round((200 - zy - zs) / px) + Math.floor(y / f);
      const i = gy * W + gx;
      const wx = -200 + (gx + 0.5) * px;
      const wy = 200 - (gy + 0.5) * px;
      const hit = runAt(a.profile, wx, wy);
      let c: [number, number, number] = [245, 245, 245];
      if (filtered.data[i] === 1) c = hit && hit.index >= 1 ? [170, 170, 170] : [240, 220, 60];
      if (target.data[i] === 1 && (field.data[i] ?? 0) < 0.5) c = [230, 0, 0];
      else if (target.data[i] === 1 && filtered.data[i] === 1 && hit && hit.index >= 1)
        c = [90, 90, 90];
      if ((hf.ids[i] ?? -1) >= 0) c = [60, 120, 255];
      rgb.set(c, (y * side * f + x) * 3);
    }
  }
  writePng(new URL('./out/zoom.png', import.meta.url).pathname, side * f, side * f, rgb);
}
const probe = (process.env['LEAK_PROBE'] ?? '').split(',').map(Number);
if (probe.length === 2) {
  const [qx = 0, qy = 0] = probe;
  const gx = Math.floor((qx + 200) / px);
  const gy = Math.floor((200 - qy) / px);
  const i = gy * W + gx;
  const dx = qx - cx;
  const dy = qy - cy;
  const bin = binOfDirection(a.profile.bins, dx, dy);
  console.warn(
    'probe',
    qx,
    qy,
    'raw',
    target.data[i],
    'filtered',
    filtered.data[i],
    'r',
    Math.hypot(dx, dy).toFixed(2),
    'bin',
    bin,
    JSON.stringify(a.profile.runs[bin]),
    'runAt',
    JSON.stringify(runAt(a.profile, qx, qy)?.index),
  );
  for (const d of [-2, -1, 1, 2])
    console.warn('  bin', bin + d, JSON.stringify(a.profile.runs[bin + d]));
}
