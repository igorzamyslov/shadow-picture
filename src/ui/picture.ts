/** A picture the person chose, with how it is read. Immutable: a change makes a new one. */

import { type RasterImage } from '../core/raster';
import {
  type LoadedPicture,
  type PixelSize,
  isSeeThrough,
  rasterToDataUrl,
} from '../io/imageLoader';
import { AS_GIVEN, type Look, type Tone, firstLook, toneOf } from './prepare';

export interface Picture {
  readonly name: string;
  /** The picture as the person gave it (2048 px at most), as a data URL: what a kit keeps. */
  readonly source: string;
  /** Its thumbnail. */
  readonly originalUrl: string;
  readonly seeThrough: boolean;
  /** The file's size when it is too small for a smooth outline. */
  readonly small: PixelSize | null;
  readonly tone: Tone;
  /** One colour all over: it has no shape, so nothing is made from it. */
  readonly blank: boolean;
  /** The threshold `auto` stands for. */
  readonly auto: number;
  readonly look: Look;
  /** The invert was the app's guess, not the person's: say so. */
  readonly guessedInvert: boolean;
}

/** Thumbnails are drawn about 150 px wide: twice that for a sharp screen. */
export const THUMB_PX = 320;

/** `look` is given for a picture out of a kit, whose person has already chosen. */
export function makePicture(name: string, loaded: LoadedPicture, look?: Look): Picture {
  const { image, original, small, source } = loaded;
  const { tone, threshold, blank } = toneOf(image);
  // Which way round a plain colour is cannot be told, so there is nothing to guess.
  const first = look ?? (blank ? AS_GIVEN : firstLook(tone, threshold));
  return {
    name,
    source,
    originalUrl: rasterToDataUrl(original, THUMB_PX),
    seeThrough: isSeeThrough(original),
    small,
    tone,
    blank,
    auto: threshold,
    look: first,
    guessedInvert: look === undefined && first.invert,
  };
}

/** An example is shown as it was drawn: its margins are part of it. */
export function examplePicture(name: string, image: RasterImage): Picture {
  const source = rasterToDataUrl(image);
  const picture = makePicture(name, { image, original: image, small: null, source });
  return { ...picture, look: { ...picture.look, keepMargins: true } };
}
