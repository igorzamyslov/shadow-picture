import { type Mask, type RasterImage } from '../core/raster';

const MAX_RASTER_SIZE = 512;
/** Below this alpha a pixel counts as see-through. */
const CLEAR_ALPHA = 16;
/** A picture whose see-through share is above this has a transparent background. */
const TRANSPARENT_SHARE = 0.02;

/** Load an `HTMLImageElement` from a file. */
export async function loadImageFromFile(file: Blob & { readonly name?: string }): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = (): void => {
        resolve(img);
      };
      img.onerror = (): void => {
        reject(new Error(`${file.name ?? 'That file'} isn't a picture this browser can open.`));
      };
      img.src = url;
    });
  } finally {
    // The image keeps a reference; we can revoke the URL now that decode is done.
    URL.revokeObjectURL(url);
  }
}

/**
 * Rasterise an `HTMLImageElement` into RGBA pixel data, downscaled so the
 * longest side ≤ `maxSize`.
 *
 * A picture with a transparent background (a PNG cut-out) is read by its
 * alpha: whatever is opaque is the shape, whatever its colour, so a white
 * logo on a transparent ground works as well as a black one. The result is
 * always opaque grey, so the threshold acts on it like on any photo.
 */
export function rasterise(img: HTMLImageElement, maxSize = MAX_RASTER_SIZE): RasterImage {
  const naturalW = img.naturalWidth;
  const naturalH = img.naturalHeight;
  if (naturalW === 0 || naturalH === 0) {
    throw new Error('That picture is empty.');
  }
  const scale = Math.min(1, maxSize / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot read pictures.');
  ctx.drawImage(img, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  return flattenAlpha({ width, height, data });
}

/** See `rasterise`: alpha becomes the shape when the background is transparent; otherwise composite on white. */
export function flattenAlpha(image: RasterImage): RasterImage {
  const { width, height, data } = image;
  const count = width * height;
  let clear = 0;
  for (let i = 0; i < count; i++) if ((data[i * 4 + 3] ?? 255) < CLEAR_ALPHA) clear++;
  const cutOut = clear / count > TRANSPARENT_SHARE;
  const out = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    const k = i * 4;
    const a = (data[k + 3] ?? 255) / 255;
    for (let c = 0; c < 3; c++) {
      const v = data[k + c] ?? 255;
      out[k + c] = cutOut ? 255 * (1 - a) : v * a + 255 * (1 - a);
    }
    out[k + 3] = 255;
  }
  return { width, height, data: out };
}

/** The picture with light and dark swapped. */
export function invertRaster(image: RasterImage): RasterImage {
  const out = new Uint8ClampedArray(image.data.length);
  for (let i = 0; i < image.data.length; i += 4) {
    out[i] = 255 - (image.data[i] ?? 0);
    out[i + 1] = 255 - (image.data[i + 1] ?? 0);
    out[i + 2] = 255 - (image.data[i + 2] ?? 0);
    out[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data: out };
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

/** A picture as a PNG data URL, for a thumbnail. */
export function rasterToDataUrl(image: RasterImage): string {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imageData = ctx.createImageData(image.width, image.height);
  imageData.data.set(image.data);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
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
