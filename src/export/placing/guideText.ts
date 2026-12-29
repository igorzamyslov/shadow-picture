/**
 * What the guide says about the base and the stencils: the steps that take the
 * place of marking and gluing block by block, and the drawing that goes with them.
 * `guide.ts` calls these in one line each and keeps the paper way for when something
 * will not fit.
 */

import { bounds, centroid } from '../../core/polygon';
import { type Ring, type Vec2 } from '../../core/types';
import { type Part, type Writer } from '../document';
import { fmt, pathOf, svgText } from '../svg';
import { type Accuracy } from './accuracy';
import { BaseDrawing } from './base';
import { type Drawing } from './index';
import { type NoPlacing } from './plan';

export interface Placed {
  readonly drawing: Drawing;
  readonly accuracy: Accuracy;
}

/** What the steps need to know about the build. */
export interface PlacedContext extends Placed {
  readonly surface: boolean;
  /** The lines come from the sides of the centre ring, not from a cross through the lamp's middle. */
  readonly ring: boolean;
  /** Where the lines have to reach, from the middle of the lamp, mm. */
  readonly farthestMm: number;
  /** The lines are drawn already, with the lamp hole. */
  readonly linesDrawn: boolean;
}

const list = (n: readonly (number | string)[]): string => {
  const names = n.map(String);
  const last = names.pop() ?? '';
  return names.length > 0 ? `${names.join(', ')} and ${last}` : last;
};
const files = (name: string, n: number): string =>
  n === 1 ? `\`${name}-1.stl\`` : `\`${name}-1.stl\` to \`${name}-${String(n)}.stl\``;
const whole = (v: number): string => String(Math.ceil(v));

export const isBase = ({ drawing }: Placed): boolean => drawing instanceof BaseDrawing;

/** Places, from 1, of what has to be set down by the paper template or the table. */
const byHand = ({ accuracy }: Placed): number[] =>
  accuracy.setBy.flatMap((by, i) => (by === 'table' ? [i + 1] : []));

/** Two blocks of a section, as far apart as they come: enough to set it by. */
function twoBlocks({ drawing }: Placed, number: number): number[] {
  const { blocks } = drawing.plan.input;
  const own = (drawing.plan.sections[number - 1]?.blocks ?? []).flatMap((i) => {
    const b = blocks[i];
    return b ? [{ id: b.id, at: centroid(b.ring) }] : [];
  });
  let best: number[] = own.slice(0, 1).map((b) => b.id);
  let far = 0;
  own.forEach((a, i) => {
    for (const b of own.slice(i + 1)) {
      const d = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y);
      if (d <= far) continue;
      far = d;
      best = [a.id, b.id];
    }
  });
  return best;
}

/** Why a kit has only the paper way, for its "Good to know". */
export function noPlacingWords(asked: 'base' | 'stencil', no: NoPlacing): string {
  const what = asked === 'base' ? 'a printed base' : 'stencils';
  const why = {
    'block-too-big': (): string =>
      no.why === 'block-too-big'
        ? `Block ${String(no.block)} fills the bed and leaves no room for what would hold it. That takes a bed of ${String(no.bedMm)} mm, or more and smaller blocks.`
        : '',
    'too-many-sections': (): string =>
      no.why === 'too-many-sections'
        ? `It would take ${String(no.sections)} of them on this printer, and past ${String(no.most)} the small errors from one to the next add up to more than paper or a string gives.`
        : '',
    'gap-too-narrow': (): string =>
      no.why === 'gap-too-narrow'
        ? `Some blocks are only ${no.gapMm.toFixed(1)} mm apart, and the wall between two holes needs ${no.leastMm.toFixed(1)} mm. Choose a wider gap, or the base.`
        : '',
  }[no.why]();
  return `**This kit has no ${what === 'stencils' ? 'stencils' : 'printed base'}.** ${why} Place the blocks as "Mark where the blocks go" says.`;
}

