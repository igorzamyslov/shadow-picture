/**
 * The build guide, written once as a small document and rendered twice:
 * `guide.html` (printable, self-contained) and `guide.md`.
 *
 * It is ordered so that nothing is wasted. The shadow depends on the height of
 * the light above everything else, and blocks cut for another height are
 * scrap, so the lamp is fitted and measured before the blocks are printed.
 *
 * Words: a hobbyist reads this. What went less than perfectly is told as what
 * they will see; the figures behind it are only in `assembly.json`.
 *
 * There are two builds: a board with a hole that the lamp pokes through, and a
 * wall or ceiling round a lamp fitting that is already there. They share the
 * steps but few of the sentences.
 */

import { type Assembly } from '../core/types';
import { GNOMON_POST_MM, type GnomonSpec, gaugeWorks, shadowTipRadius } from './gnomon';
import { rayToBoardEdge } from './drawing';
import { type KitManifest } from './manifest';
import { type BlockPlacement, angleText, markingCircle } from './placement';
import { type MapBlock, type MapSheet, mapSheets } from './maps';
import { type KitProblem } from './problems';
import { escapeXml, fmt } from './svg';
import { MANY_PAGES, PAPER_NAMES, type TileLayout } from './tiles';

type Tone = 'info' | 'warning';

type Part =
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: 'note'; readonly tone: Tone; readonly text: string }
  | {
      readonly kind: 'table';
      readonly head: readonly string[];
      readonly rows: readonly (readonly string[])[];
      /** Columns holding text rather than figures; the rest align right. */
      readonly words: readonly number[];
    }
  /** A drawing: HTML only. Markdown names the file that shows the same. */
  | {
      readonly kind: 'figure';
      readonly svg: string;
      readonly caption: string;
      readonly md: string;
    };

export interface GuideInput {
  readonly assembly: Assembly;
  readonly manifest: KitManifest;
  readonly placement: readonly BlockPlacement[];
  readonly problems: readonly KitProblem[];
  readonly layout: TileLayout;
  readonly blocks: readonly MapBlock[];
  readonly gnomon: { readonly spec: GnomonSpec; readonly angle: number };
}

