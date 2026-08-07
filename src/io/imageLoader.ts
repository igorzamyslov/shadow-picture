import { type RasterImage } from '../core/raster';

const MAX_RASTER_SIZE = 512;

/** Load an `HTMLImageElement` from a file. */
export async function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = (): void => {
        resolve(img);
      };
      img.onerror = (): void => {
        reject(new Error(`Failed to load image: ${file.name}`));
      };
      img.src = url;
    });
  } finally {
    // The image keeps a reference; we can revoke the URL now that decode is done.
    URL.revokeObjectURL(url);
  }
}

/** Rasterise an `HTMLImageElement` into RGBA pixel data, downscaled so the longest side ≤ `maxSize`. */
export function rasterise(img: HTMLImageElement, maxSize = MAX_RASTER_SIZE): RasterImage {
  const naturalW = img.naturalWidth;
  const naturalH = img.naturalHeight;
  if (naturalW === 0 || naturalH === 0) {
    throw new Error('Image has zero size');
  }
  const scale = Math.min(1, maxSize / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot acquire 2D context');
  ctx.drawImage(img, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  return { width, height, data };
}

/** Convert a `BinaryMask` to a CSS data-URL (1×1 bytes → b/w PNG-ish) for preview. */
export function maskToDataUrl(mask: { width: number; height: number; data: Uint8Array }): string {
  const canvas = document.createElement('canvas');
  canvas.width = mask.width;
  canvas.height = mask.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot acquire 2D context');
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