export function printStep(w: Writer, ctx: PlacedContext): void {
  const { sections } = ctx.drawing.plan;
  const n = sections.length;
  if (isBase(ctx)) {
    w.paragraph(
      `Print ${files('base', n)} as ${n === 1 ? 'it is' : 'they are'}: flat side down, no supports, no brim, 3 walls or more, 15 % infill, 0.2 mm layers. ${n === 1 ? 'The blocks stand' : `The base comes in ${String(n)} sections, and the blocks stand`} on it in their places already. Take it off the bed once the bed is cold: the base is thin, and bends while it is warm.`,
    );
    w.paragraph(
      'Between the blocks close to the lamp the base lies in the light. A filament of the colour of the ground makes it hard to see there.',
    );
    if (n > 1)
      w.paragraph(
        'Each section has its number on its underside, as in its file name, and small numbers where it meets the others. Clean the edges and the pockets under the blocks of loose threads.',
      );
    return;
  }
  w.paragraph(
    `Print ${files('stencil', n)} and ${files('plate', n)} as they are: flat side down, no supports, no brim, 0.2 mm layers; for the blocks 3 walls or more and 15 % infill. The stencils can be any filament you have left over.`,
  );
  w.paragraph(
    `The blocks of ${n === 1 ? 'the stencil lie on `plate-1`' : 'stencil 1 lie on `plate-1`, those of stencil 2 on `plate-2` and so on,'} in the same places as in ${n === 1 ? 'it' : 'their stencil'}. Every block has its number on its underside${n === 1 ? '' : ', so you can print them all before you start'}. Try one block in its hole: it should drop in with a little play. If it sticks, scrape the lowest edge of the hole.`,
  );
}

/** The two lines that everything is set by. */
function lineItems({ surface, ring, farthestMm, linesDrawn, drawing }: PlacedContext): string[] {
  const reach = `at least ${whole(farthestMm + 15)} mm from the middle of the lamp`;
  const marks = isBaseDrawing(drawing)
    ? 'arrows at the edge of the base'
    : 'raised lines on the stencils';
  if (ring)
    return [
      `Before the ring comes off, carry two of its sides on with tape. Lay a long ruler over the ring so that its edge runs along the **right side**, and stick a strip of tape along the ruler, above and below the ring, ${reach}. Do the same along the **side at the top**, to the left and to the right. The ${marks} go to these edges of tape. Then take the ring off, and the bulb out.`,
    ];
  if (linesDrawn)
    return [
      `You have the two lines from cutting the hole: one straight up and down, one straight across. Check that they reach ${reach}, or to the edge of the board. The ${marks} go to them.`,
    ];
  return [
    `Draw two thin lines through the middle of the ${surface ? 'lamp' : 'hole'}: one straight up and down, one straight across, ${reach}. The ${marks} go to them.`,
  ];
}

const isBaseDrawing = (d: Drawing): boolean => d instanceof BaseDrawing;

/** The marks for sections that joints alone would not hold exactly: made while the ring is there. */
function handMarks(ctx: PlacedContext, what: string): string[] {
  const numbers = byHand(ctx);
  const ids = numbers.flatMap((n) => twoBlocks(ctx, n));
  if (ids.length === 0) return [];
  return [
    `**Mark the corners of ${ids.length > 1 ? 'blocks' : 'block'} ${list(ids)} by hand first**, as "Place blocks by hand" says${ctx.ring ? ', while the ring is still there' : ''}. ${what} ${list(numbers)} ${numbers.length > 1 ? 'are' : 'is'} set down on these marks, because the others alone would not hold ${numbers.length > 1 ? 'them' : 'it'} exactly enough.`,
  ];
}

function handItems(ctx: PlacedContext, what: string): string[] {
  return byHand(ctx).map((n) => {
    const two = twoBlocks(ctx, n);
    return `**${what} ${String(n)} goes on marks:** set it down so that ${two.length > 1 ? 'blocks' : 'block'} ${list(two)} ${two.length > 1 ? 'stand' : 'stands'} on ${two.length > 1 ? 'their' : 'its'} marks.`;
  });
}

