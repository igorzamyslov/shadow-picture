/**
 * The kit as the person gets it: the bytes of the real zip, taken apart again.
 */

import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { meshOpenEdges } from '../core/mesh';
import { type Assembly } from '../core/types';
import { zip } from '../io/zip';
import { gnomonSpec } from './gnomon';
import { makeKit, planKit } from './index';
import { orientationMark } from './parts';
import { PdfPage, pdfString, writePdf } from './pdf';
import { angleText, fromPolar, markingCircle, referencePoints, toPolar } from './placement';
import { headAssembly, heartHeadMosaic } from './testAssembly';
import { PAPER_MM, TILE_OVERLAP_MM, layoutTiles } from './tiles';

/** Store-only unzip, by the central directory; checks sizes and CRCs against zlib. */
function unzip(archive: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = archive.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  let at = view.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
    const local = view.getUint32(at + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = archive.slice(start, start + size);
    expect(view.getUint32(at + 16, true), name).toBe(crc32(data));
    expect(out.has(name), `${name} twice`).toBe(false);
    out.set(name, data);
    at += 46 + nameLength;
  }
  expect(at).toBe(end);
  return out;
}

/** Triangle corners of a binary STL. */
function readStl(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  expect(bytes.length).toBe(84 + 50 * count);
  const positions = new Float32Array(count * 9);
  for (let t = 0; t < count; t++)
    for (let k = 0; k < 9; k++)
      positions[t * 9 + k] = view.getFloat32(84 + t * 50 + 12 + k * 4, true);
  return positions;
}

const project = {
  settings: { boardLongMm: 300, threshold: 'auto' },
  seed: 11,
  pictures: { target: 'data:image/png;base64,AAAA' },
};
const kitBytes = (a: Assembly): Map<string, Uint8Array> =>
  unzip(zip(makeKit(a, { project }).files.map((f) => ({ name: f.name, data: f.content }))));

describe('the zip', () => {
  for (const [name, assembly] of [
    ['scatter', headAssembly],
    ['mosaic', heartHeadMosaic],
  ] as const) {
    it(`${name}: every STL in it is closed and has something to print`, () => {
      const files = kitBytes(assembly());
      const stls = [...files].filter(([n]) => n.endsWith('.stl'));
      expect(stls.length).toBeGreaterThan(1);
      for (const [n, bytes] of stls) {
        const positions = readStl(bytes);
        expect(positions.length, n).toBeGreaterThan(0);
        expect(positions.every(Number.isFinite), n).toBe(true);
        expect(meshOpenEdges({ positions }), n).toBe(0);
      }
    }, 60_000);
  }

  it('holds the project exactly as given', () => {
    const text = new TextDecoder().decode(kitBytes(headAssembly()).get('project.json'));
    expect(JSON.parse(text)).toEqual(project);
  });
});

describe('placement table', () => {
  it('puts both points of every block back within 0.1 mm, from the file’s own figures', () => {
    for (const a of [headAssembly(), heartHeadMosaic()]) {
      const csv = new TextDecoder().decode(kitBytes(a).get('placement.csv'));
      const rows = csv.trim().split('\r\n').slice(1);
      expect(rows).toHaveLength(a.pieces.length);
      for (const row of rows) {
        const [id, point, a1, d1, a2, d2] = row.split(',');
        const piece = a.pieces.find((p) => p.id === Number(id));
        if (!piece) throw new Error(`no block ${String(id)}`);
        const ref = referencePoints(a.scene, piece.footprint, orientationMark(a.scene, piece));
        expect(point).toBe(ref.point);
        const p = fromPolar(a.scene, { angleDeg: Number(a1), distanceMm: Number(d1) });
        const q = fromPolar(a.scene, { angleDeg: Number(a2), distanceMm: Number(d2) });
        expect(Math.hypot(p.x - ref.at.x, p.y - ref.at.y), row).toBeLessThan(0.1);
        expect(Math.hypot(q.x - ref.farCorner.x, q.y - ref.farCorner.y), row).toBeLessThan(0.1);
      }
    }
  });

  it('counts clockwise from up', () => {
    const { scene } = headAssembly();
    const { x, y } = scene.lamp;
    expect(toPolar(scene, { x, y: y + 10 })).toEqual({ angleDeg: 0, distanceMm: 10 });
    expect(toPolar(scene, { x: x + 10, y }).angleDeg).toBeCloseTo(90, 9);
    expect(toPolar(scene, { x: x - 10, y }).angleDeg).toBeCloseTo(270, 9);
    expect(angleText(359.99, 1)).toBe('0.0');
  });

  it('picks a circle that fits the surface and reads whole millimetres per degree', () => {
    expect(markingCircle(200, 150)).toMatchObject({ mmPerDegree: 2 });
    expect(markingCircle(1500, 800)).toMatchObject({ mmPerDegree: 20 });
    expect(markingCircle(1500, 250)).toMatchObject({ mmPerDegree: 5 });
    const c = markingCircle(600, 500);
    expect(c.radiusMm).toBeLessThan(600);
    expect((c.radiusMm * Math.PI) / 180).toBeCloseTo(c.mmPerDegree, 9);
  });
});

