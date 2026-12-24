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
import {
  type FixtureName,
  type SilhouetteName,
  fixtureMask,
  silhouetteMask,
} from '../src/core/fixtures';
import { rasterizeAssembly } from '../src/core/heightfield';
import { type TileStyle } from '../src/core/mosaic';
import { type RasterImage, gridAtResolution } from '../src/core/raster';
import { defaultScene } from '../src/core/scene';
import { renderHeightMap, renderLitBoard, renderShadow } from '../src/core/simulate';
import { CLUSTER_ZONE_FACTOR } from '../src/core/metrics';
import { bounds } from '../src/core/polygon';
import { binOfDirection } from '../src/core/profile';
import { coarseScale, solverPitchFor } from '../src/core/scale';
import {
  USUAL_CLUSTER_POSITION,
  clusterRange,
  mosaicClusterFor,
  suggestLampHeight,
} from '../src/core/sizes';
import { defaultSolveOptions, solve } from '../src/core/solve';
import { type PieceLimit, type Scene } from '../src/core/types';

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
  /** Board side, mm; 400 when absent. The lamp hangs at the height suggested for it. */
  readonly longMm?: number;
  /** The printer; {@link BED} when absent. */
  readonly bed?: PieceLimit;
  /** Place on the compact–spread dial, when not the usual one. */
  readonly clusterPosition?: number;
}

/** What the app takes as the usable part of its default printer, 220 × 220 × 250 mm. */
const BED: PieceLimit = { width: 210, depth: 210, height: 250 };
/** And of a very small one. */
const SMALL_BED: PieceLimit = { width: 90, depth: 90, height: 100 };

