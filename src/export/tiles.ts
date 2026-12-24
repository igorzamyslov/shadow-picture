/**
 * `template.pdf`: the 1:1 template cut into pages any home printer takes.
 *
 * Neighbouring pages share a 10 mm strip. Pages are laid left to right, top to
 * bottom, each on top of the last: only its left and top edges are cut, and
 * they land on the dashed lines of the pages below, where short lines crossing
 * the seam must run on unbroken. The label strip under each page is then
 * covered by the page below it.
 */

import { bounds } from '../core/polygon';
import { type Assembly, type Vec2 } from '../core/types';
import { type Group, MIN_NUMBER_MM, type Shape } from './drawing';
import { PdfPage, type Stroke, writePdf } from './pdf';
import { type Mounting, SCALE_BAR_MM } from './template';

export type Paper = 'a4' | 'letter';

export const PAPER_MM: Readonly<
  Record<Paper, { readonly width: number; readonly height: number }>
> = {
  a4: { width: 210, height: 297 },
  letter: { width: 215.9, height: 279.4 },
};

export const PAPER_NAMES: Readonly<Record<Paper, string>> = { a4: 'A4', letter: 'Letter' };

/** Unprintable on most home printers, so nothing that matters goes there. */
export const PAGE_MARGIN_MM = 10;
export const TILE_OVERLAP_MM = 10;
/** Label and scale bar under each page's drawing. */
const LABEL_STRIP_MM = 10;
/** More pages than this: the guide sends the builder to the string method. */
export const MANY_PAGES = 30;
/** The whole board is tiled only while that is this few pages; else just the part with blocks. */
const WHOLE_BOARD_PAGES = 12;
const REGION_MARGIN_MM = 5;
/** Spacing of the short lines across each seam, and how far they reach either side. */
const SEAM_MARK_STEP_MM = 60;
const SEAM_MARK_REACH_MM = 8;
/** Seam marks are grey, so they are not taken for blocks. */
const SEAM: Stroke = { width: 0.2, grey: 0.5 };

export interface Tile {
  /** 1-based, from the top left. */
  readonly row: number;
  readonly col: number;
  /** The part of the board the page shows. */
  readonly min: Vec2;
  readonly max: Vec2;
}

export interface TileLayout {
  readonly paper: Paper;
  readonly mounting: Mounting;
  readonly rows: number;
  readonly cols: number;
  /** False when only the area round the blocks is covered, not the board's edges. */
  readonly wholeBoard: boolean;
  readonly tiles: readonly Tile[];
  /** With the overview page. */
  readonly pageCount: number;
}

interface Box {
  readonly min: Vec2;
  readonly max: Vec2;
}

function shapeBox(s: Shape): Box {
  switch (s.kind) {
    case 'ring': {
      const b = bounds(s.ring);
      return { min: { x: b.minX, y: b.minY }, max: { x: b.maxX, y: b.maxY } };
    }
    case 'line':
      return {
        min: { x: Math.min(s.a.x, s.b.x), y: Math.min(s.a.y, s.b.y) },
        max: { x: Math.max(s.a.x, s.b.x), y: Math.max(s.a.y, s.b.y) },
      };
    case 'circle':
      return { min: { x: s.c.x - s.r, y: s.c.y - s.r }, max: { x: s.c.x + s.r, y: s.c.y + s.r } };
    case 'text': {
      const half = (s.text.length * s.size) / 2;
      return {
        min: { x: s.at.x - half, y: s.at.y - s.size },
        max: { x: s.at.x + half, y: s.at.y + s.size },
      };
    }
  }
}

function groupBox(g: Group): Box {
  const boxes = g.shapes.map(shapeBox);
  return {
    min: { x: Math.min(...boxes.map((b) => b.min.x)), y: Math.min(...boxes.map((b) => b.min.y)) },
    max: { x: Math.max(...boxes.map((b) => b.max.x)), y: Math.max(...boxes.map((b) => b.max.y)) },
  };
}

function tileBox(paper: Paper): { width: number; height: number } {
  const p = PAPER_MM[paper];
  return {
    width: p.width - 2 * PAGE_MARGIN_MM,
    height: p.height - 2 * PAGE_MARGIN_MM - LABEL_STRIP_MM,
  };
}

