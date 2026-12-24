import { type Mask, type RasterImage } from '../core/raster';
import { PlainError } from './plainError';

/**
 * The longer side of a picture as it is worked with. A drawing (SVG) is drawn at exactly this.
 * Finer than the board is solved at, because a small shape is cut out of its margins and enlarged.
 */
const MAX_RASTER_SIZE = 1024;
/** The longer side of the copy a kit keeps, at most. */
const MAX_KEPT_SIZE = 2048;
/** File types every browser opens, so a kit can keep them as they are. */
const KEPT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/** Below this alpha a pixel counts as see-through. */
const CLEAR_ALPHA = 16;
/** A picture whose see-through share is above this has a transparent background. */
const TRANSPARENT_SHARE = 0.02;
/** Tones this close to the middle one (of 255) are the same colour, give or take smoothing. */
const SAME_TONE = 32;
/** More than this share in other tones is a second colour, however small (a glyph on a tile). */
const OTHER_TONE_SHARE = 0.01;
/** Lighter than this on white is not a dark shape. */
const LIGHT_TONE = 128;
/** Under this many pixels on its longer side a picture shows its steps in the shadow. */
export const SMALL_PICTURE_PX = 64;

export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** A picture file, read. */
export interface LoadedPicture {
  /** What the shadow is made from: opaque, transparency already read as shape or as white. */
  readonly image: RasterImage;
  /** The same pixels as the file has them, transparency and all, for "As given". */
  readonly original: RasterImage;
  /** The file's own size when it is too small to draw a smooth outline from, else null. */
  readonly small: PixelSize | null;
  /** The file as a data URL, made smaller when it is very large: what a kit keeps. */
  readonly source: string;
}

const SVG_TYPE = 'image/svg+xml';

/**
 * Read a picture file into pixels. Rejects with a sentence for the person.
 *
 * The pixels are always taken from `source`, not from a larger original: a kit keeps only that, and
 * opening it must give the very same pixels, or the blocks would come out different.
 */
export async function readPictureFile(file: File): Promise<LoadedPicture> {
  if (file.type === SVG_TYPE || /\.svg$/i.test(file.name)) return readDrawing(file);
  let img = await loadImageFromFile(file, file.name);
  const size = { width: img.naturalWidth, height: img.naturalHeight };
  let source: string;
  if (KEPT_TYPES.includes(file.type) && Math.max(size.width, size.height) <= MAX_KEPT_SIZE) {
    source = await dataUrlOf(file, file.type);
  } else {
    const canvas = drawn(img, MAX_KEPT_SIZE).canvas;
    // A photo as a JPEG again: as a PNG it would be ten times the size.
    source =
      file.type === 'image/jpeg'
        ? canvas.toDataURL('image/jpeg', 0.92)
        : canvas.toDataURL('image/png');
    img = await loadImageFromFile(fileFromDataUrl(source, file.name), file.name);
  }
  const original = rasterise(img);
  return { image: flattenAlpha(original), original, small: smallSize(size), source };
}

async function readDrawing(file: File): Promise<LoadedPicture> {
  const sized = sizeSvg(await file.text(), MAX_RASTER_SIZE);
  const drawing = sized === null ? file : new Blob([sized], { type: SVG_TYPE });
  const original = rasterise(await loadImageFromFile(drawing, file.name));
  return {
    image: flattenAlpha(original),
    original,
    small: null,
    source: await dataUrlOf(file, SVG_TYPE),
  };
}

/** A file's bytes as a data URL of the given type (a dropped file may not say its own). */
async function dataUrlOf(file: Blob, type: string): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = '';
  // In parts: a call takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(text)}`;
}

/** The file a base64 data URL holds. */
export function fileFromDataUrl(url: string, name: string): File {
  const [head = '', body = ''] = url.split(',', 2);
  const type = /^data:([^;,]+)/.exec(head)?.[1] ?? '';
  return new File([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], name, { type });
}

/** `size` when it is too small for a smooth outline. */
export function smallSize(size: PixelSize): PixelSize | null {
  return Math.max(size.width, size.height) < SMALL_PICTURE_PX ? size : null;
}

/** Load an `HTMLImageElement` from a file. */
export async function loadImageFromFile(file: Blob, name = ''): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = (): void => {
        resolve(img);
      };
      img.onerror = (): void => {
        reject(new PlainError(`${name || 'That file'} isn't a picture this browser can open.`));
      };
      img.src = url;
    });
  } finally {
    // The image keeps a reference; we can revoke the URL now that decode is done.
    URL.revokeObjectURL(url);
  }
}

/** CSS pixels per unit of an SVG length. */
const PX_PER_UNIT: Readonly<Record<string, number>> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

