/**
 * Maps of numbered blocks that stay readable on paper: the guide's map of the
 * whole picture and the plate maps.
 *
 * A ceiling of 10 m on a page 180 mm wide puts a block's number a third of a
 * millimetre high, so numbers are never scaled with the drawing: they are set in paper
 * millimetres. Where they would then run into each other, the map is cut into
 * quarters, each drawn larger, and those again, until every number stands
 * clear; the first map then only shows which part is where.
 */

import { bounds, centroid } from '../core/polygon';
import { type Ring, type Vec2 } from '../core/types';
import { type Nesting } from './plate';
import { fmt, pathOf, svgLine, svgText } from './svg';

/** Fits between the margins of A4 and of Letter. */
export const MAP_WIDTH_MM = 180;
/** Leaves room on the page for a heading and the caption. */
const MAP_HEIGHT_MM = 170;
/** Digits of Helvetica stand 0.71 of the size: 2.7 mm on paper, more than the 2.5 mm asked for. */
export const LABEL_SIZE_MM = 3.8;
const DIGIT_HEIGHT = 0.71;
const DIGIT_WIDTH = 0.56;
/** Clear paper between two numbers. */
const LABEL_GAP_MM = 0.6;
/** Paper round the drawing, and round each part, so that a block at its edge is whole or nearly. */
const PAD_MM = 5;
const DOT_MM = 0.5;
const RING_MM = 0.9;
/** Parts smaller than a 32nd of the map could not show their own number on it. */
const MAX_DEPTH = 5;

export interface MapBlock {
  readonly id: number;
  readonly ring: Ring;
  /** Where its groove is, and its far corner. */
  readonly at: Vec2;
  readonly farCorner: Vec2;
}

export interface MapInput {
  readonly blocks: readonly MapBlock[];
  /** Drawn under the blocks on every sheet: the lamp, the up line, the bed. World mm. */
  readonly rings?: readonly Ring[];
  readonly lines?: readonly (readonly [Vec2, Vec2])[];
  readonly circles?: readonly { readonly c: Vec2; readonly r: number }[];
}

export interface MapSheet {
  /** 0 is the whole, when it only shows where the others are. */
  readonly part: number;
  /** The blocks whose place is on this sheet and on no other. */
  readonly ids: readonly number[];
  /** Paper mm. */
  readonly width: number;
  readonly height: number;
  /** Contents, to be put in an `<svg>` whose units are paper mm. */
  readonly body: string;
}

interface Region {
  readonly min: Vec2;
  readonly max: Vec2;
}

interface Label {
  readonly block: MapBlock;
  readonly at: Vec2;
}

const inside = (p: Vec2, { min, max }: Region): boolean =>
  p.x >= min.x && p.x < max.x && p.y >= min.y && p.y < max.y;

/** Paper mm per world mm, and the mapping, for a region with its padding. */
function fit(region: Region): {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly to: (p: Vec2) => Vec2;
  readonly shown: Region;
} {
  const w = Math.max(1, region.max.x - region.min.x);
  const h = Math.max(1, region.max.y - region.min.y);
  const scale = Math.min((MAP_WIDTH_MM - 2 * PAD_MM) / w, (MAP_HEIGHT_MM - 2 * PAD_MM) / h);
  const height = h * scale + 2 * PAD_MM;
  const left = (MAP_WIDTH_MM - w * scale) / 2;
  return {
    scale,
    width: MAP_WIDTH_MM,
    height,
    to: (p) => ({
      x: left + (p.x - region.min.x) * scale,
      y: PAD_MM + (region.max.y - p.y) * scale,
    }),
    shown: {
      min: { x: region.min.x - left / scale, y: region.min.y - PAD_MM / scale },
      max: { x: region.max.x + left / scale, y: region.max.y + PAD_MM / scale },
    },
  };
}

const labelWidth = (text: string): number => text.length * DIGIT_WIDTH * LABEL_SIZE_MM;

