/**
 * The lamp's place in the picture and in the silhouette, as the person sees both: in percent of the
 * image, from its middle and up. The settings keep the one in the picture in mm, as a hole in a
 * board is, and the one in the silhouette in percent, as its size is found only by the solve; the
 * core has that one in pixels of the board-sized raster the silhouette is fitted into (`fitMask`),
 * down from the top left.
 */

import { lampInSilhouette } from '../core/mosaic';
import { lampInPicture } from '../core/profile';
import { type Mask } from '../core/raster';
import { type BoardExtents, type Scene, type Vec2 } from '../core/types';
import { type Design } from './settings';

type Size = Pick<Mask, 'width' | 'height'>;

/** Where `fitMask` puts a picture in a raster: how much larger, and from where. */
function fitOf(picture: Size, raster: Size): { scale: number; left: number; top: number } {
  const scale = Math.min(raster.width / picture.width, raster.height / picture.height);
  return {
    scale,
    left: (raster.width - picture.width * scale) / 2,
    top: (raster.height - picture.height * scale) / 2,
  };
}

/** Percent of the picture → pixels of the raster. */
export function spotToRaster({ x, y }: Vec2, picture: Size, raster: Size): Vec2 {
  const { scale, left, top } = fitOf(picture, raster);
  return {
    x: left + (0.5 + x / 100) * picture.width * scale,
    y: top + (0.5 - y / 100) * picture.height * scale,
  };
}

/** And back. */
export function spotFromRaster({ x, y }: Vec2, picture: Size, raster: Size): Vec2 {
  const { scale, left, top } = fitOf(picture, raster);
  return {
    x: 100 * ((x - left) / (picture.width * scale) - 0.5),
    y: 100 * (0.5 - (y - top) / (picture.height * scale)),
  };
}

export interface LampSpot {
  /** Where the lamp stands, in percent. */
  readonly at: Vec2;
  /** The bulb cannot hide where the person put it: `at` is the nearest place where it can. */
  readonly moved: boolean;
}

export interface SilhouetteSpot extends LampSpot {
  /** Where the person put it, as the core is told. */
  readonly asked: Vec2;
}

/** The place the settings name, or the nearest to it that hides the bulb at any size on this board. */
export function silhouetteSpot(
  spot: Vec2,
  picture: Size,
  silhouette: Mask,
  scene: Scene,
): SilhouetteSpot {
  const asked = spotToRaster(spot, picture, silhouette);
  const { width, height } = scene.board;
  const held = lampInSilhouette(silhouette, asked, scene, Math.max(width, height));
  const moved = held !== asked;
  return { at: moved ? spotFromRaster(held, picture, silhouette) : spot, moved, asked };
}

/** Percent of the picture ↔ mm on the board. */
export const spotOnBoard = ({ x, y }: Vec2, { width, height }: BoardExtents): Vec2 => ({
  x: (x / 100) * width,
  y: (y / 100) * height,
});
export const spotFromBoard = ({ x, y }: Vec2, { width, height }: BoardExtents): Vec2 => ({
  x: (100 * x) / width,
  y: (100 * y) / height,
});

/** This place in the picture, or the nearest to it that hides the bulb. `target` covers the board. */
export function pictureSpot(spot: Vec2, target: Mask, scene: Scene): LampSpot {
  const { board } = scene;
  const asked = spotOnBoard(spot, board);
  const { width, height } = target;
  const held = lampInPicture({ width, height, board }, target, asked, scene);
  const moved = held !== asked;
  return { at: moved ? spotFromBoard(held, board) : spot, moved };
}

/** To this many steps in one, inside the image. */
const within = (v: number, steps: number): number =>
  Math.max(-50, Math.min(50, Math.round(steps * v) / steps));

/** The settings that put the lamp at a place in the silhouette, near enough that no block changes. */
export const silhouetteLampAt = ({ x, y }: Vec2): Partial<Design> => ({
  silhouetteLampX: within(x, 1000),
  silhouetteLampY: within(y, 1000),
});