/** An SVG length in pixels; null for a share of the page ("100%"), nothing, or no size at all. */
function svgLength(value: string | null): number | null {
  const [, digits = '', unit = ''] = /^\s*\+?([\d.]+)\s*([a-z]*)\s*$/i.exec(value ?? '') ?? [];
  const px = Number(digits) * (PX_PER_UNIT[unit.toLowerCase()] ?? NaN);
  return Number.isFinite(px) && px > 0 ? px : null;
}

export interface SvgSize extends PixelSize {
  /** Set when the drawing has no usable viewBox: without one, a new size would crop, not scale. */
  readonly viewBox?: string;
}

/**
 * The size to draw an SVG at: its own shape (width and height, else the viewBox), the longer side
 * `longPx`. Browsers disagree on a drawing with only a viewBox, and draw one of size 0 as nothing.
 */
export function svgSize(
  widthAttr: string | null,
  heightAttr: string | null,
  viewBoxAttr: string | null,
  longPx: number,
): SvgSize {
  const box = (viewBoxAttr ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , boxW = 0, boxH = 0] = box;
  const hasBox = box.length === 4 && box.every(Number.isFinite) && boxW > 0 && boxH > 0;
  const w = svgLength(widthAttr);
  const h = svgLength(heightAttr);
  let shape: PixelSize;
  if (w !== null && h !== null) shape = { width: w, height: h };
  else if (hasBox) shape = { width: boxW, height: boxH };
  // What a browser gives a drawing that does not say.
  else shape = { width: w ?? 300, height: h ?? 150 };
  const scale = longPx / Math.max(shape.width, shape.height);
  return {
    width: Math.max(1, Math.round(shape.width * scale)),
    height: Math.max(1, Math.round(shape.height * scale)),
    ...(hasBox ? {} : { viewBox: `0 0 ${String(shape.width)} ${String(shape.height)}` }),
  };
}

/** `source` with an explicit size (`svgSize`), or null when it cannot be read as an SVG. */
function sizeSvg(source: string, longPx: number): string | null {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.querySelector('parsererror')) return null;
  const size = svgSize(
    root.getAttribute('width'),
    root.getAttribute('height'),
    root.getAttribute('viewBox'),
    longPx,
  );
  const width = String(size.width);
  const height = String(size.height);
  root.setAttribute('width', width);
  root.setAttribute('height', height);
  // A size in the style wins over the attributes.
  root.setAttribute(
    'style',
    `${root.getAttribute('style') ?? ''};width:${width}px;height:${height}px`,
  );
  if (size.viewBox !== undefined) root.setAttribute('viewBox', size.viewBox);
  return new XMLSerializer().serializeToString(doc);
}

