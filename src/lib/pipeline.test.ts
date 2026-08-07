import { describe, it, expect } from 'vitest';
import { type RasterImage, binarize, aspectRatio } from './image';
import { defaultScene, voxelOrigin, voxelSize } from './geometry';
import { generatePillars } from './voxels';
import { voxelGridToMesh, triangleCount } from './mesh';
import { meshToStlBinary, meshToStlAscii } from './stl';

/**
 * Generate a synthetic raster image with a filled disc of the given radius
 * around the centre. Disc pixels are black, background is white.
 */
function disc(width: number, height: number, radius: number): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const dx = i - cx;
      const dy = j - cy;
      const inside = dx * dx + dy * dy <= radius * radius;
      const idx = (j * width + i) * 4;
      const v = inside ? 0 : 255;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('end-to-end pipeline', () => {
  it('produces a non-empty STL from a disc shadow image', () => {
    const raster = disc(32, 32, 10);
    const mask = binarize(raster, 128);
    const scene = defaultScene(aspectRatio(raster));
    const { grid, stats } = generatePillars({ scene, shadow: mask });
    expect(stats.solidCount).toBeGreaterThan(0);

    const mesh = voxelGridToMesh(grid, voxelOrigin(scene), voxelSize(scene));
    expect(triangleCount(mesh)).toBeGreaterThan(0);

    const stl = meshToStlBinary(mesh);
    expect(stl.byteLength).toBeGreaterThan(84);

    const ascii = meshToStlAscii(mesh);
    expect(ascii).toContain('facet normal');
    expect(ascii).toContain('vertex');
  });

  it('using a boundary that overlaps the shadow yields fewer pillars than no boundary', () => {
    const shadow = binarize(disc(32, 32, 12), 128);
    const boundary = binarize(disc(32, 32, 8), 128);
    const scene = defaultScene(1);
    const withoutBoundary = generatePillars({ scene, shadow });
    const withBoundary = generatePillars({ scene, shadow, boundary });
    expect(withBoundary.stats.solidCount).toBeLessThanOrEqual(withoutBoundary.stats.solidCount);
    expect(withBoundary.stats.solidCount).toBeGreaterThan(0);
  });
});
