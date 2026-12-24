/**
 * From a picture's pixels to the black-and-white shape the blocks cast, without the person having
 * to hunt for a threshold: the picture becomes one grey tone in which its shape stands out best,
 * Otsu's method finds the grey that parts shape from ground, and empty margins are cut off so that
 * the shape fills the board. Each picture has its own `Look`: what suits one says nothing about the
 * next. Pure functions; the canvas work is in `io/imageLoader.ts`.
 */

import { type Mask, type RasterImage, resampleMask } from '../core/raster';
import { looksInverted } from '../io/imageLoader';

/** A grey picture: one byte per pixel, 0 is dark. */
export interface Tone {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** The person's choices for one picture. */
export interface Look {
  /** Greys below this are dark, counted after `invert`; `auto` is the picture's own. */
  readonly threshold: number | 'auto';
  readonly invert: boolean;
  /** Do not cut off the empty margins. */
  readonly keepMargins: boolean;
}

/** The look of a picture nobody has said anything about. */
export const AS_GIVEN: Look = { threshold: 'auto', invert: false, keepMargins: false };

export interface Split {
  /** Greys below this are the dark ones. */
  readonly threshold: number;
  /** How far apart the two sides' mean greys are. */
  readonly contrast: number;
  /** `contrast`, less for a picture whose greys do not fall into two groups. */
  readonly score: number;
}

/** The threshold when a picture has no two groups of greys to part. */
const MIDDLE = 128;
/** Two groups closer than this are one ground with its noise, not a shape on a ground. */
const MIN_CONTRAST = 12;
/** A colour channel must part the picture this much better than plain brightness to be used. */
const BETTER_THAN_LUMA = 1.3;
/** A frame this uniform, within `GROUND_SPREAD` of its middle colour, is a plain ground. */
const GROUND_SHARE = 0.8;
const GROUND_SPREAD = 30;
/** Margin left round a trimmed shape, as a share of its longer side. */
const MARGIN = 0.08;
/** Trimming that enlarges the shape by less than this is not worth a different board. */
const MIN_GAIN = 1.15;
/** A trimmed picture is not made longer and thinner than this. */
const MAX_ASPECT = 2;

/** Otsu's method: the grey that leaves the two sides most unlike each other. */
export function otsu(tone: Uint8Array): Split {
  const histogram = new Float64Array(256);
  for (const v of tone) histogram[v] = (histogram[v] ?? 0) + 1;
  const total = tone.length;
  let sum = 0;
  let squares = 0;
  for (let v = 0; v < 256; v++) {
    const n = histogram[v] ?? 0;
    sum += n * v;
    squares += n * v * v;
  }
  const spread = squares / total - (sum / total) ** 2;
  let best = 0;
  let first = MIDDLE;
  let last = MIDDLE;
  let contrast = 0;
  let below = 0;
  let sumBelow = 0;
  for (let t = 1; t < 256; t++) {
    const n = histogram[t - 1] ?? 0;
    below += n;
    sumBelow += n * (t - 1);
    if (below === 0 || below === total) continue;
    const gap = (sum - sumBelow) / (total - below) - sumBelow / below;
    const between = (below / total) * (1 - below / total) * gap * gap;
    // Between two flat tones every grey parts them equally well: the middle one is taken.
    if (between > best * (1 + 1e-9)) {
      best = between;
      first = t;
      last = t;
      contrast = gap;
    } else if (between >= best * (1 - 1e-9)) last = t;
  }
  if (contrast < MIN_CONTRAST) return { threshold: MIDDLE, contrast, score: 0 };
  return {
    threshold: Math.round((first + last) / 2),
    contrast,
    score: spread > 0 ? (contrast * best) / spread : 0,
  };
}

/** Visits the index of every pixel on the picture's edge. */
function forBorder(width: number, height: number, visit: (i: number) => void): void {
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
}

/** The colour of a plain ground, read from the picture's edge; null when the edge is not plain. */
function groundOf({ width, height, data }: RasterImage): readonly number[] | null {
  const edge: number[] = [];
  forBorder(width, height, (i) => edge.push(i * 4));
  const ground = [0, 1, 2].map((c) => {
    const values = edge.map((k) => data[k + c] ?? 255).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)] ?? 255;
  });
  const plain = edge.filter((k) =>
    ground.every((g, c) => Math.abs((data[k + c] ?? 255) - g) <= GROUND_SPREAD),
  ).length;
  return plain >= GROUND_SHARE * edge.length ? ground : null;
}

/**
 * The picture in one grey tone, and the threshold that suits it. Brightness as a rule; for a
 * picture whose colours differ more than their brightness does (yellow on white, red on a green as
 * bright) the colour channel, or the distance from the ground's colour, that parts it best.
 */
export function toneOf(image: RasterImage): {
  readonly tone: Tone;
  readonly threshold: number;
  /** One colour all over, give or take its noise: there is no shape in it to part from a ground. */
  readonly blank: boolean;
} {
  const { width, height, data } = image;
  const size = width * height;
  const toneBy = (grey: (k: number) => number): Uint8Array => {
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) out[i] = Math.round(grey(i * 4));
    return out;
  };
  const luma = toneBy(
    (k) => 0.2126 * (data[k] ?? 0) + 0.7152 * (data[k + 1] ?? 0) + 0.0722 * (data[k + 2] ?? 0),
  );
  const plain = otsu(luma);
  let best = { data: luma, ...plain };
  let bestScore = plain.score * BETTER_THAN_LUMA;
  const offer = (tone: Uint8Array): void => {
    const split = otsu(tone);
    if (split.score <= bestScore) return;
    bestScore = split.score;
    best = { data: tone, ...split };
  };
  for (const c of [0, 1, 2]) offer(toneBy((k) => data[k + c] ?? 0));
  const ground = groundOf(image);
  if (ground) {
    const [r = 0, g = 0, b = 0] = ground;
    offer(
      toneBy(
        (k) =>
          255 -
          Math.hypot((data[k] ?? 0) - r, (data[k + 1] ?? 0) - g, (data[k + 2] ?? 0) - b) /
            Math.sqrt(3),
      ),
    );
  }
  let { data: tone, threshold } = best;
  if (tone !== luma) {
    // Which way round a colour channel runs means nothing to the person: the ground is the light.
    let dark = 0;
    let edge = 0;
    forBorder(width, height, (i) => {
      edge++;
      if ((tone[i] ?? 0) < threshold) dark++;
    });
    if (dark > edge / 2) {
      tone = tone.map((v) => 255 - v);
      threshold = 256 - threshold;
    }
  }
  return { tone: { width, height, data: tone }, threshold, blank: best.score === 0 };
}

