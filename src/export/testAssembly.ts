/**
 * Shared fixtures for the export tests: one real solve (cheap settings) and a
 * synthetic assembly whose report carries every kind of problem.
 */

import { fixtureMask, silhouetteMask } from '../core/fixtures';
import { DEFAULT_MOSAIC_GAP_MM } from '../core/mosaic';
import { gridAtResolution } from '../core/raster';
import { defaultScene } from '../core/scene';
import { defaultSolveOptions, solve } from '../core/solve';
import { type Assembly, type Metrics, type Vec2 } from '../core/types';
import { type ExportedFile } from './index';

/** The guide's words with the few marks they were written with: `#`, `**`, `` ` `` and `|`. */
export function wordsOf(html: string): string {
  return html
    .replace(/<style>[^]*?<\/style>|<title>[^]*?<\/title>|<svg[^]*?<\/svg>/g, '')
    .replace(/<h([1-3])>/g, (_, level: string) => `\n${'#'.repeat(Number(level))} `)
    .replace(/<\/?strong>/g, '**')
    .replace(/<\/?code>/g, '`')
    .replace(/<tr>/g, '\n|')
    .replace(/<\/t[dh]>/g, ' |')
    .replace(/<t[dh][^>]*>/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/’/g, "'");
}

/** The guide of a kit, as `wordsOf` gives it. */
export function guideWords(files: readonly ExportedFile[]): string {
  const guide = files.find((f) => f.name === 'guide.html')?.content;
  if (typeof guide !== 'string') throw new Error('no guide');
  return wordsOf(guide);
}

let cached: Assembly | null = null;

/** The head fixture on a 300 mm board (250 mm trips the lamp gate), coarse rasters. */
export function headAssembly(): Assembly {
  if (!cached) {
    const scene = defaultScene(1, 300);
    const grid = gridAtResolution(scene.board, 1);
    cached = solve({
      ...defaultSolveOptions(scene, fixtureMask('head', grid)),
      solverMmPerPx: 1,
      metricsMmPerPx: 2,
    });
  }
  return cached;
}

/** The same picture `k` times as wide, its blocks too: geometry only, the lamp where it was. */
export function enlarged(k: number): Assembly {
  const base = headAssembly();
  const { board, lamp } = base.scene;
  const at = ({ x, y }: Vec2): Vec2 => ({ x: x * k, y: y * k });
  return {
    ...base,
    scene: {
      board: { width: board.width * k, height: board.height * k },
      lamp: { ...lamp, ...at(lamp) },
    },
    profile: { ...base.profile, center: at(base.profile.center) },
    pieces: base.pieces.map((p) => ({ ...p, footprint: p.footprint.map(at) })),
  };
}

let cachedMosaic: Assembly | null = null;

/**
 * Heart → head mosaic at the app's own settings: its curved tiles have short
 * edges all round, the case the orientation groove must still handle.
 */
export function heartHeadMosaic(): Assembly {
  if (!cachedMosaic) {
    const scene = defaultScene(1, 400);
    const grid = gridAtResolution(scene.board, 0.5);
    cachedMosaic = solve({
      ...defaultSolveOptions(scene, fixtureMask('head', grid)),
      silhouette: silhouetteMask('heart', 300, 270),
      gapMm: DEFAULT_MOSAIC_GAP_MM,
      metricsMmPerPx: 2,
    });
  }
  return cachedMosaic;
}

const zeroMetrics: Metrics = {
  litBeyondClusterMm2: 812,
  litBeyondClusterPct: 4.2,
  runCoverage: [{ run: 1, bins: 700, binsCovered: 690, targetMm2: 15000, darkFraction: 0.93 }],
  outlineErrorMeanMm: 1.1,
  outlineErrorP95Mm: 3.2,
  edgeSoftnessMm: 8,
  edgeSoftnessP90Mm: 13,
  softestPartMm: 13,
  spill: 0.02,
  iouBeyondCluster: Number.NaN,
  coverageBeyondCluster: 0.95,
  innerLeak: 0.3,
  pieces: 0,
  tallestMm: 0,
  volumeMm3: 0,
  filamentMm3: 0,
  filamentGrams: 0,
  infeasibleBins: 7,
  droppedFeatures: 1,
};

/** The real solve with a report that lists every problem the solver can report. */
export function troubledAssembly(): Assembly {
  const base = headAssembly();
  return {
    ...base,
    metrics: zeroMetrics,
    report: {
      infeasibleBins: 7,
      infeasible: [{ bin: 3, run: 0 }],
      droppedFeatures: [
        { run: 2, bins: 40, uncoveredBins: 40, reason: 'no chip fits this feature' },
      ],
      lampGate: { scaleNeeded: 1.37 },
      silhouetteOverhang: 0.042,
      notes: ['a <note> & "quotes"'],
    },
  };
}
