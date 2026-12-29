/** Solves a built-in example as the page does at its defaults. Shared by the kit's checks. */
import { gridAtResolution, type Mask } from '../src/core/raster';
import { solverPitchFor } from '../src/core/scale';
import { solveWell } from '../src/core/automatic';
import { DEFAULT_CLUSTER_SIZE } from '../src/core/solve';
import { clusterPositionFor } from '../src/core/sizes';
import { type Assembly } from '../src/core/types';
import { EXAMPLES, type ExampleShape, outlineImage } from '../src/ui/examples/index';
import { boardMask, fitMask } from '../src/ui/pictures';
import { AS_GIVEN, prepare, toneOf } from '../src/ui/prepare';
import {
  DEFAULT_SETTINGS,
  type Settings,
  changeSettings,
  sceneOf,
  silhouetteCluster,
  usableBed,
} from '../src/ui/settings';

export interface SolvedExample {
  readonly assembly: Assembly;
  readonly settings: Settings;
}

export function solveExample(name: string, patch: Partial<Settings> = {}): SolvedExample {
  const example = EXAMPLES.find((e) => e.name.startsWith(name));
  if (!example) throw new Error(`no example ${name}`);
  const settings = changeSettings(DEFAULT_SETTINGS, patch);
  const maskOf = ({ outline }: ExampleShape, canTrim: boolean): Mask => {
    const { tone, threshold } = toneOf(outlineImage(outline));
    return prepare(tone, threshold, AS_GIVEN, canTrim).mask;
  };
  const picture = maskOf(example.picture, true);
  const scene = sceneOf(settings, picture.width / picture.height);
  const grid = gridAtResolution(scene.board, solverPitchFor(scene.board));
  const assembly = solveWell({
    scene,
    target: boardMask(picture, grid),
    ...(example.silhouette && {
      silhouette: fitMask(maskOf(example.silhouette, false), grid.width, grid.height),
      mosaicClusterSize: silhouetteCluster(settings),
    }),
    pieces: settings.pieces,
    clusterSize: DEFAULT_CLUSTER_SIZE,
    clusterPosition: clusterPositionFor(settings.boardLongMm),
    maxPieceMm: usableBed(settings),
    seed: settings.seed,
    autoLamp: settings.autoLamp,
  });
  return { assembly, settings };
}