/** A length: "40", "12.5". */
const mm = (v: number): string => Number(v.toFixed(1)).toString();
const count = (n: number, one: string, many = `${one}s`): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** "1, 2 and 3", at most a dozen names. */
function listed(ids: readonly number[]): string {
  const shown = ids.slice(0, 12).map(String);
  const rest = ids.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${String(rest)} more`;
  const last = shown.pop() ?? '';
  return shown.length > 0 ? `${shown.join(', ')} and ${last}` : last;
}

/** What the builder will see that is less than perfect, one plain sentence or two each. */
export function goodToKnow(
  assembly: Assembly,
  problems: readonly KitProblem[],
  manifest: KitManifest,
): string[] {
  const { report, profile } = assembly;
  const out: string[] = [];
  const { bed } = manifest;
  // Every problem there is so far is a block too big for the printer.
  const tooBig = problems;
  if (tooBig.length > 0) {
    const one = tooBig.length === 1;
    out.push(
      `**${one ? 'Block' : 'Blocks'} ${listed(tooBig.map((p) => p.block))} ${one ? 'does' : 'do'} not fit your printer** (${mm(bed.width)} × ${mm(bed.depth)} mm, ${mm(bed.height)} mm high). In the app, choose more blocks or a smaller picture, or print ${one ? 'it' : 'them'} on a bigger printer.`,
    );
  }
  if (report.lampGate) {
    out.push(
      `**The picture is small around the lamp.** Make it ${report.lampGate.scaleNeeded.toFixed(1)} times bigger in the app for a cleaner shadow.`,
    );
  }
  if (report.infeasibleBins > 0) {
    const share = (100 * report.infeasibleBins) / profile.bins;
    out.push(
      `**A little of the outline has no block to draw it** (${share < 1 ? 'less than 1 %' : `about ${share.toFixed(0)} %`} of the way round). The edge of the shadow is missing there.`,
    );
  }
  if (report.droppedFeatures.length > 0) {
    const n = report.droppedFeatures.length;
    out.push(
      `**${count(n, 'detail')} of the picture ${n === 1 ? 'stays' : 'stay'} lit.** ${n === 1 ? 'It is' : 'They are'} too fine or too far from the lamp for a block to reach.`,
    );
  }
  if (report.silhouetteOverhang !== undefined && report.silhouetteOverhang >= 0.0005) {
    out.push(
      `**${(100 * report.silhouetteOverhang).toFixed(1)} % of the silhouette sticks out of the picture.** The blocks there cast a little shadow outside the outline.`,
    );
  }
  const noGroove = manifest.pieces.filter((p) => !p.groove).map((p) => p.id);
  if (noGroove.length > 0) {
    out.push(
      `**${noGroove.length === 1 ? 'Block' : 'Blocks'} ${listed(noGroove)} ${noGroove.length === 1 ? 'has' : 'have'} no groove.** Turn ${noGroove.length === 1 ? 'it' : 'them'} until the shape matches the outline on the template.`,
    );
  }
  return out;
}

/** The blocks with their numbers, the lamp and the up line: one map, or several of its parts. */
function placementMaps({ assembly, manifest, blocks }: GuideInput): MapSheet[] {
  const { x, y } = manifest.lampHole;
  const r = manifest.lampHole.diameterMm / 2;
  const { height } = assembly.scene.board;
  const top = Math.min(
    height / 2,
    Math.max(y + r, ...blocks.flatMap((b) => b.ring.map((p) => p.y))),
  );
  return mapSheets({
    blocks,
    circles: [{ c: { x, y }, r }],
    lines: [
      [
        { x, y: y + r },
        { x, y: top },
      ],
    ],
  });
}

function mapSvg(sheet: MapSheet): string {
  const label =
    sheet.part === 0
      ? 'The whole picture, with the number of the map that shows each part'
      : 'The blocks round the lamp, with their numbers';
  return `<svg viewBox="0 0 ${fmt(sheet.width)} ${fmt(sheet.height)}" role="img" aria-label="${label}" font-family="Helvetica, Arial, sans-serif">${sheet.body}</svg>`;
}

/** The gauge from the side: lamp, post, and where to measure the tip of its shadow. */
function gaugeSvg(spec: GnomonSpec, lz: number): string {
  const tip = shadowTipRadius(spec, lz);
  const base = lz + 14;
  const x0 = 16;
  const at = (r: number): number => x0 + r;
  const w = tip + 34;
  return [
    `<svg viewBox="0 0 ${fmt(w)} ${fmt(base + 20)}" role="img" aria-label="Side view: the light, the gauge and the tip of its shadow" font-family="Helvetica, Arial, sans-serif" font-size="4.5" fill="#1d1f1c">`,
    `<line x1="2" y1="${fmt(base)}" x2="${fmt(w - 2)}" y2="${fmt(base)}" stroke="#1d1f1c" stroke-width="0.8"/>`,
    `<line x1="${fmt(x0)}" y1="${fmt(base - lz)}" x2="${fmt(at(tip))}" y2="${fmt(base)}" stroke="#c2620f" stroke-width="0.5" stroke-dasharray="2 1.5"/>`,
    `<line x1="${fmt(x0)}" y1="${fmt(base - lz)}" x2="${fmt(x0)}" y2="${fmt(base)}" stroke="#5f625c" stroke-width="0.4"/>`,
    `<circle cx="${fmt(x0)}" cy="${fmt(base - lz)}" r="4" fill="#fce6cf" stroke="#c2620f" stroke-width="0.8"/>`,
    `<rect x="${fmt(at(spec.radiusMm - GNOMON_POST_MM))}" y="${fmt(base - spec.heightMm)}" width="${fmt(GNOMON_POST_MM)}" height="${fmt(spec.heightMm)}" fill="#d6bd86" stroke="#1d1f1c" stroke-width="0.5"/>`,
    `<line x1="${fmt(at(spec.radiusMm))}" y1="${fmt(base)}" x2="${fmt(at(tip))}" y2="${fmt(base)}" stroke="#1d1f1c" stroke-width="2.4"/>`,
    `<text x="${fmt(x0 + 7)}" y="${fmt(base - lz + 1)}">light</text>`,
    `<text x="${fmt(at(spec.radiusMm) + 3)}" y="${fmt(base - spec.heightMm + 1)}">gauge</text>`,
    `<text x="${fmt(at(tip))}" y="${fmt(base - 4)}" text-anchor="middle">tip</text>`,
    `<path d="M${fmt(x0)} ${fmt(base + 5)} v5 M${fmt(x0)} ${fmt(base + 7.5)} H${fmt(at(tip))} M${fmt(at(tip))} ${fmt(base + 5)} v5" fill="none" stroke="#2f5bb8" stroke-width="0.6"/>`,
    `<text x="${fmt(at(tip / 2))}" y="${fmt(base + 15)}" text-anchor="middle" fill="#1b3d7a">measure this</text>`,
    '</svg>',
  ].join('');
}

/** Above this many plates a kit is a job of weeks: the guide splits it up. */
const MANY_PLATES = 10;
/** Plates to print before fixing what is on them. */
const BATCH_PLATES = 5;
/** Above this an ordinary bulb is spread thin (the app says so from the same size). */
const DIM_FROM_MM = 2000;
/** How closely a tape or a ruler is read. */
const READING_MM = 1;

const grams = (v: number): string =>
  v < 999.5 ? `${v < 10 ? v.toFixed(1) : v.toFixed(0)} g` : `${(v / 1000).toFixed(1)} kg`;

/**
 * What marking with a string can hold at `farthestMm`: 1 mm misread on the circle grows with the
 * distance beyond it, and 1 mm misread along the string adds to that. In whole millimetres, up.
 */
export function stringTolerance(farthestMm: number, circleRadiusMm: number): number {
  return Math.ceil(READING_MM * Math.hypot(1, farthestMm / circleRadiusMm));
}

/** Distances from the lamp to the nearest board edge and to the farthest block point. */
function reach(input: GuideInput): { room: number; farthest: number } {
  const { board, lamp } = input.assembly.scene;
  return {
    room: Math.min(board.width / 2 - Math.abs(lamp.x), board.height / 2 - Math.abs(lamp.y)),
    farthest: Math.max(
      0,
      ...input.placement.flatMap((p) => [p.at.distanceMm, p.farCorner.distanceMm]),
    ),
  };
}

function buildGuide(input: GuideInput): Part[] {
  const { assembly, manifest, placement, layout, gnomon } = input;
  const { scene, metrics } = assembly;
  const { board, lamp } = scene;
  const surface = manifest.mounting === 'surface';
  /** What the blocks are fixed to, in a sentence. */
  const ground = surface ? 'surface' : 'board';
  const parts: Part[] = [];
  const heading = (level: 1 | 2 | 3, text: string): void => {
    parts.push({ kind: 'heading', level, text });
  };
  const paragraph = (text: string): void => {
    parts.push({ kind: 'paragraph', text });
  };
  const bullets = (items: readonly string[], ordered = false): void => {
    parts.push({ kind: 'list', ordered, items });
  };
  const note = (tone: Tone, text: string): void => {
    parts.push({ kind: 'note', tone, text });
  };
  let stepNo = 0;
  const step = (text: string): void => {
    stepNo++;
    heading(3, `Step ${String(stepNo)}. ${text}`);
  };

  const lz = lamp.heightMm;
  // The shadow's reach scales with the lamp height, so the tolerance does too.
  const lzTolerance = Math.max(1, Math.round(lz * 0.025));
  const hole = mm(manifest.lampHole.diameterMm);
  const holeLeft = mm(lamp.x + board.width / 2);
  const holeBottom = mm(lamp.y + board.height / 2);
  // To see whether there is room, a tenth of a millimetre says nothing.
  const wholeMm = (v: number): string => mm(Math.ceil(v));
  const tip = shadowTipRadius(gnomon.spec, lz);
  const useGauge = gaugeWorks(gnomon.spec, lz, rayToBoardEdge(scene, gnomon.angle));
  const plates = manifest.plates;
  const plateFiles =
    plates === 1 ? '`plate-1.stl`' : `\`plate-1.stl\` to \`plate-${String(plates)}.stl\``;
  const inBatches = plates > MANY_PLATES;
  const pages = layout.pageCount;
  const manyPages = pages > MANY_PAGES;
  const { room, farthest } = reach(input);
  const circle = markingCircle(room, farthest);
  const heaviest = manifest.pieces.reduce<KitManifest['pieces'][number] | null>(
    (most, p) => (most === null || p.massGrams > most.massGrams ? p : most),
    null,
  );
  const maps = placementMaps(input);
  const mapOf = new Map(maps.flatMap((s) => s.ids.map((id) => [id, s.part] as const)));
  const paperName = PAPER_NAMES[layout.paper];
  const filament = `about ${grams(metrics.filamentGrams)} of filament`;

  const openKit = manifest.hasProject
    ? 'open `project.json` from this kit in the app'
    : 'go back to your picture in the app';

  heading(1, 'Build your shadow picture');
  paragraph(
    `${count(manifest.pieces.length, 'block')} ${manifest.pieces.length === 1 ? 'stands' : 'stand'} round one bare bulb${surface ? ' on your wall or ceiling' : ''}. Light it in a dark room and their shadow draws your picture. Read this once to the end before you start: **the lamp comes first, the blocks after it.**`,
  );
  parts.push({
    kind: 'table',
    head: ['What', 'Size'],
    words: [0, 1],
    rows: [
      [surface ? 'Picture' : 'Picture and board', `${mm(board.width)} × ${mm(board.height)} mm`],
      ['Blocks', `${String(manifest.pieces.length)}, the tallest ${mm(metrics.tallestMm)} mm`],
      ...(surface && heaviest
        ? [['Heaviest block', `Number ${String(heaviest.id)}, about ${grams(heaviest.massGrams)}`]]
        : []),
      [
        'To print',
        `${count(plates, 'plate')} for a ${mm(manifest.bed.width)} × ${mm(manifest.bed.depth)} mm bed, ${filament}`,
      ],
      ['Middle of the light', `${mm(lz)} mm from the ${ground}`],
      surface
        ? ['Lamp fitting', `At most ${hole} mm wide: the blocks keep clear of that much`]
        : [
            'Lamp hole',
            `${hole} mm wide, ${holeLeft} mm from the left edge and ${holeBottom} mm from the bottom edge`,
          ],
    ],
  });

  const known = goodToKnow(assembly, input.problems, manifest);
  if (known.length > 0) {
    heading(2, 'Good to know');
    for (const k of known) note('warning', k);
  }

  heading(2, 'What you need');
  const bulb = `glass ${mm(lamp.glassDiameterMm)} mm wide. This kit is made for a glow ${mm(lamp.emitterLateralMm)} mm wide and ${mm(lamp.emitterAxialMm)} mm high. Bulbs with long LED strips blur the picture.${
    Math.max(board.width, board.height) > DIM_FROM_MM
      ? ' Over a picture this big an ordinary bulb looks dim: take a brighter one whose glowing part is still small, within what your lamp holder allows.'
      : ''
  }`;
  const filamentNeeds =
    '**Opaque filament.** Light that shines through a block shows as a pale patch. Use PETG near the bulb if it gets hot.';
  if (surface) {
    bullets([
      `**A wall or a ceiling**, flat, matt and light in colour, free for ${mm(board.width)} × ${mm(board.height)} mm round the lamp. The shadow falls on it.`,
      `**A clear bulb**, not frosted, with a small glowing part and a mirrored top, ${bulb}`,
      `**A lamp fitting** no wider than ${hole} mm where it meets the surface, that holds the bulb pointing straight away from it. You must be able to bring the middle of the light to ${mm(lz)} mm from the surface.`,
      filamentNeeds,
      `**Something to fix the blocks with** that suits your surface and the filament: see "Fix the blocks" before you buy it.`,
      '**A tape measure, a ruler, thin string that does not stretch, a pin, stiff card, a soft pencil** and, for a wall, a plumb line.',
      '**A steady ladder and a second person** for a ceiling.',
    ]);
  } else {
    bullets([
      `**A board** of ${mm(board.width)} × ${mm(board.height)} mm, flat, matt and light in colour. The shadow falls on it. Plywood or MDF of 6 mm or more is good. (To build straight on a wall or a ceiling, choose "A wall or ceiling with a lamp fitting" in the app and download that kit instead.)`,
      `**A clear bulb**, not frosted, with a small glowing part and a mirrored top, ${bulb}`,
      `**A lamp holder** that fits a ${hole} mm hole and that you can move up and down by about 5 mm.`,
      filamentNeeds,
      '**Glue** that suits the board and the filament, a ruler, a tape measure, a pencil and string.',
    ]);
  }

  heading(2, 'Get the lamp right');
  if (useGauge) {
    step('Print the gauge');
    paragraph(
      'Print `gnomon.stl`, and nothing else yet. It is a small post on a foot that tells you how high your light really is. The blocks are cut for one exact height, so blocks printed too early may be wasted.',
    );
  }
  if (surface) {
    step('Mark the middle of the lamp');
    bullets(
      [
        '**Switch the power off at the fuse box** before you work at the fitting, and take the bulb out.',
        'Everything is measured from the point on the surface right behind the middle of the bulb. Hold a ruler or a tight string across the middle of the socket, and mark where it passes the edge of the fitting on both sides. Do the same at a right angle to it.',
        'Join the marks to a cross whose lines run well past the fitting on all four sides. You need them to find the middle again once it is covered.',
        `Choose which way is **up** in the picture. On a wall that is up; on a ceiling, take the way you face when you look at it most. Seen like that, the picture reaches ${wholeMm(board.width / 2 + lamp.x)} mm to the left of the middle, ${wholeMm(board.width / 2 - lamp.x)} mm to the right, ${wholeMm(board.height / 2 - lamp.y)} mm up and ${wholeMm(board.height / 2 + lamp.y)} mm down. Check that there is room.`,
      ],
      true,
    );
  } else {
    step('Cut the lamp hole');
    paragraph(
      `Mark the middle of the hole ${holeLeft} mm from the left edge of the board and ${holeBottom} mm from the bottom edge. Draw a cross through it that runs well past the hole, so that you can find the middle again later. Cut the hole ${hole} mm wide. Fit the holder from behind and put the bulb in, so that the middle of its glowing part is about ${mm(lz)} mm above the board.`,
    );
  }
  if (useGauge) {
    step('Measure the light');
    bullets(
      [
        ...(surface ? ['Put the bulb back and the power on.'] : []),
        `${surface ? 'Hold the gauge flat against the surface' : 'Stand the gauge on the board'} with the foot pointing at the lamp and the far side of the post ${mm(gnomon.spec.radiusMm)} mm from the middle of the lamp.`,
        'Make the room dark and switch the lamp on.',
        `Measure from the middle of the lamp to the tip of the post's shadow. If the light is at the planned height, that is ${mm(tip)} mm.`,
      ],
      true,
    );
    parts.push({
      kind: 'figure',
      svg: gaugeSvg(gnomon.spec, lz),
      caption: 'Measure from the middle of the lamp to the tip of the shadow.',
      md: '',
    });
    step('Set the height in the app');
    paragraph(
      `If you measured ${mm(tip)} mm, within 2 mm, go on to the next step. If not, move the lamp ${surface ? 'closer to the surface or farther from it' : 'up or down'} and measure again, or keep the lamp where it is and let the app fit the blocks to it: ${openKit}, open "More options", type your figure under "Measure the lamp height" and press "Set height". Then download the kit again and use the new one from here on.`,
    );
  } else {
    step('Measure the light');
    paragraph(
      surface
        ? `Put the bulb back and leave it off. Measure from the surface straight out to the middle of the glowing part inside the bulb: not to the end of the glass, and not from the edge of the fitting. It should be ${mm(lz)} mm, within ${String(lzTolerance)} mm. (You do not need \`gnomon.stl\`: the gauge only works for a light close to the surface.)`
        : `Measure straight from the board to the middle of the glowing part, with the bulb in place and the lamp off. It should be ${mm(lz)} mm, within ${String(lzTolerance)} mm. (You do not need \`gnomon.stl\`: the gauge only works for a light a little above it.)`,
    );
    step('Set the height in the app');
    paragraph(
      `If the height is off, ${surface ? 'change it with a longer or a shorter lamp holder' : 'move the lamp'}, or keep it where it is and let the app fit the blocks to it: ${openKit}, open "More options" and type the height you measured in "Height of the light". Then download the kit again and use the new one from here on.`,
    );
  }
  if (!surface) {
    note(
      'info',
      `The hole must not move. If the new guide gives another place for it, set "Where the lamp goes" to "Where I put it" in the app, with Across ${mm(lamp.x)} and Up ${mm(lamp.y)}, and download once more.`,
    );
  }

  heading(2, 'Make the picture');
  if (inBatches) {
    heading(3, 'Work in batches');
    paragraph(
      `This kit is ${String(plates)} plates and ${filament}. Do not print it all and then start building:`,
    );
    bullets([
      '**Mark every block first**, before you fix any. The string has to lie flat on its way from the lamp, and a block in its path is in the way.',
      '**Print plate 1 alone** and fix it. It shows whether the blocks fit their marks, whether the filament keeps the light out and whether they hold, while there is little to do again.',
      `**Then go on in batches of about ${String(BATCH_PLATES)} plates**: print them, number the blocks, fix them, and only then print the next. The "Plate" column of the table says which blocks are due, and \`placement.csv\` can be sorted by it.`,
      '**In each batch start nearest the lamp and work outward**, so that you never reach over blocks that are still setting.',
      '**Light the lamp after each batch.** Every shadow must stay inside the picture. One that sticks out belongs to a block in the wrong place, and it is easiest to find among the few new ones.',
    ]);
  }
  step('Print the blocks');
  paragraph(
    `Print ${plateFiles} as ${plates === 1 ? 'it is' : 'they are'}: flat side down, no supports, 3 walls or more, 15 % infill, 0.2 mm layers. ${plates === 1 ? '`plate-1.svg` shows' : 'The matching `plate-1.svg`, `plate-2.svg` and so on show'} the number of every block. **Write the number under each block as it comes off the bed.** Without it they are hard to tell apart.`,
  );
  step('Mark where the blocks go');
  const paper = (): void => {
    heading(3, surface ? 'With paper instead' : 'With paper');
    if (surface) {
      paragraph(
        `\`template.pdf\` is optional. It shows the same places at full size on ${count(pages, 'page')} of ${paperName} that you tape together${manyPages ? ', which is a lot of paper to keep true: at this size the string is easier and more exact' : ', which is quick for a small picture on a wall'}.`,
      );
    }
    bullets(
      [
        `Print \`template.pdf\` on ${paperName} paper at 100 % (actual size): ${count(pages, 'page')}. Its first page shows how the others go together. (\`template.svg\` is the same on one sheet, for a copy shop.)`,
        'Check the printed 100 mm line with a ruler. If it is not exactly 100 mm, change the print scale and print again.',
        surface
          ? 'Tape the pages together and hang them on the surface, with the cross on the middle of the lamp and the UP line pointing up. Cut the paper away where the fitting is.'
          : layout.wholeBoard
            ? 'Tape the pages together and lay them on the board, with the drawn edges on the edges of the board and the cross on the middle of the lamp hole.'
            : 'Tape the pages together and lay them on the board, with the cross on the middle of the lamp hole and the UP line pointing straight up.',
        `Push ${surface ? 'a pin' : 'an awl or a pin'} through every corner of every block, and through the short line at its groove. Take the paper off, join the marks with a ${surface ? 'soft ' : ''}pencil and write in the numbers.`,
      ],
      true,
    );
    note('warning', `Do not ${surface ? 'fix' : 'glue'} blocks to the paper. It creeps and lifts.`);
  };
  const string = (): void => {
    heading(3, 'With a string from the lamp');
    bullets(
      [
        surface
          ? 'With the power off and the bulb out, tape stiff card over the fitting. Draw your cross on it, by laying a ruler along the lines that you ran past the fitting, and push a pin through the point where they meet. Tie a thin string that does not stretch to the pin.'
          : 'Take the bulb out. Tape stiff card over the hole and push a pin through it at the exact middle, where the lines of your cross meet. Tie a thin string that does not stretch to the pin.',
        surface
          ? 'Draw the **up line**: from the pin straight to the top of the picture. On a wall use a plumb line. On a ceiling draw it the way you chose as up.'
          : 'Draw the **up line**: from the pin straight to the top edge of the board, at a right angle to it.',
        `Draw a circle of ${mm(circle.radiusMm)} mm radius round the pin with the string. On this circle **1 degree is ${mm(circle.mmPerDegree)} mm** along the line, so a soft tape measure laid along it reads the angle. Start at the up line and go clockwise, as you see it when you ${surface ? 'face the wall or look up at the ceiling' : 'face the board'}. Mark every 10 degrees (every ${mm(10 * circle.mmPerDegree)} mm).`,
        'For each block, find its angle in the table on the circle, pull the string tight over that point, and measure the distance along the string from the pin. Make a dot: the **groove** of the block goes there.',
        "Do the same for the block's **far corner**, the corner farthest from its groove. Two dots fix the block. Write its number between them.",
        ...(surface
          ? [
              'Distances count along the surface. Where the fitting stands out from it, the string slants near the lamp and reads too long: for the blocks close to the fitting, lay a ruler on the surface instead, along the string, and measure from the lines of your cross.',
            ]
          : []),
        'Where two corners look equally far, the plate map (`plate-1.svg` and so on) shows the right one with a ring.',
      ],
      true,
    );
  };
  if (surface) {
    paragraph(
      'Use a string from the middle of the lamp and the table under "Where every block goes". It needs no paper, works at any size, and two dots fix every block.',
    );
    string();
    paper();
  } else {
    paragraph(
      manyPages
        ? `There are two ways. At this size **the string is the practical one**: the paper template is ${String(pages)} pages.`
        : 'There are two ways. Paper is quickest; the string needs no printing.',
    );
    paper();
    string();
  }
  if (surface) {
    step('Fix the blocks');
    bullets([
      'Hold each block up dry first, flat side to the surface, on its own number.',
      '**The groove faces the lamp.** It is the small notch down one wall. The top slopes, so a block that is turned round casts the wrong shadow.',
      'Fix one block at a time, starting next to the lamp and working outward.',
    ]);
    note(
      'warning',
      `**What holds the blocks is your choice, and it carries weight over people's heads.** ${heaviest ? `The heaviest block is number ${String(heaviest.id)}, about ${grams(heaviest.massGrams)}; the table below has the weight of each, and all of them together are about ${grams(metrics.filamentGrams)}. These are estimates: weigh the heaviest once it is printed. ` : ''}Mounting putty, double-sided mounting tape and construction adhesive are examples. Go by what the maker says it holds on your kind of surface, and stay far below it.`,
    );
    bullets([
      'Try the heaviest block first, low down, on the same paint or wallpaper, for a few days. Paint and wallpaper can let go before the adhesive does.',
      'Clean and dry the surface, and hold each block with tape until the adhesive has set.',
      'Put nothing you are not sure of above a bed, a seat or a cot, and pull at every block again after a week.',
      'Keep the blocks off the fitting itself, and the adhesive away from the bulb: it gets warm there.',
    ]);
  } else {
    step('Glue the blocks');
    bullets([
      'Set each block down dry first, flat side to the board, on its own number.',
      '**The groove faces the lamp.** It is the small notch down one wall. The top slopes, so a block that is turned round casts the wrong shadow.',
      'Glue one block at a time, starting next to the lamp and working outward.',
      'Let the glue set with the board lying flat, for as long as its maker says, before you hang the board.',
    ]);
  }
  step('Check the shadow');
  paragraph(
    `Take the pin and the card away, put the bulb back${surface ? ' and the power on' : ''}, make the room dark and switch the lamp on. The shadow should draw the picture. Light between the blocks close to the lamp is normal. A dent in the outline means that a block has moved: find the block in line between the lamp and the dent.`,
  );

  heading(2, 'How exact it must be');
  const enlarged = Math.max(1, Math.round(1 / assembly.clusterSize));
  const byString = stringTolerance(farthest, circle.radiusMm);
  // Half a millimetre a seam, over the seams between the lamp and the farthest page.
  const byPaper = Math.ceil(1 + 0.5 * Math.floor(Math.max(layout.rows, layout.cols) / 2));
  bullets([
    `Height of the light: within ${String(lzTolerance)} mm. This matters most.`,
    `Middle of the ${surface ? 'lamp' : 'lamp hole'}: within 1 mm.`,
    `Blocks: within ${String(byString)} mm with the string, or ${String(byPaper)} mm with paper. That is what each way can give at this size when you read the tape to 1 mm, and it is enough.`,
    `**Take the most care with the outermost blocks**, the ones with no other block between them and the edge of the picture. They draw the outline, and 1 mm there moves the edge of the shadow by about ${String(enlarged)} mm. The blocks nearer the lamp only keep light from coming through between them: a millimetre or two there does not show.`,
    'Every block: the groove toward the lamp.',
    'The 100 mm line on the template, if you use it: within 0.5 mm.',
  ]);

  heading(2, 'Where every block goes');
  const several = maps.length > 1;
  if (several)
    paragraph(
      `The first map shows the whole picture and where the ${String(maps.length - 1)} larger maps after it belong. The "Map" column of the table says which one shows a block.`,
    );
  maps.forEach((sheet, i) => {
    parts.push({
      kind: 'figure',
      svg: mapSvg(sheet),
      caption:
        sheet.part === 0
          ? 'The whole picture. Each number is the map that shows that part larger. Not to scale.'
          : `${several ? `Map ${String(sheet.part)}. ` : ''}Dot: groove. Ring: far corner. Dashed: the up line. Not to scale.`,
      md:
        i === 0
          ? 'The maps are in `guide.html`. The template (`template.svg`) shows every block with its number, a dot at its groove and a ring at its far corner.'
          : '',
    });
  });
  paragraph(
    `Angles are degrees clockwise from the up line, seen facing the ${ground}. Distances are in mm from the middle of the lamp. The same table is in \`placement.csv\` for a spreadsheet.`,
  );
  // One digit more where a tenth of a degree would be a whole millimetre.
  const digits = farthest > 600 ? 2 : 1;
  const byId = new Map(manifest.pieces.map((p) => [p.id, p]));
  parts.push({
    kind: 'table',
    head: [
      'Block',
      'Plate',
      ...(several ? ['Map'] : []),
      'Groove angle',
      'Groove distance',
      'Far corner angle',
      'Far corner distance',
      'Height',
      'Weight',
    ],
    words: [],
    rows: placement.map((r) => {
      const p = byId.get(r.block);
      return [
        `${String(r.block)}${r.point === 'groove' ? '' : ' *'}`,
        String(p?.plate ?? 0),
        ...(several ? [String(mapOf.get(r.block) ?? '')] : []),
        angleText(r.at.angleDeg, digits),
        r.at.distanceMm.toFixed(1),
        angleText(r.farCorner.angleDeg, digits),
        r.farCorner.distanceMm.toFixed(1),
        (p?.maxHeightMm ?? 0).toFixed(1),
        grams(p?.massGrams ?? 0),
      ];
    }),
  });
  if (placement.some((r) => r.point !== 'groove'))
    paragraph('\\* No groove: the first point is the corner nearest the lamp.');

  heading(2, 'What is in the kit');
  parts.push({
    kind: 'table',
    head: ['File', 'What it is'],
    words: [0, 1],
    rows: [
      ['`guide.html`, `guide.md`', 'This guide'],
      ['`gnomon.stl`', 'The gauge for the height of the light'],
      [plateFiles, 'The blocks, ready to slice'],
      [
        plates === 1 ? '`plate-1.svg`' : '`plate-1.svg` and so on',
        'Which block is which on each plate',
      ],
      ['`placement.csv`', 'Where every block goes, as a spreadsheet'],
      [
        '`template.pdf`',
        surface
          ? `Optional: the places of the blocks at full size on ${paperName} pages`
          : `The board at full size on ${paperName} pages`,
      ],
      ['`template.svg`', 'The same on one sheet'],
      ...(manifest.hasProject
        ? [['`project.json`', 'Your picture and settings. Open it in the app to change something']]
        : []),
      ['`assembly.json`', 'Every figure behind the kit, for programs'],
    ],
  });
  return parts;
}