function gridOver(region: Box, paper: Paper): { rows: number; cols: number; tiles: Tile[] } {
  const t = tileBox(paper);
  const stepX = t.width - TILE_OVERLAP_MM;
  const stepY = t.height - TILE_OVERLAP_MM;
  const w = region.max.x - region.min.x;
  const h = region.max.y - region.min.y;
  const cols = Math.max(1, Math.ceil((w - TILE_OVERLAP_MM) / stepX));
  const rows = Math.max(1, Math.ceil((h - TILE_OVERLAP_MM) / stepY));
  // Spare paper is shared between both sides.
  const x0 = (region.min.x + region.max.x - (cols * stepX + TILE_OVERLAP_MM)) / 2;
  const y0 = (region.min.y + region.max.y + (rows * stepY + TILE_OVERLAP_MM)) / 2;
  const tiles: Tile[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const min = { x: x0 + c * stepX, y: y0 - r * stepY - t.height };
      tiles.push({
        row: r + 1,
        col: c + 1,
        min,
        max: { x: min.x + t.width, y: min.y + t.height },
      });
    }
  }
  return { rows, cols, tiles };
}

/** Which pages the template needs. */
export function layoutTiles(
  assembly: Assembly,
  drawing: readonly Group[],
  paper: Paper,
  mounting: Mounting = 'board',
): TileLayout {
  const { width, height } = assembly.scene.board;
  const m = REGION_MARGIN_MM;
  const whole = gridOver(
    {
      min: { x: -width / 2 - m, y: -height / 2 - m },
      max: { x: width / 2 + m, y: height / 2 + m },
    },
    paper,
  );
  let grid = whole;
  let wholeBoard = true;
  if (mounting === 'surface' || whole.tiles.length > WHOLE_BOARD_PAGES) {
    const b = groupBox({
      id: 'blocks',
      shapes: drawing.filter((g) => g.id !== 'board').flatMap((g) => g.shapes),
    });
    grid = gridOver(
      { min: { x: b.min.x - m, y: b.min.y - m }, max: { x: b.max.x + m, y: b.max.y + m } },
      paper,
    );
    wholeBoard = false;
  }
  return { paper, mounting, ...grid, wholeBoard, pageCount: grid.tiles.length + 1 };
}

/** "2-3": row 2, column 3. */
export function tileName(t: Tile): string {
  return `${String(t.row)}-${String(t.col)}`;
}

function drawShape(page: PdfPage, s: Shape, to: (p: Vec2) => Vec2, scale = 1): void {
  switch (s.kind) {
    case 'ring':
      page.ring(s.ring.map(to), s.pen);
      break;
    case 'line':
      page.line(to(s.a), to(s.b), s.pen);
      break;
    case 'circle':
      page.circle(to(s.c), s.r * scale, s.pen, s.filled);
      break;
    case 'text':
      page.text(to(s.at), s.size * scale, s.text, 'middle', s.grey);
      break;
  }
}

function scaleBar(page: PdfPage, x: number, y: number): void {
  const pen: Stroke = { width: 0.3 };
  page.line({ x, y }, { x: x + SCALE_BAR_MM, y }, pen);
  for (const end of [x, x + SCALE_BAR_MM])
    page.line({ x: end, y: y - 1.5 }, { x: end, y: y + 1.5 }, pen);
}

