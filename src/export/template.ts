/**
 * A 1:1 placement template for the backboard.
 *
 * There is no drilling in this model — a piece stands directly on the board —
 * so what the builder needs instead is the exact outline each piece's base
 * makes on the board, in its true position. Print this, lay it on the board,
 * and glue each piece onto its own outline. It has to print true to size,
 * which is why it is SVG with `mm` units and a matching `viewBox` rather than
 * an arbitrary pixel canvas — any viewer that respects physical units renders
 * it 1:1 — and the scale bar lets the user catch a "fit to page" printer that
 * did not.
 */

import { centroid } from '../core/polygon';
import { type Assembly, type Ring, type Vec2 } from '../core/types';

export interface TemplateOptions {
  /** Blank border around the wall extents, in mm. */
  readonly marginMm?: number;
}

const DEFAULT_MARGIN_MM = 20;
const SCALE_BAR_MM = 100;

function fmt(n: number): string {
  return n.toFixed(3);
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function ringPath(ring: Ring, toSvg: (p: Vec2) => Vec2): string {
  if (ring.length === 0) return '';
  const points = ring.map((p) => toSvg(p));
  const [first, ...rest] = points;
  if (!first) return '';
  const d = [`M ${fmt(first.x)} ${fmt(first.y)}`, ...rest.map((p) => `L ${fmt(p.x)} ${fmt(p.y)}`), 'Z'];
  return d.join(' ');
}

export function placementTemplateSvg(assembly: Assembly, options: TemplateOptions = {}): string {
  const margin = options.marginMm ?? DEFAULT_MARGIN_MM;
  const { wall, bulb } = assembly.scene;
  const width = wall.width + 2 * margin;
  const height = wall.height + 2 * margin;

  // World +y is up, SVG +y is down: flip about the wall's vertical centre,
  // then shift so the wall's top-left lands at the margin.
  const toSvg = (p: Vec2): Vec2 => ({
    x: p.x + wall.width / 2 + margin,
    y: wall.height / 2 - p.y + margin,
  });

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}mm" height="${fmt(height)}mm" ` +
      `viewBox="0 0 ${fmt(width)} ${fmt(height)}">`,
  );
  parts.push(`<rect x="0" y="0" width="${fmt(width)}" height="${fmt(height)}" fill="white"/>`);

  // Registration rectangle: the wall's own extents, so the user can align the
  // template against the board's actual edges before gluing anything down.
  const wallOrigin = toSvg({ x: -wall.width / 2, y: wall.height / 2 });
  parts.push(
    `<rect x="${fmt(wallOrigin.x)}" y="${fmt(wallOrigin.y)}" width="${fmt(wall.width)}" ` +
      `height="${fmt(wall.height)}" fill="none" stroke="black" stroke-width="0.5"/>`,
  );

  // One outline per piece, unfilled — the builder needs to see the board
  // through it to line the real piece up — labelled with its id near the
  // centroid so pieces are glued down in the order the instructions expect.
  for (const piece of assembly.pieces) {
    const path = ringPath(piece.base, toSvg);
    if (path.length === 0) continue;
    parts.push(`<path d="${path}" fill="none" stroke="black" stroke-width="0.3"/>`);
    const c = toSvg(centroid(piece.base));
    parts.push(
      `<text x="${fmt(c.x)}" y="${fmt(c.y)}" font-size="3" fill="black" text-anchor="middle">` +
        `${escapeXml(String(piece.id))}</text>`,
    );
  }

  // The bulb axis: a dashed blue circle so it reads as "not a piece outline"
  // at a glance, labelled with the one dimension that matters for mounting it
  // — how far in front of the board its centre sits.
  const bulbPoint = toSvg({ x: bulb.center.x, y: bulb.center.y });
  parts.push(
    `<circle cx="${fmt(bulbPoint.x)}" cy="${fmt(bulbPoint.y)}" r="5" fill="none" stroke="blue" ` +
      `stroke-width="0.5" stroke-dasharray="2,1.5"/>`,
  );
  parts.push(
    `<text x="${fmt(bulbPoint.x + 7)}" y="${fmt(bulbPoint.y)}" font-size="3.5" fill="blue">` +
      `${escapeXml(`bulb axis, mount at ${fmt(bulb.center.z)} mm`)}</text>`,
  );

  // A 100 mm scale bar in the corner: the one thing that catches a printer
  // that silently rescaled the page.
  const barX = margin;
  const barY = height - margin / 2;
  parts.push(
    `<line x1="${fmt(barX)}" y1="${fmt(barY)}" x2="${fmt(barX + SCALE_BAR_MM)}" y2="${fmt(barY)}" ` +
      `stroke="black" stroke-width="1"/>`,
  );
  parts.push(
    `<text x="${fmt(barX)}" y="${fmt(barY - 2)}" font-size="4" fill="black">${escapeXml(`${String(SCALE_BAR_MM)} mm`)}</text>`,
  );

  parts.push('</svg>');
  return parts.join('\n');
}