/** Walks a PDF by its xref table, as a reader does; returns the objects' bodies. */
function readPdf(buffer: ArrayBuffer): { objects: string[]; pages: number } {
  const text = new TextDecoder('latin1').decode(buffer);
  expect(text.length).toBe(buffer.byteLength);
  expect(text.startsWith('%PDF-1.4\n')).toBe(true);
  expect(text.endsWith('%%EOF\n')).toBe(true);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
  const head = /^xref\n0 (\d+)\n/.exec(text.slice(start));
  const size = Number(head?.[1]);
  expect(text.slice(start)).toContain(`trailer\n<< /Size ${String(size)} /Root 1 0 R`);
  const table = start + (head?.[0].length ?? 0);
  expect(text.slice(table, table + 20)).toBe('0000000000 65535 f \n');
  const objects: string[] = [];
  for (let i = 1; i < size; i++) {
    // Entries are exactly 20 bytes; readers index into the table.
    const entry = /^(\d{10}) 00000 n \n$/.exec(text.slice(table + 20 * i, table + 20 * i + 20));
    expect(entry, `entry ${String(i)}`).not.toBeNull();
    const at = Number(entry?.[1]);
    const mark = `${String(i)} 0 obj\n`;
    expect(text.slice(at, at + mark.length)).toBe(mark);
    const body = text.slice(at + mark.length, text.indexOf('\nendobj', at));
    const stream = /^<< \/Length (\d+) >>\nstream\n([^]*)\nendstream$/.exec(body);
    if (body.includes('stream\n')) expect(stream?.[2]?.length).toBe(Number(stream?.[1]));
    objects.push(body);
  }
  const pages = objects.filter((o) => o.includes('/Type /Page ')).length;
  expect(objects[1]).toContain(`/Count ${String(pages)} `);
  return { objects, pages };
}

