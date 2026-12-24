/** SVG text helpers, and the renderer for `drawing.ts`. World +y is up, SVG +y is down. */

import { type Ring, type Vec2 } from '../core/types';
import { type Group, type Pen, type Shape } from './drawing';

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

function grey(level = 0): string {
  const v = Math.round(level * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${v}${v}${v}`;
}

function penAttributes(pen: Pen): string {
  const dash = pen.dash ? ` stroke-dasharray="${fmt(pen.dash[0])} ${fmt(pen.dash[1])}"` : '';
  return ` stroke="${grey(pen.grey)}" stroke-width="${fmt(pen.width)}"${dash}`;
}

function shapeSvg(s: Shape, toSvg: (p: Vec2) => Vec2): string {
  switch (s.kind) {
    case 'ring':
      return `<path d="${pathOf(s.ring, toSvg)}"${penAttributes(s.pen)}/>`;
    case 'line':
      return svgLine(
        toSvg(s.a),
        toSvg(s.b),
        `${penAttributes(s.pen)}${s.cls === undefined ? '' : ` class="${s.cls}"`}`,
      );
    case 'circle': {
      const c = toSvg(s.c);
      const fill = s.filled === true ? ` fill="${grey(s.pen.grey)}"` : '';
      const cls = s.cls === undefined ? '' : ` class="${s.cls}"`;
      return `<circle cx="${fmt(c.x)}" cy="${fmt(c.y)}" r="${fmt(s.r)}"${penAttributes(s.pen)}${fill}${cls}/>`;
    }
    case 'text': {
      const cls = s.cls === undefined ? '' : ` class="${s.cls}"`;
      return svgText(
        toSvg(s.at),
        s.size,
        s.text,
        ` text-anchor="middle" fill="${grey(s.grey)}"${cls}`,
      );
    }
  }
}

export function groupSvg(group: Group, toSvg: (p: Vec2) => Vec2): string {
  return `<g id="${escapeXml(group.id)}" fill="none">${group.shapes.map((s) => shapeSvg(s, toSvg)).join('')}</g>`;
}
