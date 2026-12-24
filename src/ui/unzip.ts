/**
 * Reads one file out of a ZIP archive, enough to open a kit again. The kit's own zip is stored
 * (`io/zip.ts`); one that was unpacked and packed again by the computer is deflated, which the
 * browser can undo itself.
 */

import { crc32 } from '../io/zip';

const END_RECORD = 0x06054b50;
const END_SIZE = 22;
const CENTRAL_ENTRY = 0x02014b50;
const CENTRAL_SIZE = 46;
const LOCAL_ENTRY = 0x04034b50;
const LOCAL_SIZE = 30;
const STORED = 0;
const DEFLATED = 8;
/** A comment at the end of an archive is at most this long. */
const MAX_COMMENT = 0xffff;

export function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/**
 * The most one entry may unpack to. A project file holds two pictures of at most 2048 px as data
 * URLs, a few megabytes; the cap keeps a crafted archive from filling the tab's memory.
 */
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

/** Inflates while counting, so an entry that lies about its size is stopped at the cap. */
async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ENTRY_BYTES) {
      await reader.cancel();
      throw new Error('The zip holds a file too big to open here.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * The first entry whose path `wanted` accepts, null when there is none. Throws on an archive that
 * is damaged: a wrong offset, or bytes that do not match their checksum.
 */
export async function readZipEntry(
  bytes: Uint8Array<ArrayBuffer>,
  wanted: (path: string) => boolean,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - END_SIZE;
  const stop = Math.max(0, end - MAX_COMMENT);
  while (end >= stop && view.getUint32(end, true) !== END_RECORD) end--;
  if (end < stop) throw new Error('The zip has no table of contents.');
  const entries = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let n = 0; n < entries; n++) {
    if (view.getUint32(at, true) !== CENTRAL_ENTRY) throw new Error('The zip is damaged.');
    const nameLength = view.getUint16(at + 28, true);
    const path = new TextDecoder().decode(
      bytes.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength),
    );
    if (wanted(path)) {
      const method = view.getUint16(at + 10, true);
      const crc = view.getUint32(at + 16, true);
      const size = view.getUint32(at + 20, true);
      const unpacked = view.getUint32(at + 24, true);
      if (size > MAX_ENTRY_BYTES || unpacked > MAX_ENTRY_BYTES)
        throw new Error('The zip holds a file too big to open here.');
      const local = view.getUint32(at + 42, true);
      if (view.getUint32(local, true) !== LOCAL_ENTRY) throw new Error('The zip is damaged.');
      const from =
        local + LOCAL_SIZE + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const packed = bytes.slice(from, from + size);
      if (method !== STORED && method !== DEFLATED) throw new Error('The zip cannot be read here.');
      const data = method === DEFLATED ? await inflate(packed) : packed;
      if (crc32(data) !== crc) throw new Error('The zip is damaged.');
      return data;
    }
    at += CENTRAL_SIZE + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}
