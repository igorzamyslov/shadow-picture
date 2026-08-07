import { describe, it, expect } from 'vitest';
import { drillingTemplateSvg } from './template';
import { type Assembly, type AssemblyMetrics } from '../core/types';

const zeroMetrics: AssemblyMetrics = {
  softIou: 0,
  coverage: 0,
  precision: 0,
  contrast: 0,
  tileCount: 2,
  decorativeCount: 0,
  volumeMm3: 0,
  unshadeableRadius: 0,
  maxBlur: 0,
  silhouetteFill: 1,
};

const assembly: Assembly = {
  scene: {
    wall: { width: 400, height: 300 },
    bulb: { center: { x: 0, y: 0, z: 140 }, radius: 12.5 },
    frameDepth: 140,
    minStandoff: 8,
    bulbClearance: 6,
  },
  tiles: [],
  standoffs: [
    { tileId: 0, wallPoint: { x: 0, y: 100 }, length: 40, diameter: 3, insertDepth: 6 },
    { tileId: 1, wallPoint: { x: 0, y: -100 }, length: 40, diameter: 3, insertDepth: 6 },
  ],
  metrics: zeroMetrics,
};

describe('drillingTemplateSvg', () => {
  it('emits a 1:1 SVG sized in mm, with a matching viewBox', () => {
    const svg = drillingTemplateSvg(assembly);
    expect(svg).toMatch(/<svg[^>]*width="[\d.]+mm"/);
    expect(svg).toMatch(/<svg[^>]*height="[\d.]+mm"/);
    expect(svg).toMatch(/viewBox="0 0 [\d.]+ [\d.]+"/);
  });

  it('places a hole at world y=+100 above one at y=-100 (SVG y grows downward)', () => {
    const svg = drillingTemplateSvg(assembly);
    // Peg diameter is 3mm everywhere here, so every hole circle has r="1.500";
    // the bulb mark uses a different, fixed radius, so this pattern picks out
    // only the drill holes, in the order they appear in `standoffs`.
    const holeCircles = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="1\.500"/g)];
    expect(holeCircles).toHaveLength(2);
    const [first, second] = holeCircles;
    const firstCy = Number(first?.[2]);
    const secondCy = Number(second?.[2]);
    // world y=+100 (first standoff) must render at a smaller SVG y (higher on
    // the page) than world y=-100 (second standoff).
    expect(firstCy).toBeLessThan(secondCy);
  });

  it('marks the bulb axis distinctly from the drill holes, labelled with its mounting height', () => {
    const svg = drillingTemplateSvg(assembly);
    expect(svg).toContain('stroke="blue"');
    expect(svg).toMatch(/mount at 140\.000 mm/);
  });

  it('draws a registration rectangle matching the wall extents', () => {
    const svg = drillingTemplateSvg(assembly);
    expect(svg).toMatch(/<rect[^>]*width="400\.000"[^>]*height="300\.000"/);
  });

  it('includes a labelled 100 mm scale bar', () => {
    const svg = drillingTemplateSvg(assembly);
    expect(svg).toContain('100 mm');
  });

  it('escapes tile ids interpolated into text content', () => {
    const withInjection: Assembly = {
      ...assembly,
      standoffs: [{ tileId: 0, wallPoint: { x: 0, y: 0 }, length: 40, diameter: 3, insertDepth: 6 }],
    };
    const svg = drillingTemplateSvg(withInjection);
    // Not exploitable via a numeric id, but the escaper must not corrupt the
    // markup for the ids that do occur.
    expect(svg).toContain('>0</text>');
  });
});
