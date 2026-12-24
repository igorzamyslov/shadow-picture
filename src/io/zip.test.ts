import { crc32 as nodeCrc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { baseName, crc32, zip } from './zip';

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

interface ReadEntry {
  name: string;
  data: Uint8Array;
  crc: number;
  flags: number;
  method: number;
}

/** A minimal reader that walks the archive the way unzip does: from the end record. */
function read(archive: Uint8Array): ReadEntry[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = archive.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  let at = view.getUint32(end + 16, true);
  expect(at + centralSize).toBe(end);
  const out: ReadEntry[] = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(view.getUint32(local + 14, true)).toBe(crc);
    const localName = view.getUint16(local + 26, true);
    const extra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + extra;
    out.push({ name, data: archive.subarray(start, start + size), crc, flags, method });
    at += 46 + nameLength;
  }
  return out;
}

describe('crc32', () => {
  it('matches the published check values', () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(text('123456789'))).toBe(0xcbf43926);
    expect(crc32(text('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });

  it('agrees with zlib on random bytes of any length', () => {
    let seed = 1;
    for (let k = 0; k < 200; k++) {
      const bytes = Uint8Array.from({ length: k * 7 }, () => {
        seed = (seed * 48271) % 2147483647;
        return seed & 0xff;
      });
      expect(crc32(bytes)).toBe(nodeCrc32(bytes));
    }
  });
});

describe('zip', () => {
  it('writes an empty archive as just the end record', () => {
    const archive = zip([]);
    expect(archive.length).toBe(22);
    expect(read(archive)).toEqual([]);
  });

  it('stores every entry byte for byte, with its CRC, as UTF-8 names', () => {
    const binary = new Uint8Array([0, 1, 2, 250, 255]);
    const archive = zip([
      { name: 'assembly.md', data: '# Build\n' },
      { name: 'plate-1.stl', data: binary },
      { name: 'plates/größe.svg', data: binary.buffer },
    ]);
    const entries = read(archive);
    expect(entries.map((e) => e.name)).toEqual(['assembly.md', 'plate-1.stl', 'plates/größe.svg']);
    expect(new TextDecoder().decode(entries[0]?.data)).toBe('# Build\n');
    expect(Array.from(entries[1]?.data ?? [])).toEqual([0, 1, 2, 250, 255]);
    expect(Array.from(entries[2]?.data ?? [])).toEqual([0, 1, 2, 250, 255]);
    for (const e of entries) {
      expect(e.method).toBe(0);
      expect(e.flags & 0x0800).toBe(0x0800);
      expect(e.crc).toBe(crc32(e.data));
    }
  });

  it('stamps the given time in MS-DOS form', () => {
    const archive = zip([{ name: 'a', data: 'a' }], new Date(2026, 11, 12, 13, 45, 30));
    const view = new DataView(archive.buffer);
    expect(view.getUint16(10, true)).toBe((13 << 11) | (45 << 5) | 15);
    expect(view.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 12);
  });
});

describe('baseName', () => {
  it('makes a plain file name from a picture name', () => {
    expect(baseName('My Head.png')).toBe('my-head');
    expect(baseName('head (example)')).toBe('head');
    expect(baseName('Café señor.JPEG')).toBe('cafe-senor');
    expect(baseName('???.png')).toBe('shadow-picture');
  });
});