function renderMarkdown(parts: readonly Part[]): string {
  const out: string[] = [];
  for (const p of parts) {
    switch (p.kind) {
      case 'heading':
        out.push(`${'#'.repeat(p.level)} ${p.text}`);
        break;
      case 'paragraph':
        out.push(p.text);
        break;
      case 'note':
        out.push(`> ${p.text}`);
        break;
      case 'list':
        out.push(p.items.map((t, i) => `${p.ordered ? `${String(i + 1)}.` : '-'} ${t}`).join('\n'));
        break;
      case 'table':
        out.push(
          [
            `| ${p.head.join(' | ')} |`,
            `|${p.head.map((_, i) => (p.words.includes(i) ? '---' : '---:')).join('|')}|`,
            ...p.rows.map((r) => `| ${r.join(' | ')} |`),
          ].join('\n'),
        );
        break;
      case 'figure':
        if (p.md !== '') out.push(p.md);
        break;
    }
  }
  return out.join('\n\n') + '\n';
}

/** The only inline markup the guide uses: `**strong**`, `` `file` `` and an escaped star. */
function inlineHtml(text: string): string {
  return escapeXml(text)
    .replace(/&apos;/g, '’')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\\\*/g, '*');
}

/**
 * The app's palette and type scale (src/styles/tokens.css), light only: this
 * page is for paper. Fonts fall back to the system's, since the file must work
 * without a network.
 */