/** Whether every number on the sheet stands clear of the others. */
function readable(region: Region, labels: readonly Label[]): boolean {
  const { to, shown } = fit(region);
  const boxes = labels
    .filter((l) => inside(l.at, shown))
    .map((l) => ({ at: to(l.at), half: labelWidth(String(l.block.id)) / 2 }))
    .sort((a, b) => a.at.y - b.at.y);
  const rowMm = DIGIT_HEIGHT * LABEL_SIZE_MM + LABEL_GAP_MM;
  return boxes.every((a, i) => {
    for (let k = i + 1; k < boxes.length; k++) {
      const b = boxes[k];
      if (!b || b.at.y - a.at.y >= rowMm) return true;
      if (Math.abs(b.at.x - a.at.x) < a.half + b.half + LABEL_GAP_MM) return false;
    }
    return true;
  });
}

function split(region: Region, labels: readonly Label[], depth = 0): Region[] {
  const own = labels.filter((l) => inside(l.at, region));
  if (own.length === 0) return [];
  if (depth === MAX_DEPTH || readable(region, labels)) return [region];
  const { min, max } = region;
  const mid = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 };
  // Left to right, top to bottom, as the pages of the template are.
  return [
    { min: { x: min.x, y: mid.y }, max: { x: mid.x, y: max.y } },
    { min: mid, max },
    { min, max: mid },
    { min: { x: mid.x, y: min.y }, max: { x: max.x, y: mid.y } },
  ].flatMap((r) => split(r, own.length === labels.length ? labels : near(r, labels), depth + 1));
}

/** The labels that could be on the sheet of `r`: its padding is never as wide as itself. */
function near(r: Region, labels: readonly Label[]): Label[] {
  const w = r.max.x - r.min.x;
  const h = r.max.y - r.min.y;
  const wide = {
    min: { x: r.min.x - w, y: r.min.y - h },
    max: { x: r.max.x + w, y: r.max.y + h },
  };
  return labels.filter((l) => inside(l.at, wide));
}

const text = (at: Vec2, words: string, extra = ''): string =>
  svgText(
    { x: at.x, y: at.y + (DIGIT_HEIGHT * LABEL_SIZE_MM) / 2 },
    LABEL_SIZE_MM,
    words,
    ` text-anchor="middle" fill="#000" stroke="#fff" stroke-width="0.8" paint-order="stroke"${extra}`,
  );

