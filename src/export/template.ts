/**
 * A 1:1 drilling template for the backboard.
 *
 * Without exact hole positions a scatter of dozens of tiles cannot be
 * assembled at all (CONCEPT.md §7), so this is the file that makes the whole
 * piece buildable. It has to print true to size, which is why it is SVG with
 * `mm` units and a matching `viewBox` rather than an arbitrary pixel canvas —
 * any viewer that respects physical units renders it 1:1, and the scale bar
 * lets the user catch a "fit to page" printer that did not.
 */

import { type Assembly, type Vec2 } from '../core/types';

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

export function drillingTemplateSvg(assembly: Assembly, options: TemplateOptions = {}): string {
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
  // template against the board's actual edges before drilling.
  const wallOrigin = toSvg({ x: -wall.width / 2, y: wall.height / 2 });
  parts.push(
    `<rect x="${fmt(wallOrigin.x)}" y="${fmt(wallOrigin.y)}" width="${fmt(wall.width)}" ` +
      `height="${fmt(wall.height)}" fill="none" stroke="black" stroke-width="0.5"/>`,
  );

  // One crosshair + circle per peg, sized to the peg it carries, labelled with
  // the tile that mounts there.
  for (const standoff of assembly.standoffs) {
    const p = toSvg(standoff.wallPoint);
    const r = standoff.diameter / 2;
    const reach = r + 3;
    parts.push(`<circle cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="${fmt(r)}" fill="none" stroke="red" stroke-width="0.3"/>`);
    parts.push(
      `<line x1="${fmt(p.x - reach)}" y1="${fmt(p.y)}" x2="${fmt(p.x + reach)}" y2="${fmt(p.y)}" ` +
        `stroke="red" stroke-width="0.2"/>`,
    );
    parts.push(
      `<line x1="${fmt(p.x)}" y1="${fmt(p.y - reach)}" x2="${fmt(p.x)}" y2="${fmt(p.y + reach)}" ` +
        `stroke="red" stroke-width="0.2"/>`,
    );
    parts.push(
      `<text x="${fmt(p.x + reach + 1)}" y="${fmt(p.y)}" font-size="3" fill="black">` +
        `${escapeXml(String(standoff.tileId))}</text>`,
    );
  }

  // The bulb mark: a dashed blue circle so it reads as "not a hole" at a
  // glance, labelled with the one dimension that matters for mounting it —
  // how far in front of the board its centre sits.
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
  parts.push(`<text x="${fmt(barX)}" y="${fmt(barY - 2)}" font-size="4" fill="black">${String(SCALE_BAR_MM)} mm</text>`);

  parts.push('</svg>');
  return parts.join('\n');
}