function overviewPage(assembly: Assembly, drawing: readonly Group[], layout: TileLayout): PdfPage {
  const paper = PAPER_MM[layout.paper];
  const page = new PdfPage(paper.width, paper.height);
  const left = 15;
  let y = paper.height - 22;
  const board = layout.mounting === 'board';
  page.text({ x: left, y }, 7, board ? 'Board template' : 'Wall or ceiling template');
  y -= 9;
  const lines = [
    `${String(layout.tiles.length)} pages in ${String(layout.rows)} rows and ${String(layout.cols)} columns. 2-3 means row 2, column 3.`,
    'Print at 100 % (actual size), never "fit to page". The line below must measure exactly 100 mm.',
    'Cut each page along its left and top edge lines. Leave the other two edges.',
    'Lay the pages left to right, top to bottom, each on top of the last, with its cut edges on the',
    'dashed lines. The short grey lines that cross each seam must run on unbroken. Tape as you go.',
    layout.wholeBoard
      ? "The pages show the board's edges: line them up with your board."
      : `The pages cover only the area with blocks. Line up the ${board ? 'lamp hole' : 'cross on the middle of the lamp'} and the UP line.`,
  ];
  for (const l of lines) {
    page.text({ x: left, y }, 3.8, l);
    y -= 5.6;
  }
  y -= 2;
  scaleBar(page, left, y);
  page.text({ x: left + SCALE_BAR_MM + 3, y: y - 1.2 }, 3.6, '100 mm');
  y -= 10;

  const { width, height } = assembly.scene.board;
  // A wall has no edges to show the pages against, and they would be tiny in the middle of it.
  const edges = board ? [-0.5, 0.5] : [];
  const xs = layout.tiles.flatMap((t) => [t.min.x, t.max.x]).concat(edges.map((e) => e * width));
  const ys = layout.tiles.flatMap((t) => [t.min.y, t.max.y]).concat(edges.map((e) => e * height));
  const min = { x: Math.min(...xs), y: Math.min(...ys) };
  const max = { x: Math.max(...xs), y: Math.max(...ys) };
  // Room at the left and the top for the numbers of rows and columns, where the pages are too small
  // on paper to hold their own names.
  const head = 8;
  const scale = Math.min(
    (paper.width - 2 * left - head) / (max.x - min.x),
    (y - 15 - head) / (max.y - min.y),
  );
  const to = (p: Vec2): Vec2 => ({
    x: left + head + (p.x - min.x) * scale,
    y: y - head - (max.y - p.y) * scale,
  });
  for (const g of drawing) {
    if (g.id.startsWith('gnomon')) continue;
    for (const s of g.shapes) {
      // Numbers and marks are unreadable this small: outlines and the lamp only.
      if (s.kind === 'ring' || (g.id === 'lamp-hole' && s.kind === 'circle'))
        drawShape(page, { ...s, pen: { width: 0.15 } }, to, scale);
    }
  }
  for (const t of layout.tiles) {
    const a = to(t.min);
    const b = to(t.max);
    page.ring([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], { width: 0.25, grey: 0.45 });
  }
  const { min: corner, max: opposite } = layout.tiles[0] ?? { min, max };
  const wide = (opposite.x - corner.x) * scale;
  const high = (opposite.y - corner.y) * scale;
  const size = Math.max(MIN_NUMBER_MM, Math.min(5, wide * 0.22));
  const longest = tileName({ row: layout.rows, col: layout.cols, min, max }).length;
  if (longest * size * 0.56 + 1 <= wide && size * 1.5 <= high) {
    for (const t of layout.tiles) {
      const at = to({ x: (t.min.x + t.max.x) / 2, y: t.max.y });
      page.text({ x: at.x, y: at.y - size * 1.2 }, size, tileName(t), 'middle', 0.3);
    }
  } else {
    // Every row and column that leaves room for its number; the ones between are counted.
    const every = (spanMm: number, neededMm: number): number =>
      [1, 2, 5, 10].find((n) => n * spanMm >= neededMm) ?? 20;
    const across = every(wide - TILE_OVERLAP_MM * scale, 2 * size * 0.56 + 1.5);
    const down = every(high - TILE_OVERLAP_MM * scale, size + 1);
    for (const t of layout.tiles) {
      const at = to({ x: (t.min.x + t.max.x) / 2, y: (t.min.y + t.max.y) / 2 });
      const top = to(max).y;
      const numbered = (n: number, step: number): boolean => n === 1 || n % step === 0;
      if (t.row === 1 && numbered(t.col, across))
        page.text({ x: at.x, y: top + 2 }, MIN_NUMBER_MM, String(t.col), 'middle');
      if (t.col === 1 && numbered(t.row, down))
        page.text({ x: left + 2, y: at.y - 1.2 }, MIN_NUMBER_MM, String(t.row), 'middle');
    }
  }
  return page;
}

