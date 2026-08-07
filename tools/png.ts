/** Minimal PNG writer for the diagnostic renders. Node-only. */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
  body.set(data, 4);
  const out = new Uint8Array(8 + data.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

/** Write an RGB buffer (3 bytes per pixel) as a PNG. */
export function writePng(path: string, width: number, height: number, rgb: Uint8Array): void {
  const stride = 1 + width * 3;
  const raw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * stride + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0)),
  ];
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  writeFileSync(path, out);
}

/** A row of equally sized panels with gutters, drawn left to right. */
export class PanelStrip {
  private readonly rgb: Uint8Array;
  readonly width: number;

  constructor(
    private readonly panelWidth: number,
    private readonly panelHeight: number,
    private readonly panels: number,
    private readonly gutter = 8,
  ) {
    this.width = panelWidth * panels + gutter * (panels - 1);
    this.rgb = new Uint8Array(this.width * panelHeight * 3).fill(24);
  }

  set(panel: number, x: number, y: number, r: number, g: number, b: number): void {
    if (x < 0 || y < 0 || x >= this.panelWidth || y >= this.panelHeight) return;
    const px = panel * (this.panelWidth + this.gutter) + x;
    const o = (y * this.width + px) * 3;
    this.rgb[o] = r;
    this.rgb[o + 1] = g;
    this.rgb[o + 2] = b;
  }

  write(path: string): void {
    writePng(path, this.width, this.panelHeight, this.rgb);
  }
}
