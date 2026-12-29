/**
 * The base and the stencils of a built-in example: the kit's files, how exact they are, and whether
 * the base changes the shadow.
 *
 *   npx vite-node tools/placement.ts Cat 400 180 [out-folder] [board|surface]
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rasterizeAssembly } from '../src/core/heightfield';
import { bounds } from '../src/core/polygon';
import { gridAtResolution, pixelToWorld } from '../src/core/raster';
import { renderShadow } from '../src/core/simulate';
import { type Assembly } from '../src/core/types';
import { makeKit, planKit } from '../src/export/index';
import { type Drawing, type BaseDrawing, accuracyOf } from '../src/export/placing/index';
import { BASE_MM } from '../src/export/placing/layers';
import { solveExample } from './exampleSolve';

const [name = 'Cat', long = '400', bed = '180', out = 'tools/out/placement', on = 'board'] =
  process.argv.slice(2);
const side = Number(bed);
const mounting = on === 'surface' ? 'surface' : 'board';
const { assembly } = solveExample(name, {
  boardLongMm: Number(long),
  bedWidthMm: side,
  bedDepthMm: side,
  bedHeightMm: side,
  mounting,
});
const say = (text: string): void => {
  console.warn(text);
};
const xs = bounds(assembly.pieces.flatMap((p) => [...p.footprint]));
say(
  `${name}, ${long} mm, bed ${bed} mm: ${String(assembly.pieces.length)} blocks over ${(xs.maxX - xs.minX).toFixed(0)} x ${(xs.maxY - xs.minY).toFixed(0)} mm`,
);

/** The shadow with the base's 0.8 mm in it, against the one without. */
function shadowWithBase({ scene, profile, pieces }: Assembly, drawing: Drawing): void {
  const pitch = 0.5;
  const hf = rasterizeAssembly(scene, profile, pieces, pitch);
  const heights = Float32Array.from(hf.heights);
  const ids = Int32Array.from(hf.ids);
  const fields = drawing.plan.sections.map((_, i) => ({
    field: (drawing as BaseDrawing).field(i),
    bed: drawing.bedOf(i),
  }));
  let base = 0;
  heights.forEach((h, i) => {
    if ((ids[i] ?? -1) >= 0 || h > 0) return;
    const { width } = hf.grid;
    const p = pixelToWorld(hf.grid, i % width, Math.floor(i / width));
    const on = fields.some(
      ({ field, bed: b }) =>
        p.x > b.minX && p.x < b.maxX && p.y > b.minY && p.y < b.maxY && field(p) <= 0,
    );
    if (!on) return;
    heights[i] = BASE_MM;
    ids[i] = pieces.length;
    base++;
  });
  const grid = gridAtResolution(scene.board, pitch);
  const before = renderShadow(scene, hf, grid);
  const after = renderShadow(scene, { ...hf, heights, ids }, grid);
  let lit = 0;
  let changed = 0;
  before.data.forEach((d, i) => {
    if ((ids[i] ?? -1) >= 0) {
      if ((hf.ids[i] ?? -1) < 0 && d < 0.5) lit++;
      return;
    }
    if (Math.abs(d - (after.data[i] ?? 0)) > 0.1) changed++;
  });
  const mm2 = pitch * pitch;
  say(
    `  shadow: ${(changed * mm2).toFixed(1)} mm2 of board beside the base change by more than a tenth; of the ${(base * mm2).toFixed(0)} mm2 of base to be seen ${(lit * mm2).toFixed(0)} mm2 are lit`,
  );
}

for (const placing of ['base', 'stencil'] as const) {
  const options = {
    placing,
    mounting,
    bed: { widthMm: side, depthMm: side, heightMm: side },
  } as const;
  const t = performance.now();
  const kit = makeKit(assembly, options);
  const took = performance.now() - t;
  const { summary, sections } = planKit(assembly, { ...options, meshPitchMm: 8 });
  say(
    `${placing}: ${JSON.stringify(summary.placing)}, ${String(summary.plates)} plates, ${summary.filamentGrams.toFixed(0)} g in all, made in ${(took / 1000).toFixed(1)} s`,
  );
  if (!sections) continue;
  const { mm, bySection, setBy } = accuracyOf(sections);
  say(
    `  within ${mm.toFixed(2)} mm: ${bySection.map((v, i) => `${v?.toFixed(2) ?? '-'} (${setBy[i] ?? ''})`).join(', ')}`,
  );
  if (placing === 'base') shadowWithBase(assembly, sections);
  const folder = join(out, `${name.toLowerCase()}-${long}-${bed}-${placing}`);
  mkdirSync(folder, { recursive: true });
  for (const f of kit.files)
    writeFileSync(
      join(folder, f.name),
      typeof f.content === 'string' ? f.content : new Uint8Array(f.content),
    );
}
