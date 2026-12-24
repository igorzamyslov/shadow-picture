/**
 * A store-only ZIP writer: no compression, no dependencies.
 *
 * The build kit is a handful of files that browsers drop when they are
 * downloaded one after another; one archive is one download. STL and SVG
 * compress well, but the kit is a few MB at most and a deflate encoder is not
 * worth its weight here. Every reader (Finder, Explorer, unzip) opens a stored
 * entry.
 *
 * Format: PKWARE APPNOTE 6.3 — a local header and the bytes for each entry,
 * then the central directory, then the end-of-central-directory record. Names
 * are UTF-8 (general-purpose flag bit 11). No ZIP64: the 4 GB limit is far
 * beyond anything the kit produces, and is checked.
 */

export interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array | ArrayBuffer | string;
}

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3, the one ZIP uses) of `bytes`. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function toBytes(data: ZipEntry['data']): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/** MS-DOS date and time, local time, 2-second resolution; 1980 is the epoch. */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
const UTF8_FLAG = 0x0800;
const VERSION = 20; // 2.0: the lowest version that knows folders and stored entries
const MAX_U32 = 0xffffffff;

/** Packs `entries` into one stored ZIP archive. Names may contain `/` for folders. */
export function zip(
  entries: readonly ZipEntry[],
  modified: Date = new Date(),
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const stamp = dosDateTime(modified);
  const files = entries.map((e) => {
    const name = encoder.encode(e.name);
    const data = toBytes(e.data);
    return { name, data, crc: crc32(data) };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const f of files) {
    localSize += LOCAL_HEADER + f.name.length + f.data.length;
    centralSize += CENTRAL_HEADER + f.name.length;
  }
  if (localSize + centralSize > MAX_U32 || files.length > 0xffff) {
    throw new Error('The kit is too large for one ZIP file.');
  }

  const out = new Uint8Array(localSize + centralSize + END_RECORD);
  const view = new DataView(out.buffer);
  let at = 0;
  const u16 = (v: number): void => {
    view.setUint16(at, v, true);
    at += 2;
  };
  const u32 = (v: number): void => {
    view.setUint32(at, v >>> 0, true);
    at += 4;
  };
  const bytes = (b: Uint8Array): void => {
    out.set(b, at);
    at += b.length;
  };

  const offsets: number[] = [];
  for (const f of files) {
    offsets.push(at);
    u32(0x04034b50);
    u16(VERSION);
    u16(UTF8_FLAG);
    u16(0); // stored
    u16(stamp.time);
    u16(stamp.date);
    u32(f.crc);
    u32(f.data.length);
    u32(f.data.length);
    u16(f.name.length);
    u16(0); // extra field
    bytes(f.name);
    bytes(f.data);
  }

  const centralStart = at;
  files.forEach((f, i) => {
    u32(0x02014b50);
    u16(VERSION); // made by: MS-DOS attributes, version 2.0
    u16(VERSION);
    u16(UTF8_FLAG);
    u16(0);
    u16(stamp.time);
    u16(stamp.date);
    u32(f.crc);
    u32(f.data.length);
    u32(f.data.length);
    u16(f.name.length);
    u16(0); // extra
    u16(0); // comment
    u16(0); // disk
    u16(0); // internal attributes
    u32(0); // external attributes
    u32(offsets[i] ?? 0);
    bytes(f.name);
  });

  const centralLength = at - centralStart;
  u32(0x06054b50);
  u16(0);
  u16(0);
  u16(files.length);
  u16(files.length);
  u32(centralLength);
  u32(centralStart);
  u16(0); // comment
  return out;
}

/**
 * A file name from a picture's name: "My Head.png" → "my-head". Falls back to
 * "shadow-picture" when nothing usable is left.
 */
export function baseName(name: string): string {
  const stem = name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/\(example\)/i, '');
  const slug = stem
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug === '' ? 'shadow-picture' : slug;
}