function run(c: Case): void {
  const long = c.longMm ?? 400;
  const bed = c.bed ?? BED;
  const plain = defaultScene(1, long);
  const heightMm = suggestLampHeight(long, bed.height);
  const scene: Scene = { ...plain, lamp: { ...plain.lamp, heightMm } };
  /** Everything drawn on the board is drawn this many times larger than at 400 mm. */
  const unit = coarseScale(scene.board);
  const grid = gridAtResolution(scene.board, solverPitchFor(scene.board));
  const target = fixtureMask(c.target, grid);
  const t0 = performance.now();
  // As the app asks for it: a place on the dial, not a cluster size.
  const base = {
    ...defaultSolveOptions(scene, target),
    seed: 1,
    maxPieceMm: bed,
    clusterPosition: c.clusterPosition ?? USUAL_CLUSTER_POSITION,
  };
  const assembly = solve(
    c.silhouette
      ? {
          ...base,
          silhouette: silhouetteMask(c.silhouette, 360, 330),
          tileStyle: c.style ?? 'shards',
          mosaicClusterSize: mosaicClusterFor(clusterRange(scene, 0.3 * long, bed).min),
        }
      : base,
  );
  const ms = performance.now() - t0;
  const m = assembly.metrics;
  /** The height drawn red: 30 mm under the usual lamp. */
  const redMm = 0.75 * heightMm;

  // The preview is re-simulated finer than the solver's own scoring pass.
  const hf = rasterizeAssembly(
    assembly.scene,
    assembly.profile,
    assembly.pieces,
    grid.board.width / grid.width,
  );
  const field = renderShadow(assembly.scene, hf, hf.grid, { samples: 48 });
  const lit = renderLitBoard(assembly.scene, field, hf, assembly.pieces, { outline: target });
  const heights = renderHeightMap(assembly.scene, hf, assembly.pieces, redMm);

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
  const strip = new PanelStrip(PANEL, PANEL, 4, 10);
  blit(strip, 0, tgt);
  blit(strip, 1, lit);
  blit(strip, 2, heights);
  if (!c.silhouette) {
    // Scatter: where the shadow is wrong. Red: picture left lit beyond the
    // cluster; blue: shadow where the picture is light; pale red: lit inside
    // the cluster zone (the intended inner leak); yellow: footprints.
    const leak: RasterImage = {
      width: hf.grid.width,
      height: hf.grid.height,
      data: new Uint8ClampedArray(hf.grid.width * hf.grid.height * 4),
    };
    const px = hf.grid.board.width / hf.grid.width;
    const prof = assembly.profile;
    for (let i = 0; i < hf.ids.length; i++) {
      const x = -hf.grid.board.width / 2 + ((i % hf.grid.width) + 0.5) * px;
      const y = hf.grid.board.height / 2 - (Math.floor(i / hf.grid.width) + 0.5) * px;
      const dx = x - prof.center.x;
      const dy = y - prof.center.y;
      const b1 = prof.runs[binOfDirection(prof.bins, dx, dy)]?.[0]?.b;
      const zone =
        b1 !== undefined && Math.hypot(dx, dy) <= assembly.clusterSize * b1 * CLUSTER_ZONE_FACTOR;
      const inT = target.data[i] === 1;
      const dark = (field.data[i] ?? 0) >= 0.5;
      let rgb: [number, number, number] = inT
        ? dark
          ? [70, 70, 70]
          : zone
            ? [240, 170, 170]
            : [230, 0, 0]
        : dark
          ? [0, 90, 255]
          : [245, 245, 245];
      if ((hf.ids[i] ?? -1) >= 0) rgb = [230, 200, 60];
      leak.data.set([...rgb, 255], i * 4);
    }
    blit(strip, 3, leak);
    // And at full resolution, to see a sliver: the whole board, or the
    // window LEAK_WINDOW="x,y,size" (mm, board coordinates, y up) × 3.
    const win = (process.env['LEAK_WINDOW'] ?? '').split(',').map(Number);
    const [wx = 0, wy = 0, ws = 0] = win;
    const zoom = win.length === 3 && ws > 0 ? 3 : 1;
    const x0 = zoom > 1 ? Math.round((wx + hf.grid.board.width / 2) / px) : 0;
    const y0 = zoom > 1 ? Math.round((hf.grid.board.height / 2 - wy - ws) / px) : 0;
    const side = zoom > 1 ? Math.round(ws / px) : leak.width;
    const full = new PanelStrip(side * zoom, side * zoom, 1, 0);
    for (let y = 0; y < side * zoom; y++) {
      for (let x = 0; x < side * zoom; x++) {
        const sx = x0 + Math.floor(x / zoom);
        const sy = y0 + Math.floor(y / zoom);
        const k = (sy * leak.width + sx) * 4;
        full.set(0, x, y, leak.data[k] ?? 0, leak.data[k + 1] ?? 0, leak.data[k + 2] ?? 0);
      }
    }
    full.write(`${OUT}${c.file}-leak.png`);
  } else {
    // Mosaic: the tiles up close — a window round the lamp, 200 mm wide at 400 mm, at twice the scale.
    const fine = rasterizeAssembly(assembly.scene, assembly.profile, assembly.pieces, 0.25 * unit);
    const zoom = renderHeightMap(assembly.scene, fine, assembly.pieces, redMm);
    const px = fine.grid.width / scene.board.width;
    const x0 = Math.round((assembly.scene.lamp.x + scene.board.width / 2 - 100 * unit) * px);
    const y0 = Math.round((scene.board.height / 2 - assembly.scene.lamp.y - 100 * unit) * px);
    for (let y = 0; y < PANEL; y++) {
      for (let x = 0; x < PANEL; x++) {
        const sx = x0 + x * ((200 * unit * px) / PANEL);
        const sy = y0 + y * ((200 * unit * px) / PANEL);
        const k = (Math.floor(sy) * zoom.width + Math.floor(sx)) * 4;
        const inside = sx >= 0 && sy >= 0 && sx < zoom.width && sy < zoom.height;
        strip.set(
          3,
          x,
          y,
          inside ? (zoom.data[k] ?? 0) : 0,
          inside ? (zoom.data[k + 1] ?? 0) : 0,
          inside ? (zoom.data[k + 2] ?? 0) : 0,
        );
      }
    }
  }
  strip.write(`${OUT}${c.file}.png`);

  const roles = { rim: 0, inner: 0, stray: 0, tile: 0 };
  for (const p of assembly.pieces) roles[p.role]++;
  const runs = m.runCoverage
    .map(
      (r) =>
        `run${String(r.run)} ${String(r.binsCovered)}/${String(r.bins)} bins, ${fmt(100 * r.darkFraction, 0)}% dark`,
    )
    .join('; ');
  const rep = assembly.report;
  let largest = 0;
  for (const p of assembly.pieces) {
    const b = bounds(p.footprint);
    largest = Math.max(largest, b.maxX - b.minX, b.maxY - b.minY);
  }
  const mosaic = rep.mosaicCoverage
    ? `  B overhang ${fmt(100 * (rep.silhouetteOverhang ?? 0), 2)} %  B tiled ${fmt(100 * rep.mosaicCoverage.tiled)} %  B covered except gaps ${fmt(100 * rep.mosaicCoverage.exceptGaps)} %  ρ ${fmt(assembly.clusterSize, 2)}  cone-topped ${String(assembly.pieces.filter((p) => p.plane === null).length)}`
    : '';
  console.warn(
    [
      `${c.file.padEnd(18)} ${fmt(ms, 0)} ms  pieces ${String(m.pieces)} (rim ${String(roles.rim)}, inner ${String(roles.inner)}, stray ${String(roles.stray)}, tile ${String(roles.tile)})`,
      `  lit beyond cluster ${fmt(m.litBeyondClusterMm2, 0)} mm² (${fmt(m.litBeyondClusterPct)} %)  IoU ${fmt(m.iouBeyondCluster, 3)}  cov ${fmt(m.coverageBeyondCluster, 3)}  spill ${fmt(m.spill, 3)}`,
      `  outline err mean ${fmt(m.outlineErrorMeanMm)} / p95 ${fmt(m.outlineErrorP95Mm)} mm  inner leak ${fmt(m.innerLeak, 2)}  tallest ${fmt(m.tallestMm)} mm  largest ${fmt(largest, 0)} mm  filament ${fmt(m.filamentGrams, 0)} g`,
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
  { file: 'bird-thin', target: 'bird-thin' },
  { file: 'heart-face', target: 'head', silhouette: 'heart', style: 'shards' },
  { file: 'disc-face-masonry', target: 'head', silhouette: 'trench-disc', style: 'masonry' },
  // Wall and ceiling sizes, the blocks within a printer's bed.
  ...[1200, 3000, 10_000].flatMap((longMm): Case[] => [
    { file: `bird-${String(longMm)}`, target: 'bird', longMm },
    { file: `bird-spread-${String(longMm)}`, target: 'bird', longMm, clusterPosition: 1 },
    {
      file: `heart-face-${String(longMm)}`,
      target: 'head',
      silhouette: 'heart',
      style: 'shards',
      longMm,
    },
    {
      file: `disc-face-masonry-${String(longMm)}`,
      target: 'head',
      silhouette: 'trench-disc',
      style: 'masonry',
      longMm,
    },
  ]),
  { file: 'bird-3000-small-bed', target: 'bird', longMm: 3000, bed: SMALL_BED },
];
for (const c of cases) if (only.length === 0 || only.includes(c.file)) run(c);