/** Lay the base out and stick it down. */
function baseSteps(w: Writer, step: (text: string) => void, ctx: PlacedContext): void {
  const { surface, drawing } = ctx;
  const n = drawing.plan.sections.length;
  step(n === 1 ? 'Try the base where it goes' : 'Try the sections together');
  w.bullets(
    [
      ...handMarks(ctx, byHand(ctx).length > 1 ? 'Sections' : 'Section'),
      ...lineItems(ctx),
      ...(n === 1
        ? []
        : [
            `Lay the sections on a table first, in the order of their numbers. Where two meet, the lower number has flat tongues, and the higher one has pockets for them under its blocks. **Lower each section straight down over the tongues of those before it.** Do not slide it in.`,
            '**This is the check, and it needs no ruler:** every section has to lie flat, with a thin, even gap where two meet. One that rocks or has to be forced is in the wrong order, or has a thread of plastic in a pocket.',
          ]),
    ],
    true,
  );
  step(surface ? 'Fix the base' : 'Glue the base');
  const byTable = handItems(ctx, 'Section');
  w.bullets(
    [
      `Take ${n === 1 ? 'the base' : 'section 1'}. Hold it in place dry: its round edge ${surface ? 'goes evenly round the lamp fitting' : 'lies along the edge of the lamp hole'}, and its arrows point exactly at the lines.`,
      surface
        ? `Fix it with what you chose below, on the underside of the blocks, not only of the thin base. ${n === 1 ? '' : 'Tape it to the surface until it holds. '}Look at the arrows once more before it sets.`
        : 'Put glue on the underside of the blocks and a little along the edges, press it down, and look at the arrows once more before the glue sets.',
      ...(n === 1
        ? []
        : [
            `Go on in the order of the numbers. Lower each section over the tongues that wait for it, and check that its arrows, if it has any, meet the lines. ${surface ? 'Tape' : 'Weigh'} it down until it holds.`,
          ]),
      ...byTable,
      `A thin strip leads to a block that stands apart. Once all is fixed you can cut the strip off flush with a sharp knife if it shows${surface ? '' : ', and rub out the lines'}.`,
    ],
    true,
  );
}

function stencilSteps(w: Writer, step: (text: string) => void, ctx: PlacedContext): void {
  const { surface, drawing } = ctx;
  const n = drawing.plan.sections.length;
  const verb = surface ? 'Fix' : 'Glue';
  step(`Tape ${n === 1 ? 'the stencil' : 'stencil 1'} down`);
  w.bullets(
    [
      ...handMarks(ctx, byHand(ctx).length > 1 ? 'Stencils' : 'Stencil'),
      ...lineItems(ctx),
      `Lay ${n === 1 ? 'the stencil' : 'stencil 1'} down with its numbers up${n === 1 ? '' : ' (its own number stands between two bars)'}. Shift it until its raised lines run on into those on the ${surface ? 'surface' : 'board'}, which you see through the holes and past its edge.`,
      'Hold it with painter’s tape over its edge on all sides.',
    ],
    true,
  );
  step(`${verb} the blocks through it`);
  w.bullets(
    [
      `Take the blocks of \`plate-1\`. The number under a block is the number beside its hole. Where there was no room for one beside the hole, the drawing below shows it.`,
      'Drop each block in dry first. **It goes in one way round**: the hole has a small tooth for the groove.',
      `Then take them out one at a time, put ${surface ? 'what holds them' : 'a dab of glue'} on the **middle** of the underside, not near the edge, and press them back in.`,
      `${surface ? 'When all of them hold, take' : 'Before the glue is hard, take'} the tape off and lift the stencil straight up, with a finger on each block that wants to come along.`,
      ...(n === 1
        ? []
        : [
            `**Go on with stencil 2, and so on in order.** Each one also has holes for blocks that stand already. Lower it over them: they hold it in place, and its raised lines, if it has any, show that it is right. Tape it down and set its own blocks.`,
            '**This is the check, and it needs no ruler:** a stencil that does not go down over the blocks that stand already means that one of them has moved. Set that block again before you go on.',
          ]),
      ...handItems(ctx, 'Stencil'),
    ],
    true,
  );
}

export function placeSteps(w: Writer, step: (text: string) => void, ctx: PlacedContext): void {
  (isBase(ctx) ? baseSteps : stencilSteps)(w, step, ctx);
  w.parts.push(overview(ctx));
}

export function toleranceWords(ctx: Placed): string {
  const { accuracy } = ctx;
  const what = isBase(ctx) ? 'the base' : 'the stencils';
  return `Blocks: ${what} ${isBase(ctx) ? 'puts' : 'put'} them within ${whole(accuracy.mm)} mm, when the marks are met within half a millimetre${ctx.drawing.plan.sections.length > 1 ? ' and even if every joint has all its play to one side' : ''}.`;
}

