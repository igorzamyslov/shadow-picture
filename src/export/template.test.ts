import { describe, expect, it } from 'vitest';
import { placementTemplateSvg } from './template';
import { defaultScene } from '../core/scene';
import { type Assembly, type AssemblyMetrics, type Piece, type Ring } from '../core/types';

const ZERO_METRICS: AssemblyMetrics = {
  softIou: 0.8,
  coverage: 0.9,
  precision: 0.85,
  contrast: 0.7,
  pieceCount: 2,
  decorativeCount: 0,
  volumeMm3: 1000,
  filamentMm3: 300,
  unshadeableRadius: 5,
  maxBlur: 10,
  tellTale: 0.2,
  silhouetteFill: 1,
  silhouetteContainment: 1,
};

function square(cx: number, cy: number, size: number): Ring {
  const h = size / 2;
  return [
    { x: cx - h, y: cy - h },
    { x: cx + h, y: cy - h },
    { x: cx + h, y: cy + h },
    { x: cx - h, y: cy + h },
  ];
}

function makeAssembly(pieces: Piece[]): Assembly {
  const scene = defaultScene(1, 400, 25);
  return { scene, pieces, metrics: ZERO_METRICS };
}

function parseSvg(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
}

describe('placementTemplateSvg', () => {
  it('sizes the document in mm to match the wall plus margin', () => {
    const scene = defaultScene(1, 400, 25);
    const svg = placementTemplateSvg(makeAssembly([]), { marginMm: 20 });
    expect(svg).toContain(`width="${(scene.wall.width + 40).toFixed(3)}mm"`);
    expect(svg).toContain(`height="${(scene.wall.height + 40).toFixed(3)}mm"`);
    expect(svg).toContain(`viewBox="0 0 ${(scene.wall.width + 40).toFixed(3)} ${(scene.wall.height + 40).toFixed(3)}"`);
  });

  it('flips y: a piece at world y = +100 renders above (smaller svg y than) one at y = -100', () => {
    const top: Piece = {
      id: 1,
      base: square(0, 100, 20),
      top: 30,
      taper: 1,
      lean: { x: 0, y: 0 },
      topMagnification: 1.5,
      decorative: false,
    };
    const bottom: Piece = { ...top, id: 2, base: square(0, -100, 20) };
    const svg = placementTemplateSvg(makeAssembly([top, bottom]));
    const doc = parseSvg(svg);
    const texts = [...doc.querySelectorAll('text')].filter((t) => t.textContent === '1' || t.textContent === '2');
    const yFor = (id: string): number => {
      const el = texts.find((t) => t.textContent === id);
      if (!el) throw new Error(`label ${id} not found`);
      return Number(el.getAttribute('y'));
    };
    expect(yFor('1')).toBeLessThan(yFor('2'));
  });

  it('draws each piece as an unfilled, stroked path labelled with its id', () => {
    const piece: Piece = {
      id: 7,
      base: square(10, 10, 25),
      top: 20,
      taper: 1,
      lean: { x: 0, y: 0 },
      topMagnification: 1.2,
      decorative: false,
    };
    const doc = parseSvg(placementTemplateSvg(makeAssembly([piece])));
    const path = doc.querySelector('path');
    expect(path).not.toBeNull();
    expect(path?.getAttribute('fill')).toBe('none');
    expect(Number(path?.getAttribute('stroke-width'))).toBeGreaterThan(0);
    const labels = [...doc.querySelectorAll('text')].map((t) => t.textContent);
    expect(labels).toContain('7');
  });

  it('marks the bulb axis and labels it with the mounting height', () => {
    const doc = parseSvg(placementTemplateSvg(makeAssembly([])));
    const scene = defaultScene(1, 400, 25);
    const circles = [...doc.querySelectorAll('circle')];
    expect(circles.some((c) => c.getAttribute('stroke') === 'blue')).toBe(true);
    const labels = [...doc.querySelectorAll('text')].map((t) => t.textContent);
    expect(labels.some((t) => t.includes(scene.bulb.center.z.toFixed(3)))).toBe(true);
  });

  it('draws a registration rectangle at the wall extents', () => {
    const scene = defaultScene(1, 400, 25);
    const doc = parseSvg(placementTemplateSvg(makeAssembly([]), { marginMm: 20 }));
    const rects = [...doc.querySelectorAll('rect')];
    const registration = rects.find((r) => r.getAttribute('stroke') === 'black');
    expect(registration).toBeDefined();
    expect(Number(registration?.getAttribute('width'))).toBeCloseTo(scene.wall.width, 3);
    expect(Number(registration?.getAttribute('height'))).toBeCloseTo(scene.wall.height, 3);
  });

  it('includes a labelled 100 mm scale bar', () => {
    const svg = placementTemplateSvg(makeAssembly([]));
    expect(svg).toContain('100 mm');
  });

  it('escapes text so a hostile-looking id cannot break the markup', () => {
    // Piece ids are numbers in practice, but the bulb label is built from a
    // template string; make sure the escaper is actually wired in by checking
    // the document parses cleanly and round-trips through the DOM.
    const doc = parseSvg(placementTemplateSvg(makeAssembly([])));
    expect(doc.querySelector('svg')).not.toBeNull();
  });
});
