/**
 * The 1:1 board template as one SVG sheet, and the plate maps.
 *
 * The template is for *marking* the board: every footprint in its true place,
 * the lamp hole, the gauge and its ruler. Blocks are glued to the board, not
 * to paper. It must print true to size, so it is SVG in `mm` with a matching
 * viewBox, and it carries a 100 mm scale bar to catch a "fit to page" printer.
 * `template.pdf` (`tiles.ts`) is the same drawing cut into printer pages.
 */

import { type Ring, type Scene, type Vec2 } from '../core/types';
import { type Group } from './drawing';
import { MAP_WIDTH_MM, type MapBlock, mapSheets } from './maps';
import { type Nesting } from './plate';
import { escapeXml, fmt, groupSvg, svgLine, svgText } from './svg';

export const DEFAULT_TEMPLATE_MARGIN_MM = 25;
/** E14 lamp holder; the hole the lamp pokes through. */
export const DEFAULT_HOLDER_DIAMETER_MM = 30;
export const SCALE_BAR_MM = 100;

/** What the blocks are fixed to: a board the lamp pokes through, or a wall or ceiling round a fitting. */
export type Mounting = 'board' | 'surface';

/** World mm → template mm: flip y about the board centre, shift by the margin. */
export function templateTransform(scene: Scene, marginMm: number): (p: Vec2) => Vec2 {
  const { width, height } = scene.board;
  return (p) => ({ x: p.x + width / 2 + marginMm, y: height / 2 - p.y + marginMm });
}

export function templateSvg(
  scene: Scene,
  drawing: readonly Group[],
  marginMm = DEFAULT_TEMPLATE_MARGIN_MM,
  mounting: Mounting = 'board',
): string {
  const W = scene.board.width + 2 * marginMm;
  const H = scene.board.height + 2 * marginMm;
  const toSvg = templateTransform(scene, marginMm);
  const board = mounting === 'board';
  const sx = marginMm;
  const sy = H - marginMm * 0.45;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W)}mm" height="${fmt(H)}mm" viewBox="0 0 ${fmt(W)} ${fmt(H)}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${escapeXml(`Shadow Picture ${board ? 'board' : 'wall or ceiling'} template (print at 100 %)`)}</title>`,
    svgText(
      { x: marginMm, y: marginMm * 0.45 },
      4,
      `${board ? 'Board template' : 'Template'}. Print at 100 % (actual size). Mark the ${board ? 'board' : 'surface'} through it; do not glue to paper.`,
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

/** The line of words under a plate map. */
const PLATE_WORDS_MM = 9;

/**
 * Map of one print plate: where each block sits on the bed, so blocks can be
 * numbered as they come off, and which of its corners is the far one. Bed +y
 * (back) is up, like the template. Drawn to fit a page, not to scale, with
 * numbers of one size whatever the bed (`maps.ts`).
 */
export function plateMapSvg(
  nesting: Nesting,
  plate: number,
  footprints: ReadonlyMap<number, Ring>,
  points: ReadonlyMap<number, PlateMarks>,
): string {
  const { width, depth } = nesting.bed;
  const blocks = nesting.placements.flatMap((p): MapBlock[] => {
    const ring = p.plate === plate ? footprints.get(p.id) : undefined;
    if (!ring) return [];
    const onBed = (q: Vec2): Vec2 => ({ x: q.x + p.offset.x, y: q.y + p.offset.y });
    const ref = points.get(p.id);
    const at = ref?.at ?? ring[0] ?? { x: 0, y: 0 };
    return [
      {
        id: p.id,
        ring: ring.map(onBed),
        at: onBed(at),
        farCorner: onBed(ref?.farCorner ?? at),
      },
    ];
  });
  const bed: Ring = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: depth },
    { x: 0, y: depth },
  ];
  const sheets = mapSheets({ blocks, rings: [bed] });
  const parts = sheets.length - 1;
  let y = 0;
  const body = sheets.map((s) => {
    const words =
      s.part === 0
        ? `Plate ${String(plate)}, front of the bed below. Its numbers are on the ${String(parts)} maps that follow.`
        : `Plate ${String(plate)}, ${parts > 0 ? `map ${String(s.part)}` : 'front of the bed below'}. Dot: groove. Ring: far corner.`;
    const out = `<g transform="translate(0 ${fmt(y)})">${s.body}${svgText({ x: 5, y: s.height + 4 }, 4, words)}</g>`;
    y += s.height + PLATE_WORDS_MM;
    return out;
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(MAP_WIDTH_MM)}mm" height="${fmt(y)}mm" viewBox="0 0 ${fmt(MAP_WIDTH_MM)} ${fmt(y)}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${escapeXml(`Plate ${String(plate)}: block numbers (front of the bed at the bottom)`)}</title>`,
    ...body,
    '</svg>',
  ].join('\n');
}