/** The threshold a look comes to: `auto` turned round with the picture gives exactly the rest. */
export function thresholdOf(auto: number, { threshold, invert }: Look): number {
  if (threshold !== 'auto') return threshold;
  return invert ? 256 - auto : auto;
}

/** The look with light and dark swapped; a threshold set by hand turns round with the picture. */
export function turned(look: Look, invert: boolean): Look {
  if (invert === look.invert) return look;
  const { threshold } = look;
  return { ...look, invert, threshold: threshold === 'auto' ? 'auto' : 256 - threshold };
}

function darkOf({ width, height, data }: Tone, threshold: number, invert: boolean): Mask {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const v = data[i] ?? 0;
    if ((invert ? 255 - v : v) < threshold) out[i] = 1;
  }
  return { width, height, data: out };
}

/** How a new picture is read: its own threshold, and turned round when its ground is dark. */
export function firstLook(tone: Tone, auto: number): Look {
  return {
    threshold: 'auto',
    invert: looksInverted(darkOf(tone, auto, false)),
    keepMargins: false,
  };
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** `size` widened about its middle to `wanted`, kept inside 0…`limit`. */
function widen(at: number, size: number, wanted: number, limit: number): readonly [number, number] {
  const to = Math.min(limit, Math.max(size, Math.round(wanted)));
  const from = Math.round(at + size / 2 - to / 2);
  return [Math.max(0, Math.min(limit - to, from)), to];
}

/**
 * The part of the picture its shape fills, with a small margin; null when the shape fills the
 * picture well enough already. Never beyond the picture's own edge: a shape cut off there stays so.
 */
export function trimBox(mask: Mask): Box | null {
  let x0 = mask.width;
  let x1 = -1;
  let y0 = mask.height;
  let y1 = -1;
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      if (mask.data[y * mask.width + x] !== 1) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const margin = 2 * MARGIN * Math.max(w, h);
  const wide = Math.max(w + margin, (h + margin) / MAX_ASPECT);
  const high = Math.max(h + margin, (w + margin) / MAX_ASPECT);
  const [x, width] = widen(x0, w, wide, mask.width);
  const [y, height] = widen(y0, h, high, mask.height);
  const gain = Math.max(mask.width, mask.height) / Math.max(width, height);
  return gain >= MIN_GAIN ? { x, y, width, height } : null;
}

function crop(mask: Mask, box: Box): Mask {
  const data = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) {
    const from = (box.y + y) * mask.width + box.x;
    data.set(mask.data.subarray(from, from + box.width), y * box.width);
  }
  return { width: box.width, height: box.height, data };
}

export interface Prepared {
  /** What the blocks cast: dark is 1. */
  readonly mask: Mask;
  /** The threshold used, whoever chose it. */
  readonly threshold: number;
  /** There are empty margins to cut off, whether or not they were. */
  readonly hasMargins: boolean;
  readonly trimmed: boolean;
}

/** `canTrim` is false for a silhouette: it is fitted round the lamp whatever its margins. */
export function prepare(tone: Tone, auto: number, look: Look, canTrim = true): Prepared {
  const threshold = thresholdOf(auto, look);
  const whole = darkOf(tone, threshold, look.invert);
  const box = canTrim ? trimBox(whole) : null;
  const trimmed = box !== null && !look.keepMargins;
  return {
    mask: trimmed ? crop(whole, box) : whole,
    threshold,
    hasMargins: box !== null,
    trimmed,
  };
}

/** Looked at this small: specks a shadow could never draw anyway do not count, only what is left. */
const SPECK_VIEW_PX = 200;
/** Separate dark and light patches from which the picture is texture, not a shape. */
const SPECKLED_PATCHES = 40;

/** How many separate patches of dark, and of light, there are (joined side by side, not at corners). */
export function patches({ width, data }: Mask): number {
  const seen = new Uint8Array(data.length);
  const stack: number[] = [];
  let count = 0;
  for (let start = 0; start < data.length; start++) {
    if (seen[start] === 1) continue;
    count++;
    const side = data[start];
    seen[start] = 1;
    stack.push(start);
    const visit = (i: number): void => {
      if (seen[i] === 1 || data[i] !== side) return;
      seen[i] = 1;
      stack.push(i);
    };
    for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
      const x = i % width;
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (i >= width) visit(i - width);
      if (i < data.length - width) visit(i + width);
    }
  }
  return count;
}

/** Whether a picture came out as specks, as a photograph of hair or leaves does, not as a shape. */
export function speckled(mask: Mask): boolean {
  const scale = Math.min(1, SPECK_VIEW_PX / Math.max(mask.width, mask.height));
  const px = (v: number): number => Math.max(1, Math.round(v * scale));
  return patches(resampleMask(mask, px(mask.width), px(mask.height))) >= SPECKLED_PATCHES;
}
