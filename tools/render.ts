/**
 * Diagnostic renderer: solve the reference targets and write three-panel PNGs
 * — target (with the mosaic silhouette's tiles outlined, if any), lit board
 * with the simulated soft shadow, and the pieces' heights — so a change can be
 * judged by eye against `docs/redesign/prototype/*.png` and the reference
 * photos.
 *
 * Run with `npm run render`. Output lands in `tools/out/`.
 */
import { mkdirSync } from 'node:fs';
import { PanelStrip } from './png';
import { type FixtureName, type SilhouetteName, fixtureMask, silhouetteMask } from '../src/core/fixtures';
import { rasterizeAssembly } from '../src/core/heightfield';
import { DEFAULT_MOSAIC_GAP_MM, type TileStyle } from '../src/core/mosaic';
import { type RasterImage, gridAtResolution } from '../src/core/raster';
import { defaultScene } from '../src/core/scene';
import { renderHeightMap, renderLitBoard, renderShadow } from '../src/core/simulate';
import { defaultSolveOptions, solve } from '../src/core/solve';

const OUT = new URL('./out/', import.meta.url).pathname;
const PANEL = 400;

function blit(strip: PanelStrip, panel: number, img: RasterImage): void {
  const f = img.width / PANEL;
  for (let y = 0; y < PANEL; y++) {
    for (let x = 0; x < PANEL; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let dy = 0; dy < f; dy++) {
        for (let dx = 0; dx < f; dx++) {
          const k = ((Math.floor(y * f) + dy) * img.width + Math.floor(x * f) + dx) * 4;
          r += img.data[k] ?? 0;
          g += img.data[k + 1] ?? 0;
          b += img.data[k + 2] ?? 0;
          n++;
        }
      }
      strip.set(panel, x, y, r / n, g / n, b / n);
    }
  }
}

const fmt = (v: number, d = 1): string => v.toFixed(d);

interface Case {
  readonly file: string;
  readonly target: FixtureName;
  readonly silhouette?: SilhouetteName;
  readonly style?: TileStyle;
}

