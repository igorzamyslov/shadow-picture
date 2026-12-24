/**
 * The 1:1 board template as one SVG sheet, and the plate maps.
 *
 * The template is for *marking* the board: every footprint in its true place,
 * the lamp hole, the gauge and its ruler. Blocks are glued to the board, not
 * to paper. It must print true to size, so it is SVG in `mm` with a matching
 * viewBox, and it carries a 100 mm scale bar to catch a "fit to page" printer.
 * `template.pdf` (`tiles.ts`) is the same drawing cut into printer pages.
 */

import { centroid } from '../core/polygon';
import { type Ring, type Scene, type Vec2 } from '../core/types';
import { FAR_CORNER_RING_MM, GROOVE_DOT_MM, type Group } from './drawing';
import { type Nesting } from './plate';
import { escapeXml, fmt, groupSvg, pathOf, svgLine, svgText } from './svg';

export const DEFAULT_TEMPLATE_MARGIN_MM = 25;
/** E14 lamp holder; the hole the lamp pokes through. */
export const DEFAULT_HOLDER_DIAMETER_MM = 30;
export const SCALE_BAR_MM = 100;

/** World mm → template mm: flip y about the board centre, shift by the margin. */
export function templateTransform(scene: Scene, marginMm: number): (p: Vec2) => Vec2 {
  const { width, height } = scene.board;
  return (p) => ({ x: p.x + width / 2 + marginMm, y: height / 2 - p.y + marginMm });
}

export function templateSvg(
  scene: Scene,
  drawing: readonly Group[],
  marginMm = DEFAULT_TEMPLATE_MARGIN_MM,
): string {
  const W = scene.board.width + 2 * marginMm;
  const H = scene.board.height + 2 * marginMm;
  const toSvg = templateTransform(scene, marginMm);
  const sx = marginMm;
  const sy = H - marginMm * 0.45;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W)}mm" height="${fmt(H)}mm" viewBox="0 0 ${fmt(W)} ${fmt(H)}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${escapeXml('Shadow Picture board template (print at 100 %)')}</title>`,
    svgText(
      { x: marginMm, y: marginMm * 0.45 },
      4,
      'Board template. Print at 100 % (actual size). Mark the board through it; do not glue to paper.',
    ),
    ...drawing.map((g) => groupSvg(g, toSvg)),
    '<g id="scale-bar" stroke="#000" stroke-width="0.4">',
    svgLine({ x: sx, y: sy }, { x: sx + SCALE_BAR_MM, y: sy }),
    svgLine({ x: sx, y: sy - 2 }, { x: sx, y: sy + 2 }),
    svgLine({ x: sx + SCALE_BAR_MM, y: sy - 2 }, { x: sx + SCALE_BAR_MM, y: sy + 2 }),
    svgText(
      { x: sx + SCALE_BAR_MM + 3, y: sy + 1.2 },
      3.5,
      `Measure this line: it must be exactly ${String(SCALE_BAR_MM)} mm`,
      ' stroke="none"',
    ),
    '</g>',
    '</svg>',
  ].join('\n');
}

export interface PlateMarks {
  /** The placement table's two points, in board coordinates. */
  readonly at: Vec2;
  readonly farCorner: Vec2;
}

/**
 * Map of one print plate: where each block sits on the bed, so blocks can be
 * numbered as they come off, and which of its corners is the far one. Bed +y
 * (back) is up, like the template.
 */
export function plateMapSvg(
  nesting: Nesting,
  plate: number,
  footprints: ReadonlyMap<number, Ring>,
  points: ReadonlyMap<number, PlateMarks>,
): string {
  const { width, depth } = nesting.bed;
  const m = 10;
  const toSvg = (p: Vec2): Vec2 => ({ x: p.x + m, y: depth - p.y + m });
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width + 2 * m)}mm" height="${fmt(depth + 2 * m)}mm" viewBox="0 0 ${fmt(width + 2 * m)} ${fmt(depth + 2 * m)}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${escapeXml(`Plate ${String(plate)}: block numbers (front of the bed at the bottom)`)}</title>`,
    `<rect x="${fmt(m)}" y="${fmt(m)}" width="${fmt(width)}" height="${fmt(depth)}" fill="none" stroke="#000" stroke-width="0.4"/>`,
    svgText(
      { x: m, y: m + depth + 7 },
      4,
      `Plate ${String(plate)}, front of the bed. Dot: groove. Ring: far corner.`,
    ),
  ];
  for (const p of nesting.placements) {
    if (p.plate !== plate) continue;
    const ring = footprints.get(p.id);
    if (!ring) continue;
    const onBed = (q: Vec2): Vec2 => toSvg({ x: q.x + p.offset.x, y: q.y + p.offset.y });
    const c = onBed(centroid(ring));
    const ref = points.get(p.id);
    let dots = '';
    if (ref) {
      const at = onBed(ref.at);
      const far = onBed(ref.farCorner);
      dots =
        `<circle cx="${fmt(at.x)}" cy="${fmt(at.y)}" r="${fmt(GROOVE_DOT_MM)}"/>` +
        `<circle cx="${fmt(far.x)}" cy="${fmt(far.y)}" r="${fmt(FAR_CORNER_RING_MM)}" fill="none" stroke="#000" stroke-width="0.3"/>`;
    }
    out.push(
      `<g id="part-${String(p.id)}"><path d="${pathOf(ring, onBed)}" fill="none" stroke="#000" stroke-width="0.3"/>${svgText({ x: c.x, y: c.y + 1.2 }, 3.5, String(p.id), ' text-anchor="middle"')}${dots}</g>`,
    );
  }
  out.push('</svg>');
  return out.join('\n');
}
