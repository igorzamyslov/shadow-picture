/**
 * Shared fixtures for the export tests: one real solve (cheap settings) and a
 * synthetic assembly whose report carries every kind of problem.
 */

import { fixtureMask, silhouetteMask } from '../core/fixtures';
import { DEFAULT_MOSAIC_GAP_MM } from '../core/mosaic';
import { gridAtResolution } from '../core/raster';
import { defaultScene } from '../core/scene';
import { defaultSolveOptions, solve } from '../core/solve';
import { type Assembly, type Metrics } from '../core/types';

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
      tileStyle: 'shards',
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