describe('template.pdf', () => {
  it('writes text and structure a reader can follow', () => {
    const page = new PdfPage(210, 297);
    page.text({ x: 10, y: 10 }, 4, 'Ø30 mm (up) “a\\b” 漢');
    const { objects, pages } = readPdf(writePdf([page, new PdfPage(100, 100)], 'T'));
    expect(pages).toBe(2);
    expect(objects[4]).toContain('/MediaBox [0 0 595.276 841.89]');
    expect(objects[5]).toContain('(\\33030 mm \\(up\\) \\223a\\\\b\\224 ?)');
    expect(pdfString('12 – 3')).toBe('(12 \\226 3)');
  });

  for (const paper of ['a4', 'letter'] as const) {
    it(`${paper}: one page per tile and an overview, all of it covered with 10 mm to spare`, () => {
      const a = headAssembly();
      const plan = planKit(a, { paper, meshPitchMm: 4 });
      const { tiles } = plan;
      const pdf = makeKit(a, { paper, meshPitchMm: 4 }).files.find(
        (f) => f.name === 'template.pdf',
      );
      if (!(pdf?.content instanceof ArrayBuffer)) throw new Error('no PDF');
      const { objects, pages } = readPdf(pdf.content);
      expect(pages).toBe(tiles.pageCount);
      expect(pages).toBe(tiles.rows * tiles.cols + 1);
      const box = PAPER_MM[paper];
      const media = `/MediaBox [0 0 ${String(Number(((box.width * 72) / 25.4).toFixed(3)))} `;
      expect(objects[4]).toContain(media);
      for (const t of tiles.tiles) {
        expect(
          objects.some((o) => o.includes(`row ${String(t.row)}, column ${String(t.col)}`)),
        ).toBe(true);
        const right = tiles.tiles.find((u) => u.row === t.row && u.col === t.col + 1);
        const below = tiles.tiles.find((u) => u.row === t.row + 1 && u.col === t.col);
        if (right) expect(t.max.x - right.min.x).toBeCloseTo(TILE_OVERLAP_MM, 9);
        if (below) expect(below.max.y - t.min.y).toBeCloseTo(TILE_OVERLAP_MM, 9);
      }
      // Every block's outline is inside the tiled area.
      const xs = tiles.tiles.flatMap((t) => [t.min.x, t.max.x]);
      const ys = tiles.tiles.flatMap((t) => [t.min.y, t.max.y]);
      for (const p of a.pieces)
        for (const q of p.footprint) {
          expect(q.x > Math.min(...xs) && q.x < Math.max(...xs)).toBe(true);
          expect(q.y > Math.min(...ys) && q.y < Math.max(...ys)).toBe(true);
        }
    });
  }

  it('draws at 1:1: a block’s corner is where the page says, in points', () => {
    const a = headAssembly();
    const plan = planKit(a, { meshPitchMm: 4 });
    const pdf = makeKit(a, { meshPitchMm: 4 }).files.find((f) => f.name === 'template.pdf');
    const { objects } = readPdf(pdf?.content as ArrayBuffer);
    const first = plan.footprints.values().next().value?.[0];
    if (!first) throw new Error('fixture');
    const index = plan.tiles.tiles.findIndex(
      (t) => first.x > t.min.x && first.x < t.max.x && first.y > t.min.y && first.y < t.max.y,
    );
    const tile = plan.tiles.tiles[index];
    // Objects 5 and 6 are the overview; each page after it is a pair.
    const content = objects[4 + 2 * (index + 1) + 1] ?? '';
    expect(content).toContain('2.834646 0 0 2.834646 0 0 cm');
    const near = (v: number): string => String(Number(v.toFixed(3)));
    expect(content).toContain(
      `${near(first.x - (tile?.min.x ?? 0) + 10)} ${near(first.y - (tile?.min.y ?? 0) + 20)} m`,
    );
  });

  it('tiles only the part with blocks on a big board, and the guide turns to the string', () => {
    const base = headAssembly();
    // The same picture five times and twenty times as big, geometry only.
    const scaled = (k: number): Assembly => ({
      ...base,
      scene: {
        board: { width: 300 * k, height: 300 * k },
        lamp: { ...base.scene.lamp, x: base.scene.lamp.x * k, y: base.scene.lamp.y * k },
      },
      profile: {
        ...base.profile,
        center: { x: base.profile.center.x * k, y: base.profile.center.y * k },
      },
      pieces: base.pieces.map((p) => ({
        ...p,
        footprint: p.footprint.map((q) => ({ x: q.x * k, y: q.y * k })),
      })),
    });
    const five = makeKit(scaled(5), { meshPitchMm: 50, gnomon: gnomonSpec() });
    const text = (kit: typeof five): string =>
      kit.files.find((f) => f.name === 'guide.md')?.content as string;
    expect(five.summary.templatePages).toBeLessThan(60);
    expect(text(five)).toContain('with the cross on the middle of the lamp hole and the UP line');
    expect(text(five)).not.toContain('the string is the practical one');
    const twenty = makeKit(scaled(20), { meshPitchMm: 200 });
    expect(twenty.summary.templatePages).toBeGreaterThan(60);
    expect(text(twenty)).toContain('the string is the practical one');
    const pdf = twenty.files.find((f) => f.name === 'template.pdf')?.content as ArrayBuffer;
    expect(readPdf(pdf).pages).toBe(twenty.summary.templatePages);
    const plan = planKit(base, { meshPitchMm: 4 });
    expect(layoutTiles(base, plan.drawing, 'a4').wholeBoard).toBe(true);
  }, 60_000);
});
