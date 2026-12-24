import { describe, expect, it } from 'vitest';
import { type Ring } from '../core/types';
import { LABEL_SIZE_MM, MAP_WIDTH_MM, type MapBlock, mapSheets } from './maps';

const square = (id: number, x: number, y: number, size: number): MapBlock => {
  const ring: Ring = [
    { x, y },
    { x: x + size, y },
    { x: x + size, y: y + size },
    { x, y: y + size },
  ];
  return { id, ring, at: { x, y }, farCorner: { x: x + size, y: y + size } };
};

/** `n` blocks round the middle of a ceiling, crowded toward the lamp as real ones are. */
const ceiling = (n: number, spanMm: number): MapBlock[] =>
  Array.from({ length: n }, (_, i) => {
    const r = (spanMm / 2) * Math.sqrt((i + 1) / n);
    const a = i * 2.39996;
    return square(i + 1, r * Math.cos(a), r * Math.sin(a), 90);
  });

interface Label {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

const labels = (body: string): Label[] =>
  [...body.matchAll(/<text ([^>]*class="number"[^>]*)>([^<]*)<\/text>/g)].map(([, attrs, text]) => {
    const n = (name: string): number =>
      Number(new RegExp(`(?:^| )${name}="([^"]*)"`).exec(attrs ?? '')?.[1]);
    return { text: text ?? '', x: n('x'), y: n('y'), size: n('font-size') };
  });

describe('maps of numbered blocks', () => {
  it('is one map while every number stands clear', () => {
    const sheets = mapSheets({ blocks: ceiling(12, 400) });
    expect(sheets).toHaveLength(1);
    expect(labels(sheets[0]?.body ?? '')).toHaveLength(12);
  });

  it('keeps 700 numbers on a 10 m ceiling 2.5 mm high and apart, on maps that fit a page', () => {
    const blocks = ceiling(700, 7000);
    const sheets = mapSheets({ blocks });
    const [whole, ...parts] = sheets;
    expect(whole?.part).toBe(0);
    expect(parts.length).toBeGreaterThan(3);
    // Every block belongs to one map, which has its number.
    expect(parts.flatMap((s) => s.ids).sort((a, b) => a - b)).toEqual(blocks.map((b) => b.id));
    // Helvetica's digits are 0.71 of the size.
    expect(LABEL_SIZE_MM * 0.71).toBeGreaterThanOrEqual(2.5);
    for (const s of parts) {
      expect(s.width).toBe(MAP_WIDTH_MM);
      expect(s.height).toBeLessThanOrEqual(171);
      const found = labels(s.body);
      for (const id of s.ids) expect(found.map((l) => l.text)).toContain(String(id));
      found.forEach((a, i) => {
        expect(a.size).toBe(LABEL_SIZE_MM);
        for (const b of found.slice(i + 1)) {
          const wide = ((a.text.length + b.text.length) / 2) * 0.56 * LABEL_SIZE_MM;
          expect(
            Math.abs(a.y - b.y) >= 0.71 * LABEL_SIZE_MM || Math.abs(a.x - b.x) >= wide,
            `${a.text} and ${b.text}`,
          ).toBe(true);
        }
      });
    }
  });

  it('stops dividing when two numbers share a place', () => {
    const blocks = [square(1, 0, 0, 10), square(2, 0, 0, 10), square(3, 900, 900, 10)];
    expect(mapSheets({ blocks }).flatMap((s) => s.ids)).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(mapSheets({ blocks: [] })).toEqual([]);
  });
});
