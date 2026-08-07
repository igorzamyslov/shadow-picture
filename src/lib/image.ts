export interface RasterImage {
  readonly width: number;
  readonly height: number;
  /** RGBA pixel data; length must be `width * height * 4`. */
  readonly data: Uint8ClampedArray;
}

export interface BinaryMask {
  readonly width: number;
  readonly height: number;
  /** 1 = "black"/material, 0 = "white"/empty. Length = `width * height`. */
  readonly data: Uint8Array;
}

const REC_709_R = 0.2126;
const REC_709_G = 0.7152;
const REC_709_B = 0.0722;

/** Convert an RGBA raster image to a binary mask via a luminance threshold. */
export function binarize(image: RasterImage, threshold: number): BinaryMask {
  const { width, height, data } = image;
  const pixelCount = width * height;
  if (data.length < pixelCount * 4) {
    throw new Error(
      `Image data length ${String(data.length)} < expected ${String(pixelCount * 4)}`,
    );
  }
  const out = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const r = data[idx] ?? 0;
    const g = data[idx + 1] ?? 0;
    const b = data[idx + 2] ?? 0;
    const a = data[idx + 3] ?? 0;
    // Treat transparent pixels as white (no shadow / outside boundary).
    const luminance = a === 0 ? 255 : REC_709_R * r + REC_709_G * g + REC_709_B * b;
    out[i] = luminance < threshold ? 1 : 0;
  }
  return { width, height, data: out };
}

/**
 * Sample a binary mask at normalised UV coordinates.
 *
 * `u` is left→right (0..1), `v` is top→bottom (0..1). Returns `false` for any
 * sample outside `[0, 1]` so out-of-frame voxels are treated as empty.
 */
export function sampleMask(mask: BinaryMask, u: number, v: number): boolean {
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;
  const i = Math.min(Math.floor(u * mask.width), mask.width - 1);
  const j = Math.min(Math.floor(v * mask.height), mask.height - 1);
  return (mask.data[j * mask.width + i] ?? 0) === 1;
}

/** Aspect ratio (width / height) of an image / mask. */
export function aspectRatio(size: { width: number; height: number }): number {
  return size.width / size.height;
}
