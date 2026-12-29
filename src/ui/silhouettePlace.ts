/**
 * The lamp's place in the silhouette, between the two ways it is said: the settings have it in
 * percent of the silhouette's own picture, from its middle and up, so that it stays the same part of
 * it at any size; the core has it in pixels of the board-sized raster the silhouette is fitted into
 * (`fitMask`), down from the top left.
 */

import { type Mask } from '../core/raster';
import { lampInSilhouette } from '../core/mosaic';
import { type Scene, type Vec2 } from '../core/types';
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

export interface SilhouetteSpot {
  /** Where the lamp stands, in percent. */
  readonly at: Vec2;
  /** The bulb cannot hide where the person put it: `at` is the nearest place where it can. */
  readonly moved: boolean;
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

const within = (v: number, steps: number): number =>
  Math.max(-50, Math.min(50, Math.round(steps * v) / steps));

/** The settings that put the lamp at a place pointed at. */
export const silhouetteLampAt = ({ x, y }: Vec2): Partial<Design> => ({
  silhouetteLampX: within(x, 10),
  silhouetteLampY: within(y, 10),
});

/** What fixes the lamp where it is in the silhouette now, near enough that no block changes. */
export const heldInSilhouette = ({ x, y }: Vec2): Partial<Design> => ({
  autoSilhouetteLamp: false,
  silhouetteLampX: within(x, 100),
  silhouetteLampY: within(y, 100),
});
