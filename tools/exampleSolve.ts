/** Solves a built-in example as the page does at its defaults. Shared by the kit's checks. */
import { gridAtResolution, type Mask } from '../src/core/raster';
import { solverPitchFor } from '../src/core/scale';
import { DEFAULT_CLUSTER_SIZE, solve } from '../src/core/solve';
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
  const assembly = solve({
    scene,
    target: boardMask(picture, grid),
    ...(example.silhouette && {
      silhouette: fitMask(maskOf(example.silhouette, false), grid.width, grid.height),
      tileStyle: settings.tileStyle,
      mosaicClusterSize: silhouetteCluster(settings),
    }),
    pieces: settings.pieces,
    clusterSize: DEFAULT_CLUSTER_SIZE,
    clusterPosition: settings.clusterPosition,
    maxPieceMm: usableBed(settings),
    gapMm: settings.gapMm,
    seed: settings.seed,
    autoLamp: settings.autoLamp,
  });
  return { assembly, settings };
}