/** An image on a canvas of its own, downscaled so the longer side ≤ `maxSize`. */
function drawn(
  img: HTMLImageElement,
  maxSize: number,
): { readonly canvas: HTMLCanvasElement; readonly ctx: CanvasRenderingContext2D } {
  const naturalW = img.naturalWidth;
  const naturalH = img.naturalHeight;
  if (naturalW === 0 || naturalH === 0) {
    throw new PlainError('That picture is empty.');
  }
  const scale = Math.min(1, maxSize / Math.max(naturalW, naturalH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(naturalW * scale));
  canvas.height = Math.max(1, Math.round(naturalH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PlainError('This browser cannot read pictures.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

/** The pixels of an image, transparency kept, downscaled so the longer side ≤ `maxSize`. */
export function rasterise(img: HTMLImageElement, maxSize = MAX_RASTER_SIZE): RasterImage {
  const { canvas, ctx } = drawn(img, maxSize);
  const { width, height } = canvas;
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

/** The see-through pixels' share and the strongest alpha in the picture. */
function alphaOf({ data }: RasterImage): { readonly clearShare: number; readonly max: number } {
  let clear = 0;
  let max = 0;
  for (let k = 3; k < data.length; k += 4) {
    const a = data[k] ?? 255;
    if (a < CLEAR_ALPHA) clear++;
    if (a > max) max = a;
  }
  return { clearShare: clear / Math.max(1, data.length / 4), max };
}

/**
 * Whether a picture's shape is its alpha: whatever is not see-through, whatever its colour. True
 * of a cut-out in one tone (a white logo works as well as a black one). Not true when the opaque
 * part has a drawing of its own, such as a black sign on a white tile with clear corners. A cut-out
 * with nothing dark in it is its alpha too: on white it would vanish.
 */
export function alphaIsShape(image: RasterImage): boolean {
  const { data } = image;
  const { clearShare, max } = alphaOf(image);
  if (clearShare <= TRANSPARENT_SHARE || max === 0) return false;
  const tones = new Uint32Array(256);
  let solid = 0;
  for (let k = 0; k < data.length; k += 4) {
    // The smoothed rim of a shape says little of its colour.
    if ((data[k + 3] ?? 255) < max / 2) continue;
    const tone =
      0.2126 * (data[k] ?? 0) + 0.7152 * (data[k + 1] ?? 0) + 0.0722 * (data[k + 2] ?? 0);
    const i = Math.round(tone);
    tones[i] = (tones[i] ?? 0) + 1;
    solid++;
  }
  const toneAt = (share: number): number => {
    let seen = 0;
    for (let t = 0; t < 256; t++) {
      seen += tones[t] ?? 0;
      if (seen > share * solid) return t;
    }
    return 255;
  };
  if (toneAt(OTHER_TONE_SHARE) >= LIGHT_TONE) return true;
  const middle = toneAt(0.5);
  let other = 0;
  for (let t = 0; t < 256; t++) if (Math.abs(t - middle) > SAME_TONE) other += tones[t] ?? 0;
  return other / solid <= OTHER_TONE_SHARE;
}

/**
 * An opaque picture for the threshold: alpha becomes the shape where `alphaIsShape`, otherwise the
 * picture is laid on white. Alpha counts against the picture's strongest, so a logo saved at 40 %
 * opacity is as dark as one saved at full.
 */
export function flattenAlpha(image: RasterImage): RasterImage {
  const { width, height, data } = image;
  const shape = alphaIsShape(image);
  const { max } = alphaOf(image);
  const out = new Uint8ClampedArray(data.length);
  for (let k = 0; k < data.length; k += 4) {
    const a = max === 0 ? 0 : (data[k + 3] ?? 255) / max;
    for (let c = 0; c < 3; c++) {
      const v = data[k + c] ?? 255;
      out[k + c] = shape ? 255 * (1 - a) : v * a + 255 * (1 - a);
    }
    out[k + 3] = 255;
  }
  return { width, height, data: out };
}

/** Whether any of the picture lets the ground behind it through. */
export function isSeeThrough({ data }: RasterImage): boolean {
  for (let k = 3; k < data.length; k += 4) if ((data[k] ?? 255) < 255) return true;
  return false;
}

/**
 * Whether a mask reads as a light shape on a dark ground: most of its border
 * is "dark". A picture's edge is nearly always its background.
 */
export function looksInverted(mask: Mask): boolean {
  const { width, height, data } = mask;
  let dark = 0;
  let total = 0;
  const at = (x: number, y: number): void => {
    total++;
    if (data[y * width + x] === 1) dark++;
  };
  for (let x = 0; x < width; x++) {
    at(x, 0);
    at(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    at(0, y);
    at(width - 1, y);
  }
  return total > 0 && dark / total > 0.6;
}

/** A picture as a PNG data URL, its longer side at most `maxSize` (a thumbnail). */
export function rasterToDataUrl(image: RasterImage, maxSize = Infinity): string {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imageData = ctx.createImageData(image.width, image.height);
  imageData.data.set(image.data);
  ctx.putImageData(imageData, 0, 0);
  const scale = maxSize / Math.max(image.width, image.height);
  if (scale >= 1) return canvas.toDataURL('image/png');
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(image.width * scale));
  small.height = Math.max(1, Math.round(image.height * scale));
  small.getContext('2d')?.drawImage(canvas, 0, 0, small.width, small.height);
  return small.toDataURL('image/png');
}

/** Convert a `BinaryMask` to a CSS data-URL (1×1 bytes → b/w PNG-ish) for preview. */
export function maskToDataUrl(mask: { width: number; height: number; data: Uint8Array }): string {
  const canvas = document.createElement('canvas');
  canvas.width = mask.width;
  canvas.height = mask.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imageData = ctx.createImageData(mask.width, mask.height);
  for (let i = 0; i < mask.data.length; i++) {
    const value = mask.data[i] === 1 ? 0 : 255;
    imageData.data[i * 4] = value;
    imageData.data[i * 4 + 1] = value;
    imageData.data[i * 4 + 2] = value;
    imageData.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

/** The first picture file in a drop or a paste, if any. */
export function pictureFrom(transfer: DataTransfer | null): File | null {
  if (!transfer) return null;
  for (const file of Array.from(transfer.files)) {
    if (file.type.startsWith('image/')) return file;
  }
  for (const item of Array.from(transfer.items)) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return null;
}

/** Whether a drag carries files (its contents are hidden until the drop). */
export function dragHasFiles(transfer: DataTransfer | null): boolean {
  return transfer !== null && Array.from(transfer.types).includes('Files');
}

/** Trigger a browser download for the given binary blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Give the browser a moment to start the download before revoking.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
