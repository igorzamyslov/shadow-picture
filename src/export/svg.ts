/** SVG text helpers. */

import { type Ring, type Vec2 } from '../core/types';

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

export function pathOf(ring: Ring, toSvg: (p: Vec2) => Vec2): string {
  return (
    ring
      .map((p, i) => {
        const q = toSvg(p);
        return `${i === 0 ? 'M' : 'L'}${fmt(q.x)} ${fmt(q.y)}`;
      })
      .join(' ') + ' Z'
  );
}

export function svgLine(a: Vec2, b: Vec2, extra = ''): string {
  return `<line x1="${fmt(a.x)}" y1="${fmt(a.y)}" x2="${fmt(b.x)}" y2="${fmt(b.y)}"${extra}/>`;
}

export function svgText(p: Vec2, size: number, content: string, extra = ''): string {
  return `<text x="${fmt(p.x)}" y="${fmt(p.y)}" font-size="${fmt(size)}"${extra}>${escapeXml(content)}</text>`;
}