function tilePage(
  groups: readonly { readonly group: Group; readonly box: Box }[],
  layout: TileLayout,
  tile: Tile,
  index: number,
): PdfPage {
  const paper = PAPER_MM[layout.paper];
  const page = new PdfPage(paper.width, paper.height);
  const lo = { x: PAGE_MARGIN_MM, y: PAGE_MARGIN_MM + LABEL_STRIP_MM };
  const hi = { x: lo.x + tile.max.x - tile.min.x, y: lo.y + tile.max.y - tile.min.y };
  const to = (p: Vec2): Vec2 => ({ x: p.x - tile.min.x + lo.x, y: p.y - tile.min.y + lo.y });

  page.clipped(lo, hi, () => {
    for (const { group, box } of groups) {
      if (box.max.x < tile.min.x || box.min.x > tile.max.x) continue;
      if (box.max.y < tile.min.y || box.min.y > tile.max.y) continue;
      for (const s of group.shapes) drawShape(page, s, to);
    }
    const o = TILE_OVERLAP_MM;
    const reach = SEAM_MARK_REACH_MM;
    // Where the next pages' cut edges go, on the page that lies under them.
    const dashed: Stroke = { ...SEAM, dash: [3, 2] };
    if (tile.col < layout.cols)
      page.line({ x: hi.x - o, y: lo.y }, { x: hi.x - o, y: hi.y }, dashed);
    if (tile.row < layout.rows)
      page.line({ x: lo.x, y: lo.y + o }, { x: hi.x, y: lo.y + o }, dashed);
    // Short lines across each seam, at the same place on both pages: they are
    // counted from the tile's top left, which its neighbour shares.
    const seamsX = [...(tile.col > 1 ? [lo.x] : []), ...(tile.col < layout.cols ? [hi.x - o] : [])];
    const seamsY = [...(tile.row > 1 ? [hi.y] : []), ...(tile.row < layout.rows ? [lo.y + o] : [])];
    for (let v = 30; v < hi.y - lo.y; v += SEAM_MARK_STEP_MM)
      for (const x of seamsX)
        page.line({ x: x - reach, y: hi.y - v }, { x: x + reach, y: hi.y - v }, SEAM);
    for (let u = 30; u < hi.x - lo.x; u += SEAM_MARK_STEP_MM)
      for (const y of seamsY)
        page.line({ x: lo.x + u, y: y - reach }, { x: lo.x + u, y: y + reach }, SEAM);
  });

  // Cut lines: the left and top edges, run on into the margin as crop marks.
  const cut: Stroke = { width: 0.15 };
  page.line({ x: lo.x, y: lo.y }, { x: lo.x, y: hi.y + 4 }, cut);
  page.line({ x: lo.x - 4, y: hi.y }, { x: hi.x + 4, y: hi.y }, cut);
  page.line({ x: hi.x, y: hi.y + 1 }, { x: hi.x, y: hi.y + 4 }, cut);
  page.line({ x: lo.x - 4, y: lo.y }, { x: lo.x - 1, y: lo.y }, cut);

  const base = PAGE_MARGIN_MM + 2;
  page.text(
    { x: lo.x, y: base },
    3.6,
    `${tileName(tile)}  (row ${String(tile.row)}, column ${String(tile.col)})`,
  );
  page.text(
    { x: lo.x + 46, y: base },
    3.6,
    `page ${String(index + 2)} of ${String(layout.pageCount)}`,
  );
  scaleBar(page, hi.x - SCALE_BAR_MM - 1, base + 1);
  page.text({ x: hi.x - SCALE_BAR_MM / 2, y: base + 2.2 }, 3.6, '100 mm', 'middle');
  return page;
}

export function templatePdf(
  assembly: Assembly,
  drawing: readonly Group[],
  layout: TileLayout,
): ArrayBuffer {
  const groups = drawing.map((group) => ({ group, box: groupBox(group) }));
  return writePdf(
    [
      overviewPage(assembly, drawing, layout),
      ...layout.tiles.map((t, i) => tilePage(groups, layout, t, i)),
    ],
    `Shadow Picture ${layout.mounting === 'board' ? 'board' : 'wall or ceiling'} template`,
  );
}
