/**
 * The 1:1 board template and the plate maps.
 *
 * The template is for *marking* the board: every footprint in its true place,
 * the lamp hole, the gnomon and its ruler. Pieces are glued to the board, not
 * to paper. It must print true to size, so it is SVG in `mm` with a matching
 * viewBox, and it carries a 100 mm scale bar to catch a "fit to page" printer.
 *
 * World +y is up; SVG +y is down. Everything goes through `toSvg`.
 */

import { area, bounds, centroid, pointInRing, ringDistance } from '../core/polygon';
import { type Assembly, type Ring, type Scene, type Vec2 } from '../core/types';
import { type GnomonSpec, gnomonFootprints, shadowTipRadius } from './gnomon';
import { type PartOptions, orientationMark, printedFootprint } from './parts';
import { type Nesting } from './plate';

export const DEFAULT_TEMPLATE_MARGIN_MM = 25;
/** E14 lamp holder; the hole the lamp pokes through. */
export const DEFAULT_HOLDER_DIAMETER_MM = 30;
export const SCALE_BAR_MM = 100;
const TICK_MM = 3;
/** The gnomon label sits this far past the end of its ruler, clear of the cluster. */
const GNOMON_LABEL_GAP_MM = 6;

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

function pathOf(ring: Ring, toSvg: (p: Vec2) => Vec2): string {
  return (
    ring
      .map((p, i) => {
        const q = toSvg(p);
        return `${i === 0 ? 'M' : 'L'}${fmt(q.x)} ${fmt(q.y)}`;
      })
      .join(' ') + ' Z'
  );
}

function line(a: Vec2, b: Vec2, extra = ''): string {
  return `<line x1="${fmt(a.x)}" y1="${fmt(a.y)}" x2="${fmt(b.x)}" y2="${fmt(b.y)}"${extra}/>`;
}

function text(p: Vec2, size: number, content: string, extra = ''): string {
  return `<text x="${fmt(p.x)}" y="${fmt(p.y)}" font-size="${fmt(size)}"${extra}>${escapeXml(content)}</text>`;
}

/** World mm → template mm: flip y about the board centre, shift by the margin. */
export function templateTransform(scene: Scene, marginMm: number): (p: Vec2) => Vec2 {
  const { width, height } = scene.board;
  return (p) => ({ x: p.x + width / 2 + marginMm, y: height / 2 - p.y + marginMm });
}

/** Distance from the lamp along `angle` to the board edge. */
function rayToBoardEdge(scene: Scene, angle: number): number {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const { width, height } = scene.board;
  const tx = c > 1e-9 ? (width / 2 - scene.lamp.x) / c : c < -1e-9 ? (-width / 2 - scene.lamp.x) / c : Infinity;
  const ty = s > 1e-9 ? (height / 2 - scene.lamp.y) / s : s < -1e-9 ? (-height / 2 - scene.lamp.y) / s : Infinity;
  return Math.min(tx, ty);
}

/** Length of the printed ruler: past the expected shadow tip with room to spare. */
function rulerLength(scene: Scene, spec: GnomonSpec): number {
  const tip = shadowTipRadius(spec, scene.lamp.heightMm);
  return Math.max(spec.radiusMm + 30, Math.min(2.5 * spec.radiusMm + tip, tip * 1.5));
}

/**
 * Direction for the gnomon and its ruler: on the board, clear of as many
 * footprints as possible so the marks stay legible.
 */
export function chooseGnomonAngle(assembly: Assembly, spec: GnomonSpec): number {
  const scene = assembly.scene;
  const length = rulerLength(scene, spec);
  let best = 0;
  let bestScore = Infinity;
  for (let k = 0; k < 24; k++) {
    const angle = (k * Math.PI) / 12;
    const room = rayToBoardEdge(scene, angle);
    const { foot } = gnomonFootprints(scene, spec, angle);
    let score = room >= length ? 0 : room >= spec.radiusMm + 10 ? 1000 : 1e6;
    for (const piece of assembly.pieces) {
      if (ringDistance(foot, piece.footprint) < 2) score += 10;
      for (let r = spec.radiusMm; r <= Math.min(room, length); r += 2) {
        const p = { x: scene.lamp.x + r * Math.cos(angle), y: scene.lamp.y + r * Math.sin(angle) };
        if (pointInRing(piece.footprint, p)) {
          score += 1;
          break;
        }
      }
    }
    if (score < bestScore) {
      bestScore = score;
      best = angle;
    }
  }
  return best;
}