const STYLE = `
:root{color-scheme:light;--page:#f4f3ef;--sheet:#fff;--rule:#e4e1d9;--ink:#1d1f1c;--muted:#5f625c;--fill:#efede7;--info-bg:#e6eefc;--info-ink:#1b3d7a;--warn-bg:#fce6cf;--warn-ink:#7a3a08;--display:"Bricolage Grotesque","Avenir Next","Segoe UI",system-ui,sans-serif;--ui:"Figtree",system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:400 16px/1.5 var(--ui)}
main{max-width:800px;margin:24px auto;padding:32px 40px;background:var(--sheet);border-radius:16px}
h1,h2,h3{font-family:var(--display);line-height:1.2;break-after:avoid}
h1{font-size:28px;margin:0 0 12px}
h2{font-size:20px;margin:32px 0 10px;padding-top:16px;border-top:1px solid var(--rule)}
h3{font-size:17px;margin:20px 0 6px}
p{margin:0 0 10px}
ul,ol{margin:0 0 12px;padding-left:22px}
li{margin:0 0 6px;break-inside:avoid}
code{font:14px ui-monospace,"SF Mono",Menlo,Consolas,monospace;background:var(--fill);border-radius:6px;padding:1px 5px}
.note{margin:0 0 10px;padding:10px 14px;border-radius:12px;break-inside:avoid}
.note.info{background:var(--info-bg);color:var(--info-ink)}
.note.warning{background:var(--warn-bg);color:var(--warn-ink)}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;margin:0 0 14px;font-size:14px;font-variant-numeric:tabular-nums}
thead{display:table-header-group}
th,td{padding:6px 8px;border-bottom:1px solid var(--rule);text-align:right;vertical-align:top}
th{color:var(--muted);font-weight:600}
.word{text-align:left}
tr{break-inside:avoid}
figure{margin:0 0 14px;break-inside:avoid}
figure svg{display:block;width:100%}
figcaption{color:var(--muted);font-size:13px;margin-top:6px}
@media (max-width:640px){main{margin:0;padding:20px 16px;border-radius:0}}
@page{margin:15mm}
@media print{body{background:none;font-size:11pt}main{max-width:none;margin:0;padding:0}.note{border:1px solid currentColor}.scroll{overflow:visible}}
`.trim();

