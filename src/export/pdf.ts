/**
 * A minimal PDF writer: vector paths, circles and Helvetica text, one content
 * stream per page. No compression and no embedded font: Helvetica is one of
 * the 14 fonts every reader must have, and its WinAnsi encoding covers the few
 * signs the template uses.
 *
 * Pages are measured in mm from the bottom-left corner, +y up (as in PDF
 * itself, and as on the board).
 */

import { type Ring, type Vec2 } from '../core/types';

const PT_PER_MM = 72 / 25.4;
/** Control-point distance that makes four Béziers a circle. */
const CIRCLE_K = 0.5522847498;

/** Characters whose WinAnsi code is not their Unicode one. */
const WIN_ANSI: Readonly<Record<string, number>> = {
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '…': 0x85,
};

/** A PDF string literal, in ASCII only so the file has no encoding of its own. */
export function pdfString(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = WIN_ANSI[ch] ?? ch.codePointAt(0) ?? 63;
    if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
    else if (code >= 32 && code < 127) out += ch;
    else if (code >= 0x80 && code <= 0xff) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += '?';
  }
  return `(${out})`;
}

const num = (v: number): string => {
  const s = Number(v.toFixed(3)).toString();
  return s === '-0' ? '0' : s;
};

/** Helvetica advance widths, em: exact for digits, close enough for the rest. */
function textWidth(s: string, size: number): number {
  let em = 0;
  for (const ch of s) em += /[ .,:·-]/.test(ch) ? 0.28 : /[A-Z×]/.test(ch) ? 0.68 : 0.556;
  return em * size;
}

export interface Stroke {
  readonly width: number;
  /** 0 black … 1 white. */
  readonly grey?: number;
  readonly dash?: readonly [number, number];
}

export class PdfPage {
  private readonly ops: string[] = [];

  constructor(
    readonly widthMm: number,
    readonly heightMm: number,
  ) {}

  private stroke(s: Stroke): string {
    const dash = s.dash ? `[${num(s.dash[0])} ${num(s.dash[1])}] 0 d` : '[] 0 d';
    return `${num(s.grey ?? 0)} G ${num(s.width)} w ${dash}`;
  }

  line(a: Vec2, b: Vec2, s: Stroke): void {
    this.ops.push(`${this.stroke(s)} ${num(a.x)} ${num(a.y)} m ${num(b.x)} ${num(b.y)} l S`);
  }

  ring(ring: Ring, s: Stroke): void {
    if (ring.length < 2) return;
    const path = ring.map((p, i) => `${num(p.x)} ${num(p.y)} ${i === 0 ? 'm' : 'l'}`).join(' ');
    this.ops.push(`${this.stroke(s)} ${path} h S`);
  }

  circle(c: Vec2, r: number, s: Stroke, filled = false): void {
    const k = CIRCLE_K * r;
    const p = (x: number, y: number): string => `${num(c.x + x)} ${num(c.y + y)}`;
    this.ops.push(
      `${this.stroke(s)} ${num(s.grey ?? 0)} g ${p(r, 0)} m ` +
        `${p(r, k)} ${p(k, r)} ${p(0, r)} c ${p(-k, r)} ${p(-r, k)} ${p(-r, 0)} c ` +
        `${p(-r, -k)} ${p(-k, -r)} ${p(0, -r)} c ${p(k, -r)} ${p(r, -k)} ${p(r, 0)} c ` +
        (filled ? 'f' : 'S'),
    );
  }

  text(at: Vec2, size: number, s: string, anchor: 'start' | 'middle' = 'start', grey = 0): void {
    const x = anchor === 'middle' ? at.x - textWidth(s, size) / 2 : at.x;
    this.ops.push(
      `BT ${num(grey)} g /F1 ${num(size)} Tf ${num(x)} ${num(at.y)} Td ${pdfString(s)} Tj ET`,
    );
  }

  /** Runs `draw` with everything outside the box cut off. */
  clipped(min: Vec2, max: Vec2, draw: () => void): void {
    this.ops.push(
      `q ${num(min.x)} ${num(min.y)} ${num(max.x - min.x)} ${num(max.y - min.y)} re W n`,
    );
    draw();
    this.ops.push('Q');
  }

  content(): string {
    // Everything above is in mm; one matrix turns it into points.
    return `${String(Number(PT_PER_MM.toFixed(6)))} 0 0 ${String(Number(PT_PER_MM.toFixed(6)))} 0 0 cm\n${this.ops.join('\n')}`;
  }
}

/** Serialises the pages. The output is pure ASCII, so string offsets are byte offsets. */
export function writePdf(pages: readonly PdfPage[], title: string): ArrayBuffer {
  // Objects: 1 catalog, 2 page tree, 3 font, 4 info, then a page and its content per page.
  const pageObject = (i: number): number => 5 + 2 * i;
  const pt = (mm: number): string => num(mm * PT_PER_MM);
  const objects = [
    // PrintScaling none: readers that honour it do not shrink the page to fit.
    '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>',
    `<< /Type /Pages /Count ${String(pages.length)} /Kids [${pages.map((_, i) => `${String(pageObject(i))} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Title ${pdfString(title)} /Producer (shadow-picture) >>`,
  ];
  pages.forEach((page, i) => {
    const content = page.content();
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(page.widthMm)} ${pt(page.heightMm)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(pageObject(i) + 1)} 0 R >>`,
      `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
    );
  });

  const parts = ['%PDF-1.4\n'];
  let at = parts[0]?.length ?? 0;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(at);
    const object = `${String(i + 1)} 0 obj\n${body}\nendobj\n`;
    parts.push(object);
    at += object.length;
  });
  parts.push(
    `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`,
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${String(at)}\n%%EOF\n`,
  );
  return new TextEncoder().encode(parts.join('')).buffer;
}