export interface TemplateOptions {
  readonly marginMm?: number;
  readonly holderDiameterMm?: number;
  readonly part?: PartOptions;
}

export function templateSvg(
  assembly: Assembly,
  gnomon: { readonly spec: GnomonSpec; readonly angle: number },
  options: TemplateOptions = {},
): string {
  const scene = assembly.scene;
  const margin = options.marginMm ?? DEFAULT_TEMPLATE_MARGIN_MM;
  const holder = options.holderDiameterMm ?? DEFAULT_HOLDER_DIAMETER_MM;
  const W = scene.board.width + 2 * margin;
  const H = scene.board.height + 2 * margin;
  const toSvg = templateTransform(scene, margin);
  const lamp = { x: scene.lamp.x, y: scene.lamp.y };
  const L = toSvg(lamp);
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W)}mm" height="${fmt(H)}mm" viewBox="0 0 ${fmt(W)} ${fmt(H)}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${escapeXml('shadow-picture board template (1:1, print at 100 %)')}</title>`,
    text({ x: margin, y: margin * 0.45 }, 4, 'Board template — print at 100 % / actual size. Mark the board through it; do not glue to paper.'),
  );

  // Board outline.
  const b0 = toSvg({ x: -scene.board.width / 2, y: scene.board.height / 2 });
  out.push(
    `<rect id="board" x="${fmt(b0.x)}" y="${fmt(b0.y)}" width="${fmt(scene.board.width)}" height="${fmt(scene.board.height)}" fill="none" stroke="#000" stroke-width="0.4"/>`,
  );

  // Footprints, ids and orientation ticks.
  out.push('<g id="pieces" fill="none" stroke="#000" stroke-width="0.2">');
  for (const piece of assembly.pieces) {
    const ring = printedFootprint(scene, piece, options.part);
    const c = toSvg(centroid(piece.footprint));
    const bb = bounds(piece.footprint);
    const size = Math.max(1.8, Math.min(4, Math.sqrt(area(piece.footprint)) / 4, (bb.maxX - bb.minX) / 3));
    const parts = [`<path d="${pathOf(ring, toSvg)}"/>`];
    const mark = options.part?.notch === false ? null : orientationMark(scene, piece, options.part);
    if (mark) {
      const tip = { x: mark.point.x + mark.outward.x * TICK_MM, y: mark.point.y + mark.outward.y * TICK_MM };
      parts.push(line(toSvg(mark.point), toSvg(tip), ' class="orientation" stroke-width="0.35"'));
    }
    parts.push(
      text({ x: c.x, y: c.y + size * 0.35 }, size, String(piece.id), ' text-anchor="middle" fill="#000" stroke="none"'),
    );
    if (!mark && options.part?.notch !== false) {
      // No lamp-side groove could be cut: say so on the sheet, where the builder looks.
      parts.push(
        text({ x: c.x, y: c.y + size * 1.2 }, Math.max(1.5, size * 0.45), 'no groove: match outline', ' class="no-groove" text-anchor="middle" fill="#000" stroke="none"'),
      );
    }
    out.push(`<g id="piece-${String(piece.id)}" data-role="${escapeXml(piece.role)}">${parts.join('')}</g>`);
  }
  out.push('</g>');

  // Lamp hole with a centre cross.
  const hr = holder / 2;
  out.push(
    '<g id="lamp-hole" fill="none" stroke="#000" stroke-width="0.3">',
    `<circle cx="${fmt(L.x)}" cy="${fmt(L.y)}" r="${fmt(hr)}"/>`,
    line({ x: L.x - hr - 4, y: L.y }, { x: L.x + hr + 4, y: L.y }, ' stroke-width="0.15"'),
    line({ x: L.x, y: L.y - hr - 4 }, { x: L.x, y: L.y + hr + 4 }, ' stroke-width="0.15"'),
    // Opposite the gnomon, so the two labels never collide.
    text(
      toSvg({ x: lamp.x - Math.cos(gnomon.angle) * (hr + 7), y: lamp.y - Math.sin(gnomon.angle) * (hr + 7) }),
      3,
      `lamp hole Ø${fmt(holder)} mm`,
      ' text-anchor="middle" fill="#000" stroke="none"',
    ),
    '</g>',
  );

  // Gnomon footprint and its ruler (distances from the lamp axis).
  const { spec, angle } = gnomon;
  const fp = gnomonFootprints(scene, spec, angle);
  const length = Math.min(rulerLength(scene, spec), rayToBoardEdge(scene, angle));
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  const side = { x: -dir.y, y: dir.x };
  const at = (r: number, v = 0): Vec2 =>
    toSvg({ x: lamp.x + dir.x * r + side.x * v, y: lamp.y + dir.y * r + side.y * v });
  out.push(
    '<g id="gnomon" fill="none" stroke="#555" stroke-width="0.2" stroke-dasharray="1.5 1">',
    `<path d="${pathOf(fp.foot, toSvg)}"/>`,
    `<path d="${pathOf(fp.post, toSvg)}"/>`,
    '</g>',
    '<g id="gnomon-ruler" stroke="#555" stroke-width="0.15" fill="#555">',
    line(at(spec.radiusMm), at(length)),
  );
  for (let r = Math.ceil(spec.radiusMm / 5) * 5; r <= length; r += 5) {
    const major = r % 10 === 0;
    out.push(line(at(r, -(major ? 2 : 1)), at(r, major ? 2 : 1)));
    if (major && r > spec.radiusMm + 5) {
      const p = at(r, 4.5);
      out.push(text(p, 2, String(r), ' text-anchor="middle" stroke="none"'));
    }
  }
  const label = at(length + GNOMON_LABEL_GAP_MM);
  out.push(
    text(label, 2.5, `gnomon h=${fmt(spec.heightMm)} at r=${fmt(spec.radiusMm)}; ruler = R from lamp axis`, ' text-anchor="middle" stroke="none"'),
    '</g>',
  );

  // Scale bar.
  const sx = margin;
  const sy = H - margin * 0.45;
  out.push(
    '<g id="scale-bar" stroke="#000" stroke-width="0.4">',
    line({ x: sx, y: sy }, { x: sx + SCALE_BAR_MM, y: sy }),
    line({ x: sx, y: sy - 2 }, { x: sx, y: sy + 2 }),
    line({ x: sx + SCALE_BAR_MM, y: sy - 2 }, { x: sx + SCALE_BAR_MM, y: sy + 2 }),
    text({ x: sx + SCALE_BAR_MM + 3, y: sy + 1.2 }, 3.5, `${String(SCALE_BAR_MM)} mm — measure it: must be exactly ${String(SCALE_BAR_MM)} mm`, ' stroke="none"'),
    '</g>',
    '</svg>',
  );
  return out.join('\n');
}

/**
 * Map of one print plate: where each id sits on the bed, so parts can be named
 * as they come off. Bed +y (back) is up, like the template.
 */
export function plateMapSvg(nesting: Nesting, plate: number, footprints: ReadonlyMap<number, Ring>): string {
  const { width, depth } = nesting.bed;
  const m = 10;
  const toSvg = (p: Vec2): Vec2 => ({ x: p.x + m, y: depth - p.y + m });
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width + 2 * m)}mm" height="${fmt(depth + 2 * m)}mm" viewBox="0 0 ${fmt(width + 2 * m)} ${fmt(depth + 2 * m)}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${escapeXml(`plate ${String(plate)} — part ids (bed front at the bottom)`)}</title>`,
    `<rect x="${fmt(m)}" y="${fmt(m)}" width="${fmt(width)}" height="${fmt(depth)}" fill="none" stroke="#000" stroke-width="0.4"/>`,
    text({ x: m, y: m + depth + 7 }, 4, `plate ${String(plate)} — front of the bed`),
  ];
  for (const p of nesting.placements) {
    if (p.plate !== plate) continue;
    const ring = footprints.get(p.id);
    if (!ring) continue;
    const moved = ring.map((q) => ({ x: q.x + p.offset.x, y: q.y + p.offset.y }));
    const c = toSvg(centroid(moved));
    out.push(
      `<g id="part-${String(p.id)}"><path d="${pathOf(moved, toSvg)}" fill="none" stroke="#000" stroke-width="0.3"/>${text({ x: c.x, y: c.y + 1.2 }, 3.5, String(p.id), ' text-anchor="middle"')}</g>`,
    );
  }
  out.push('</svg>');
  return out.join('\n');
}