function drawSheet(
  region: Region,
  input: MapInput,
  labels: readonly Label[],
  parts: readonly Region[] | null,
): { readonly width: number; readonly height: number; readonly body: string } {
  const { to, shown, scale, width, height } = fit(region);
  const out: string[] = [];
  const thin = ' fill="none" stroke="#777" stroke-width="0.25"';
  for (const r of input.rings ?? []) out.push(`<path d="${pathOf(r, to)}"${thin}/>`);
  for (const [a, b] of input.lines ?? [])
    out.push(svgLine(to(a), to(b), `${thin} stroke-dasharray="2 1.2"`));
  for (const { c, r } of input.circles ?? []) {
    const p = to(c);
    // The middle of the lamp is found on any map, however small.
    out.push(
      `<circle cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="${fmt(Math.max(1, r * scale))}"${thin}/>`,
      svgLine({ x: p.x - 1.5, y: p.y }, { x: p.x + 1.5, y: p.y }, thin),
      svgLine({ x: p.x, y: p.y - 1.5 }, { x: p.x, y: p.y + 1.5 }, thin),
    );
  }
  const visible = labels.filter(({ block }) => {
    const b = bounds(block.ring);
    return (
      b.maxX > shown.min.x && b.minX < shown.max.x && b.maxY > shown.min.y && b.minY < shown.max.y
    );
  });
  for (const { block } of visible) {
    out.push(`<path d="${pathOf(block.ring, to)}" fill="none" stroke="#000" stroke-width="0.25"/>`);
    if (parts) continue;
    const a = to(block.at);
    const f = to(block.farCorner);
    out.push(
      `<circle cx="${fmt(a.x)}" cy="${fmt(a.y)}" r="${fmt(DOT_MM)}" fill="#000"/>`,
      `<circle cx="${fmt(f.x)}" cy="${fmt(f.y)}" r="${fmt(RING_MM)}" fill="none" stroke="#000" stroke-width="0.25"/>`,
    );
  }
  if (parts) {
    parts.forEach((r, i) => {
      const a = to({ x: r.min.x, y: r.max.y });
      const b = to({ x: r.max.x, y: r.min.y });
      out.push(
        `<rect x="${fmt(a.x)}" y="${fmt(a.y)}" width="${fmt(b.x - a.x)}" height="${fmt(b.y - a.y)}" fill="none" stroke="#777" stroke-width="0.35"/>`,
        text({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, String(i + 1), ' font-weight="bold"'),
      );
    });
  } else {
    for (const { block, at } of visible)
      if (inside(at, shown)) out.push(text(to(at), String(block.id), ' class="number"'));
  }
  // A block cut by the edge of the sheet ends there, not over the text beside it.
  const clip = `<svg x="0" y="0" width="${fmt(width)}" height="${fmt(height)}" viewBox="0 0 ${fmt(width)} ${fmt(height)}">`;
  return { width, height, body: `${clip}${out.join('')}</svg>` };
}

/** One sheet when every number can be read on it; else the whole, and one for each part of it. */
export function mapSheets(input: MapInput): MapSheet[] {
  const labels = input.blocks.map((block): Label => ({ block, at: centroid(block.ring) }));
  const points = [
    ...input.blocks.flatMap((b) => b.ring),
    ...(input.rings ?? []).flat(),
    ...(input.circles ?? []).flatMap(({ c, r }) => [
      { x: c.x - r, y: c.y - r },
      { x: c.x + r, y: c.y + r },
    ]),
  ];
  if (points.length === 0) return [];
  const b = bounds(points);
  // Half-open regions: the last label must not lie on the far edge.
  const all: Region = {
    min: { x: b.minX - 0.01, y: b.minY - 0.01 },
    max: { x: b.maxX + 0.01, y: b.maxY + 0.01 },
  };
  const parts = split(all, labels);
  const ids = (r: Region): number[] => labels.filter((l) => inside(l.at, r)).map((l) => l.block.id);
  const [only] = parts;
  if (parts.length <= 1)
    return [{ part: 1, ids: ids(only ?? all), ...drawSheet(only ?? all, input, labels, null) }];
  return [
    { part: 0, ids: [], ...drawSheet(all, input, labels, parts) },
    ...parts.map((r, i) => ({
      part: i + 1,
      ids: ids(r),
      ...drawSheet(r, input, labels, null),
    })),
  ];
}

export const sheetSvg = ({ width, height, body }: MapSheet, label: string): string =>
  `<svg viewBox="0 0 ${fmt(width)} ${fmt(height)}" role="img" aria-label="${label}" font-family="Helvetica, Arial, sans-serif">${body}</svg>`;

/**
 * Where each block lies on one print plate, so that blocks can be numbered as they come off. The
 * back of the bed is up, as in a slicer.
 */
export function plateMap(
  nesting: Nesting,
  plate: number,
  blocks: ReadonlyMap<number, MapBlock>,
): MapSheet[] {
  const { width, depth } = nesting.bed;
  const onPlate = nesting.placements.flatMap((p): MapBlock[] => {
    const block = p.plate === plate ? blocks.get(p.id) : undefined;
    if (!block) return [];
    const onBed = (q: Vec2): Vec2 => ({ x: q.x + p.offset.x, y: q.y + p.offset.y });
    return [
      {
        id: p.id,
        ring: block.ring.map(onBed),
        at: onBed(block.at),
        farCorner: onBed(block.farCorner),
      },
    ];
  });
  const bed: Ring = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: depth },
    { x: 0, y: depth },
  ];
  return mapSheets({ blocks: onPlate, rings: [bed] });
}