export function fileRows(ctx: Placed): string[][] {
  const n = ctx.drawing.plan.sections.length;
  return isBase(ctx)
    ? [
        [
          files('base', n),
          n === 1
            ? 'The base with the blocks on it'
            : 'The sections of the base with the blocks on them',
        ],
      ]
    : [[files('stencil', n), 'What the blocks are set through; not needed afterwards']];
}

const TINTS = ['#e4e4e4', '#f6f6f6', '#cfcfcf'] as const;

/** All sections in their places from above, with the numbers of the blocks. */
function overview({ drawing }: Placed): Part {
  const { plan } = drawing;
  const { lamp, openingMm, blocks } = plan.input;
  const base = isBaseDrawing(drawing);
  const outlines = plan.sections.map((_, i) => drawing.outline(i));
  const all = bounds([
    ...outlines.flat(2),
    { x: lamp.x - openingMm, y: lamp.y - openingMm },
    { x: lamp.x + openingMm, y: lamp.y + openingMm },
  ]);
  // Room for the badges, which stand outside.
  const pad = 0.07 * Math.max(all.maxX - all.minX, all.maxY - all.minY);
  // On a page 180 mm wide; a number is never under 2.5 mm high there.
  const k = 180 / Math.max(all.maxX - all.minX + 2 * pad, (all.maxY - all.minY) * 0.9);
  const at = (p: Vec2): Vec2 => ({
    x: (p.x - all.minX + pad) * k,
    y: (all.maxY + pad - p.y) * k,
  });
  const width = (all.maxX - all.minX + 2 * pad) * k;
  const height = (all.maxY - all.minY + 2 * pad) * k;
  const path = (rings: readonly Ring[]): string => rings.map((r) => pathOf(r, at)).join(' ');
  const body = [
    ...outlines.map(
      (rings, i) =>
        `<path d="${path(rings)}" fill="${TINTS[i % TINTS.length] ?? TINTS[0]}" ${base ? '' : 'fill-opacity="0.7" '}fill-rule="evenodd" stroke="#000" stroke-width="0.25"/>`,
    ),
    ...blocks.map(({ id, ring }) => {
      const c = at(centroid(ring));
      return `<path d="${path([ring])}" fill="${base ? '#fff' : 'none'}" stroke="#666" stroke-width="0.2"/>${svgText({ x: c.x, y: c.y + 1.2 }, 3.4, String(id), ' text-anchor="middle"')}`;
    }),
    ...plan.sections.map(({ number, blocks: ids }) => {
      const corner = sectionLabelAt(
        ids.flatMap((i) => blocks[i]?.ring ?? []),
        lamp,
      );
      // Just beyond the corner: the badge is 4 mm in radius on the page.
      const far = Math.hypot(corner.x - lamp.x, corner.y - lamp.y);
      const out = far > 0 ? 1 + 5 / (k * far) : 1;
      const c = at({
        x: lamp.x + (corner.x - lamp.x) * out,
        y: lamp.y + (corner.y - lamp.y) * out,
      });
      return `<circle cx="${fmt(c.x)}" cy="${fmt(c.y)}" r="4" fill="#000"/>${svgText({ x: c.x, y: c.y + 1.7 }, 5, String(number), ' text-anchor="middle" fill="#fff" font-weight="bold"')}`;
    }),
  ].join('');
  const what = base ? 'section of the base' : 'stencil';
  return {
    kind: 'figure',
    svg: `<svg viewBox="0 0 ${fmt(width)} ${fmt(height)}" role="img" aria-label="Every ${what} in its place, with the numbers of the blocks" font-family="Helvetica, Arial, sans-serif">${body}</svg>`,
    caption: `From above. White on black: the number of each ${what}. The others: the numbers of the blocks. Not to scale.`,
    md: `\`guide.html\` has a drawing of every ${what} in its place.`,
  };
}

/** The corner of a section that is farthest from the lamp, where a badge hides the least. */
function sectionLabelAt(points: readonly Vec2[], lamp: Vec2): Vec2 {
  return points.reduce(
    (far, p) =>
      Math.hypot(p.x - lamp.x, p.y - lamp.y) > Math.hypot(far.x - lamp.x, far.y - lamp.y) ? p : far,
    lamp,
  );
}