function run(c: Case): void {
  const scene = defaultScene(1, 400);
  const grid = gridAtResolution(scene.board, 0.5);
  const target = fixtureMask(c.target, grid);
  const t0 = performance.now();
  const base = { ...defaultSolveOptions(scene, target), seed: 1 };
  const assembly = solve(
    c.silhouette
      ? {
          ...base,
          silhouette: silhouetteMask(c.silhouette, 360, 330),
          tileStyle: c.style ?? 'shards',
          gapMm: DEFAULT_MOSAIC_GAP_MM,
        }
      : base,
  );
  const ms = performance.now() - t0;
  const m = assembly.metrics;

  // The preview is re-simulated finer than the solver's own scoring pass.
  const hf = rasterizeAssembly(assembly.scene, assembly.profile, assembly.pieces, 0.5);
  const field = renderShadow(assembly.scene, hf, hf.grid, { samples: 48 });
  const lit = renderLitBoard(assembly.scene, field, hf, assembly.pieces, { outline: target });
  const heights = renderHeightMap(assembly.scene, hf, assembly.pieces);

  const tgt: RasterImage = {
    width: grid.width,
    height: grid.height,
    data: new Uint8ClampedArray(grid.width * grid.height * 4),
  };
  for (let i = 0; i < target.data.length; i++) {
    const v = target.data[i] === 1 ? 40 : 235;
    tgt.data[i * 4] = v;
    tgt.data[i * 4 + 1] = v;
    tgt.data[i * 4 + 2] = v;
    tgt.data[i * 4 + 3] = 255;
  }
  const strip = new PanelStrip(PANEL, PANEL, c.silhouette ? 4 : 3, 10);
  blit(strip, 0, tgt);
  blit(strip, 1, lit);
  blit(strip, 2, heights);
  if (c.silhouette) {
    // Mosaic: the tiles up close — a 200 mm window round the lamp at 2 px/mm.
    const fine = rasterizeAssembly(assembly.scene, assembly.profile, assembly.pieces, 0.25);
    const zoom = renderHeightMap(assembly.scene, fine, assembly.pieces);
    const px = fine.grid.width / scene.board.width;
    const x0 = Math.round((assembly.scene.lamp.x + scene.board.width / 2 - 100) * px);
    const y0 = Math.round((scene.board.height / 2 - assembly.scene.lamp.y - 100) * px);
    for (let y = 0; y < PANEL; y++) {
      for (let x = 0; x < PANEL; x++) {
        const sx = x0 + x * (200 * px / PANEL);
        const sy = y0 + y * (200 * px / PANEL);
        const k = (Math.floor(sy) * zoom.width + Math.floor(sx)) * 4;
        const inside = sx >= 0 && sy >= 0 && sx < zoom.width && sy < zoom.height;
        strip.set(3, x, y, inside ? (zoom.data[k] ?? 0) : 0, inside ? (zoom.data[k + 1] ?? 0) : 0, inside ? (zoom.data[k + 2] ?? 0) : 0);
      }
    }
  }
  strip.write(`${OUT}${c.file}.png`);

  const roles = { rim: 0, inner: 0, stray: 0, tile: 0 };
  for (const p of assembly.pieces) roles[p.role]++;
  const runs = m.runCoverage
    .map((r) => `run${String(r.run)} ${String(r.binsCovered)}/${String(r.bins)} bins, ${fmt(100 * r.darkFraction, 0)}% dark`)
    .join('; ');
  const rep = assembly.report;
  const mosaic = rep.mosaicCoverage
    ? `  B overhang ${fmt(100 * (rep.silhouetteOverhang ?? 0), 2)} %  B tiled ${fmt(100 * rep.mosaicCoverage.tiled)} %  B covered except gaps ${fmt(100 * rep.mosaicCoverage.exceptGaps)} %  ρ ${fmt(assembly.clusterSize, 2)}  cone-topped ${String(assembly.pieces.filter((p) => p.plane === null).length)}`
    : '';
  console.warn(
    [
      `${c.file.padEnd(18)} ${fmt(ms, 0)} ms  pieces ${String(m.pieces)} (rim ${String(roles.rim)}, inner ${String(roles.inner)}, stray ${String(roles.stray)}, tile ${String(roles.tile)})`,
      `  lit beyond cluster ${fmt(m.litBeyondClusterMm2, 0)} mm² (${fmt(m.litBeyondClusterPct)} %)  IoU ${fmt(m.iouBeyondCluster, 3)}  cov ${fmt(m.coverageBeyondCluster, 3)}  spill ${fmt(m.spill, 3)}`,
      `  outline err mean ${fmt(m.outlineErrorMeanMm)} / p95 ${fmt(m.outlineErrorP95Mm)} mm  inner leak ${fmt(m.innerLeak, 2)}  tallest ${fmt(m.tallestMm)} mm  filament ${fmt(m.filamentGrams, 0)} g`,
      `  infeasible bins ${String(m.infeasibleBins)}  dropped ${JSON.stringify(rep.droppedFeatures)}${rep.lampGate ? `  lamp gate ×${fmt(rep.lampGate.scaleNeeded, 2)}` : ''}`,
      ...(mosaic ? [mosaic] : []),
      `  ${runs}`,
      `  ${rep.notes.join(' | ')}`,
    ].join('\n'),
  );
}

mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
const cases: Case[] = [
  { file: 'blob', target: 'blob' },
  { file: 'head', target: 'head' },
  { file: 'bird', target: 'bird' },
  { file: 'heart-face', target: 'head', silhouette: 'heart', style: 'shards' },
  { file: 'disc-face-masonry', target: 'head', silhouette: 'trench-disc', style: 'masonry' },
];
for (const c of cases) if (only.length === 0 || only.includes(c.file)) run(c);