function renderHtml(parts: readonly Part[], title: string): string {
  const cell = (tag: 'td' | 'th', words: readonly number[], text: string, i: number): string =>
    `<${tag}${tag === 'th' ? ' scope="col"' : ''}${words.includes(i) ? ' class="word"' : ''}>${inlineHtml(text)}</${tag}>`;
  const body = parts.map((p): string => {
    switch (p.kind) {
      case 'heading':
        return `<h${String(p.level)}>${inlineHtml(p.text)}</h${String(p.level)}>`;
      case 'paragraph':
        return `<p>${inlineHtml(p.text)}</p>`;
      case 'note':
        return `<p class="note ${p.tone}">${inlineHtml(p.text)}</p>`;
      case 'list': {
        const tag = p.ordered ? 'ol' : 'ul';
        return `<${tag}>\n${p.items.map((t) => `<li>${inlineHtml(t)}</li>`).join('\n')}\n</${tag}>`;
      }
      case 'table':
        return [
          '<div class="scroll"><table>',
          `<thead><tr>${p.head.map((t, i) => cell('th', p.words, t, i)).join('')}</tr></thead>`,
          '<tbody>',
          ...p.rows.map((r) => `<tr>${r.map((t, i) => cell('td', p.words, t, i)).join('')}</tr>`),
          '</tbody></table></div>',
        ].join('\n');
      case 'figure':
        return `<figure>${p.svg}<figcaption>${inlineHtml(p.caption)}</figcaption></figure>`;
    }
  });
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeXml(title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    ...body,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export interface Guide {
  readonly html: string;
  readonly markdown: string;
}

export function guide(input: GuideInput): Guide {
  const parts = buildGuide(input);
  return {
    html: renderHtml(parts, 'Build your shadow picture'),
    markdown: renderMarkdown(parts),
  };
}
