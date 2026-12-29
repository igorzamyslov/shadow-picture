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
import { type CentreRing, type MeasuringParts } from '../core/centreRing';
import { MIDDLE_ZERO_MM } from '../core/gauge';
import { binAngle } from '../core/profile';
import { type Part, renderHtml, renderMarkdown, writer } from './document';
import { gaugeFigure, readTheGlow, readTheSpots, readingSteps, whichWay } from './gaugeSheet';
import { type KitManifest } from './manifest';
import { GAUGE_FILE, ringFiles } from './measuring';
import {
  type BlockPlacement,
  type PolarPosition,
  angleText,
  markingCircle,
  measuredWithRing,
} from './placement';
import { type MapBlock, type MapSheet, mapSheets } from './maps';
import {
  type Placed,
  type PlacedContext,
  fileRows,
  isBase,
  noPlacingWords,
  placeSteps,
  printStep,
  toleranceWords,
} from './placing/guideText';
import { type KitProblem } from './problems';
import { fmt } from './svg';
import { MANY_PAGES, PAPER_NAMES, type TileLayout } from './tiles';

export interface GuideInput {
  readonly assembly: Assembly;
  readonly manifest: KitManifest;
  readonly placement: readonly BlockPlacement[];
  readonly problems: readonly KitProblem[];
  readonly layout: TileLayout;
  readonly blocks: readonly MapBlock[];
  readonly measuring: MeasuringParts;
  /** The base or the stencils; null when the blocks are placed by hand. */
  readonly placed?: Placed | null;
}

const sentence = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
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
  const { asked, no } = manifest.placing;
  if (no && asked !== 'paper') out.push(noPlacingWords(asked, no));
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

/** Why the light is measured by hand. */
const NO_GAUGE = {
  'too-high': 'for a light this high a tape measure is as exact.',
  'too-low': 'this light is too close to the surface for one.',
  'too-far': 'beside so wide a fitting it cannot stand close enough to the light.',
  bed: 'it would not fit your printer.',
  'print-height': 'it would not fit your printer.',
} as const;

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

/** How wide and how high the shadow comes out, mm: the check that needs one tape measure. */
function shadowSize({ profile }: Assembly): { width: number; height: number } {
  let [left, right, down, up] = [0, 0, 0, 0];
  profile.runs.forEach((runs, i) => {
    const far = runs.at(-1)?.b ?? 0;
    const a = binAngle(profile.bins, i);
    left = Math.min(left, far * Math.cos(a));
    right = Math.max(right, far * Math.cos(a));
    down = Math.min(down, far * Math.sin(a));
    up = Math.max(up, far * Math.sin(a));
  });
  return { width: right - left, height: up - down };
}

function buildGuide(input: GuideInput): Part[] {
  const { assembly, manifest, placement, layout, measuring } = input;
  const { scene, metrics } = assembly;
  const { board, lamp } = scene;
  const surface = manifest.mounting === 'surface';
  /** What the blocks are fixed to, in a sentence. */
  const ground = surface ? 'surface' : 'board';
  const w = writer();
  const { parts, heading, paragraph, bullets, note } = w;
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
  const plan = measuring.gauge.ok ? measuring.gauge.plan : null;
  const { ring } = measuring;
  const joints = ring?.joints.length ?? 0;
  const ringParts = joints === 2 ? 'two halves' : `${String(joints)} parts`;
  const plates = manifest.plates;
  const plateFiles =
    plates === 1 ? '`plate-1.stl`' : `\`plate-1.stl\` to \`plate-${String(plates)}.stl\``;
  const placed = input.placed ?? null;
  const onBase = placed !== null && isBase(placed);
  const inBatches = plates > MANY_PLATES && placed === null;
  const pages = layout.pageCount;
  const manyPages = pages > MANY_PAGES;
  const { room, farthest } = reach(input);
  const context: PlacedContext | null = placed && {
    ...placed,
    surface,
    ring: ring !== null,
    farthestMm: farthest,
    linesDrawn: !surface,
  };
  // The circle has to pass well outside the ring's corners, for a direction to be read off it.
  const circle = markingCircle(room, farthest, ring ? ring.halfMm * Math.SQRT2 + 30 : 0);
  /** What to measure for a point: from the middle or, with the ring, from its rim or in from the circle. */
  const marked = (at: PolarPosition): { mm: number; inward: boolean } => {
    if (!ring) return { mm: at.distanceMm, inward: false };
    const { mm: far, from } = measuredWithRing(at, ring, circle.radiusMm);
    return { mm: far, inward: from === 'circle' };
  };
  const distance = (at: PolarPosition): string => {
    const m = marked(at);
    return `${m.mm.toFixed(1)}${m.inward ? ' †' : ''}`;
  };
  // Under the ring a dot takes a line drawn for it: with most of them there, paper is less work.
  const covered = placement.flatMap((p) => [p.at, p.farCorner]).filter((at) => marked(at).inward);
  const paperFirst = ring !== null && !manyPages && covered.length > placement.length;
  const underRing = covered.length > 0;
  const heaviest = manifest.pieces.reduce<KitManifest['pieces'][number] | null>(
    (most, p) => (most === null || p.massGrams > most.massGrams ? p : most),
    null,
  );
  const heaviestWords = (block: KitManifest['pieces'][number]): string => {
    const all = `all of them together are about ${grams(metrics.filamentGrams + (onBase ? manifest.placing.grams : 0))}.`;
    if (!onBase)
      return `The heaviest block is number ${String(block.id)}, about ${grams(block.massGrams)}; the table below has the weight of each, and ${all}`;
    const bySection = Array.from({ length: plates }, (_, i) =>
      manifest.pieces.reduce((sum, p) => sum + (p.plate === i + 1 ? p.massGrams : 0), 0),
    );
    const most = Math.max(...bySection);
    return plates === 1
      ? `The base with its blocks is about ${grams(most + manifest.placing.grams)}.`
      : `A section of the base comes down as one: the heaviest is number ${String(bySection.indexOf(most) + 1)}, about ${grams(most)}, and ${all}`;
  };
  const maps = placementMaps(input);
  const mapOf = new Map(maps.flatMap((s) => s.ids.map((id) => [id, s.part] as const)));
  const farCornerWords = `Where two corners look equally far, ${onBase ? 'the map under "Where every block goes"' : 'the plate map (`plate-1.svg` and so on)'} shows the right one with a small circle.`;
  const paperName = PAPER_NAMES[layout.paper];
  const filament = `about ${grams(metrics.filamentGrams + manifest.placing.grams)} of filament`;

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
        `${placed ? (onBase ? `${count(plates, 'plate')} with the base and the blocks on it,` : `${count(plates, 'plate')} of blocks and ${count(plates, 'stencil')},`) : count(plates, 'plate')} for a ${mm(manifest.bed.width)} × ${mm(manifest.bed.depth)} mm bed, ${filament}`,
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
      `**Something to fix the blocks with** that suits your surface and the filament: see "${onBase ? 'Fix the base' : placed ? 'Fix the blocks through it' : 'Fix the blocks'}" before you buy it.`,
      `**A tape measure, a ruler, thin string that does not stretch, a soft pencil, tape that comes off your surface cleanly**${ring ? '' : ', **a pin and stiff card**'} and, for a wall, a spirit level.`,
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
  if (plan || ring) {
    const what = plan ? (ring ? 'the gauge and the ring' : 'the gauge') : 'the ring';
    const files = [...(plan ? [GAUGE_FILE] : []), ...(ring ? ringFiles(ring) : [])].map(
      (f) => `\`${f}\``,
    );
    step(`Print ${what}`);
    paragraph(
      [
        `Print ${files.length > 1 ? `${files.slice(0, -1).join(', ')} and ${files.at(-1) ?? ''}` : (files[0] ?? '')}, and nothing else yet: flat side down, no supports, 0.2 mm layers.`,
        ...(plan
          ? [
              'The gauge shows how high your light really is and how wide it glows. The numbers are easiest to read in a light filament that lets no light through.',
            ]
          : []),
        ...(ring
          ? [
              'The ring goes round the lamp fitting, lamp and all, and stands in for the middle of the lamp, which you cannot reach.',
            ]
          : []),
        'The blocks are cut for one exact height, so blocks printed too early may be wasted.',
      ].join(' '),
    );
  }
  if (surface) {
    const edge = manifest.lampHole.diameterMm / 2;
    const beyond = (v: number): string => wholeMm(Math.max(0, v - edge));
    const up = `Choose which way is **up** in the picture. On a wall that is up; on a ceiling, take the way you face when you look at it most. Seen like that, the picture reaches about ${beyond(board.width / 2 + lamp.x)} mm to the left of the fitting, ${beyond(board.width / 2 - lamp.x)} mm to the right, ${beyond(board.height / 2 - lamp.y)} mm up and ${beyond(board.height / 2 + lamp.y)} mm down. Check that there is room.`;
    if (ring) {
      step('Put the ring round the lamp');
      bullets(
        [
          up,
          `With the lamp off and cool, lay the ${ringParts} flat on the surface round the fitting, so that they close to a square${joints === 2 ? '' : ': in the order of their file names they go round clockwise, and the numbers on them rise'}. The arrow points up. On a wall, hold a spirit level along one side.`,
          plan
            ? `Tape the ${ringParts} to each other, and the ring lightly to the surface. Its place need not be exact yet: the light itself will show it.`
            : `Tape the ${ringParts} to each other. Shift the ring until the gap between it and the fitting is the same all round, then tape it down firmly. It stays there until every block is marked.`,
        ],
        true,
      );
    } else if (!plan) {
      step('Mark the middle of the lamp');
      bullets(
        [
          '**Switch the power off at the fuse box** before you work at the fitting, and take the bulb out.',
          'Lay a ruler or a tight string across the widest part of the fitting, and mark where it passes the edge on both sides. Do the same at a right angle to it.',
          'Join the marks to a cross whose lines run well past the fitting on all four sides.',
          up,
        ],
        true,
      );
    } else {
      step('Choose which way is up');
      paragraph(up);
    }
  } else {
    step('Cut the lamp hole');
    paragraph(
      `Mark the middle of the hole ${holeLeft} mm from the left edge of the board and ${holeBottom} mm from the bottom edge. ${placed ? 'Draw two thin lines through it, one straight up and down and one straight across, from edge to edge of the board: the blocks are set by them later.' : 'Draw a cross through it that runs well past the hole, so that you can find the middle again later.'} Cut the hole ${hole} mm wide. Fit the holder from behind and put the bulb in, so that the middle of its glowing part is about ${mm(lz)} mm above the board.`,
    );
  }
  if (plan) {
    step('Measure the light');
    if (ring) {
      bullets(
        [
          whichWay(plan.way),
          'Push the notch in the edge of the gauge over the tab in the middle of one side of the ring, the upright plate toward the lamp, and hold or tape the gauge flat to the surface.',
          'Switch the lamp on and make the room dim, not dark: you have to see the numbers. Do not touch the bulb, it is hot. **Lines of three light spots** fall on the flat plate, one spot through each window.',
          'Take the line farthest from the wall with all three spots on the scales, and compare its left and its right spot. If they do not read the same, push the ring, gauge and all, toward the side that reads **less**, by about half the difference. Go on until they agree within 1 mm.',
          'Do the same on a side of the ring next to that one, then check the first side once more. Now the middle of the ring is right behind the light. **Tape the ring down firmly. It stays there until every block is marked.**',
          readTheSpots(),
          readTheGlow(),
        ],
        true,
      );
    } else {
      bullets(
        [
          ...readingSteps(manifest.mounting, plan.way),
          ...(surface
            ? [
                `The gauge also finds the middle of the lamp. Turn it until the left and the right spot of a line agree within 1 mm, and mark the surface at its middle: at the notch, and at the far end of the line ${String(plan.way.plus + MIDDLE_ZERO_MM)} on the middle scale. Take the gauge away and draw a line through both marks. Do it again from a side at about a right angle.`,
                'The two lines meet right behind the light. Run both well past the fitting on all four sides.',
              ]
            : []),
        ],
        true,
      );
    }
    parts.push(gaugeFigure(plan, lz));
    step('Check the height in the app');
    paragraph(
      `${sentence(openKit)}, open "Measure your lamp" and type the numbers. It says how high the light is, how wide it glows, and which window to cover with a pencil to check that you read the right line. **If the height is ${mm(lz)} mm, within ${String(lzTolerance)} mm, go on to the next step.** If not, move the lamp by the difference and read the gauge again, or keep the lamp where it is and press "Use these". Then download the kit again and use the new one from here on.${ring ? ` The ring can stay if the new guide also has one ${mm(2 * ring.halfMm)} mm wide.` : ''}`,
    );
  } else {
    step('Measure the light');
    paragraph(
      `${surface ? 'With the lamp off and cool, measure' : 'With the bulb in place and the lamp off, measure'} from the ${ground} straight out to the middle of the glowing part inside the bulb, not to the end of the glass. It should be ${mm(lz)} mm, within ${String(lzTolerance)} mm. (There is no printed gauge in this kit: ${NO_GAUGE[measuring.gauge.ok ? 'bed' : measuring.gauge.why]})`,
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
      `**Mark every block first**, before you fix any. The ${ring ? 'tape' : 'string'} has to lie flat on its way from the lamp, and a block in its path is in the way.`,
      '**Print plate 1 alone** and fix it. It shows whether the blocks fit their marks, whether the filament keeps the light out and whether they hold, while there is little to do again.',
      `**Then go on in batches of about ${String(BATCH_PLATES)} plates**: print them, number the blocks, fix them, and only then print the next. The "Plate" column of the table says which blocks are due, and \`placement.csv\` can be sorted by it.`,
      '**In each batch start nearest the lamp and work outward**, so that you never reach over blocks that are still setting.',
      '**Light the lamp after each batch.** Every shadow must stay inside the picture. One that sticks out belongs to a block in the wrong place, and it is easiest to find among the few new ones.',
    ]);
  }
  step(onBase ? 'Print the base and the blocks' : 'Print the blocks');
  if (context) printStep(w, context);
  else
    paragraph(
      `Print ${plateFiles} as ${plates === 1 ? 'it is' : 'they are'}: flat side down, no supports, 3 walls or more, 15 % infill, 0.2 mm layers. ${plates === 1 ? '`plate-1.svg` shows' : 'The matching `plate-1.svg`, `plate-2.svg` and so on show'} the number of every block. **Write the number under each block as it comes off the bed.** Without it they are hard to tell apart.`,
    );
  const paper = (): void => {
    heading(3, 'With paper');
    if (surface && !paperFirst) {
      paragraph(
        `\`template.pdf\` is optional. It shows the same places at full size on ${count(pages, 'page')} of ${paperName} that you tape together${manyPages ? ', which is a lot of paper to keep true: at this size a tape measure is easier and more exact' : ', which is quick for a small picture on a wall'}.`,
      );
    }
    bullets(
      [
        `Print \`template.pdf\` on ${paperName} paper at 100 % (actual size): ${count(pages, 'page')}. Its first page shows how the others go together. (\`template.svg\` is the same on one sheet, for a copy shop.)`,
        'Check the printed 100 mm line with a ruler. If it is not exactly 100 mm, change the print scale and print again.',
        surface
          ? ring
            ? 'Tape the pages together and cut out the dashed square round the lamp. Keep what you cut out. Pass the paper over the lamp, so that the ring sits in the opening, and hang it with the UP line on the side with the arrow. Then take the ring off and tape the square back in its place, with the middle cut away for the fitting.'
            : 'Tape the pages together and hang them on the surface, with the cross on the middle of the lamp and the UP line pointing up. Cut the paper away where the fitting is.'
          : layout.wholeBoard
            ? 'Tape the pages together and lay them on the board, with the drawn edges on the edges of the board and the cross on the middle of the lamp hole.'
            : 'Tape the pages together and lay them on the board, with the cross on the middle of the lamp hole and the UP line pointing straight up.',
        `Push ${surface ? 'a pin' : 'an awl or a pin'} through every corner of every block, and through the short line at its groove. Take the paper off, join the marks with a ${surface ? 'soft ' : ''}pencil and write in the numbers.`,
      ],
      true,
    );
    note('warning', `Do not ${surface ? 'fix' : 'glue'} blocks to the paper. It creeps and lifts.`);
  };
  const withRing = (r: CentreRing): void => {
    heading(3, 'With a tape measure from the ring');
    bullets(
      [
        'Leave the ring where it is and switch the lamp off.',
        `**Draw a circle round the lamp.** Lay a loop of thin string round the raised edge of the ring and put the pencil in it, so that the pencil is ${mm(circle.radiusMm - r.rimMm)} mm from that edge when the loop is tight. Keep it tight and draw all the way round.`,
        'Mark **up** on the circle: the point that is equally far from the two upper corners of the ring.',
        `On this circle **1 degree is ${mm(circle.mmPerDegree)} mm** along the line, so a soft tape measure laid along it reads the angle. Start at the up mark and go clockwise, as you see it when you face the wall or look up at the ceiling. Mark every 10 degrees (every ${mm(10 * circle.mmPerDegree)} mm).`,
        'For each block, find its angle in the table. Push the end of the tape against the outside of the raised edge at that angle (the ring has a line every 5 degrees), lay it over the same angle on the circle, and make a dot at the distance in the table. The **groove** of the block goes there.',
        "Do the same for the block's **far corner**, the corner farthest from its groove. Two dots fix the block. Write its number between them.",
        ...(underRing
          ? [
              '**Distances with a † are for dots under the ring.** Draw a line from the circle to the ring at their angle. When all other dots are done, take the ring off, draw the lines on toward the lamp, and measure these distances along them **from the circle inward**.',
            ]
          : []),
        farCornerWords,
      ],
      true,
    );
  };
  const string = (): void => {
    heading(3, 'With a string from the lamp');
    bullets(
      [
        surface
          ? 'With the power off at the fuse box and the bulb out, tape stiff card over the fitting. Draw your two lines on it, by laying a ruler along the ends that run past the fitting, and push a pin through the point where they meet. Tie a thin string that does not stretch to the pin.'
          : 'Take the bulb out. Tape stiff card over the hole and push a pin through it at the exact middle, where the lines of your cross meet. Tie a thin string that does not stretch to the pin.',
        surface
          ? 'Draw the **up line**: from the pin straight to the top of the picture. On a wall use a spirit level. On a ceiling draw it the way you chose as up.'
          : 'Draw the **up line**: from the pin straight to the top edge of the board, at a right angle to it.',
        `Draw a circle of ${mm(circle.radiusMm)} mm radius round the pin with the string. On this circle **1 degree is ${mm(circle.mmPerDegree)} mm** along the line, so a soft tape measure laid along it reads the angle. Start at the up line and go clockwise, as you see it when you ${surface ? 'face the wall or look up at the ceiling' : 'face the board'}. Mark every 10 degrees (every ${mm(10 * circle.mmPerDegree)} mm).`,
        'For each block, find its angle in the table on the circle, pull the string tight over that point, and measure the distance along the string from the pin. Make a dot: the **groove** of the block goes there.',
        "Do the same for the block's **far corner**, the corner farthest from its groove. Two dots fix the block. Write its number between them.",
        ...(surface
          ? [
              'Distances count along the surface. Where the fitting stands out from it, the string slants near the lamp and reads too long: for the blocks close to the fitting, lay a ruler on the surface instead, along the string, and measure from your two lines.',
            ]
          : []),
        farCornerWords,
      ],
      true,
    );
  };
  const markByHand = (): void => {
    if (!surface) {
      paragraph(
        manyPages
          ? `There are two ways. At this size **the string is the practical one**: the paper template is ${String(pages)} pages.`
          : 'There are two ways. Paper is quickest; the string needs no printing.',
      );
      paper();
      string();
    } else if (paperFirst) {
      paragraph(
        `Use the paper template: most blocks of this picture stand where the ring is now, and paper shows them all at once, on ${count(pages, 'page')}. The other way needs no printing.`,
      );
      paper();
      withRing(ring);
    } else {
      paragraph(
        `Use ${ring ? 'the ring' : 'a string from the middle of the lamp'} and the table under "Where every block goes". It needs no paper, works at any size, and two dots fix every block.`,
      );
      if (ring) withRing(ring);
      else string();
      paper();
    }
  };
  if (context) placeSteps(w, step, context);
  else {
    step('Mark where the blocks go');
    markByHand();
  }
  if (surface) {
    if (!placed) step('Fix the blocks');
    if (!placed)
      bullets([
        ...(ring ? ['Take the ring off, once every block is marked.'] : []),
        'Hold each block up dry first, flat side to the surface, on its own number.',
        '**The groove faces the lamp.** It is the small notch down one wall. The top slopes, so a block that is turned round casts the wrong shadow.',
        'Fix one block at a time, starting next to the lamp and working outward.',
      ]);
    note(
      'warning',
      `**What holds the blocks is your choice, and it carries weight over people's heads.** ${heaviest ? `${heaviestWords(heaviest)} These are estimates: weigh the heaviest once it is printed. ` : ''}Mounting putty, double-sided mounting tape and construction adhesive are examples. Go by what the maker says it holds on your kind of surface, and stay far below it.`,
    );
    bullets([
      'Try the heaviest block first, low down, on the same paint or wallpaper, for a few days. Paint and wallpaper can let go before the adhesive does.',
      `Clean and dry the surface, and hold ${onBase ? 'each section of the base' : 'each block'} with tape until the adhesive has set.`,
      'Put nothing you are not sure of above a bed, a seat or a cot, and pull at every block again after a week.',
      'Keep the blocks off the fitting itself, and the adhesive away from the bulb: it gets warm there.',
    ]);
  } else if (!placed) {
    step('Glue the blocks');
    bullets([
      'Set each block down dry first, flat side to the board, on its own number.',
      '**The groove faces the lamp.** It is the small notch down one wall. The top slopes, so a block that is turned round casts the wrong shadow.',
      'Glue one block at a time, starting next to the lamp and working outward.',
      'Let the glue set with the board lying flat, for as long as its maker says, before you hang the board.',
    ]);
  }
  step('Check the shadow');
  const shadow = shadowSize(assembly);
  const lampBack = placed
    ? surface
      ? 'Put the bulb back. '
      : ''
    : ring
      ? ''
      : `Take the pin and the card away, put the bulb back${surface ? ' and the power on' : ''}. `;
  paragraph(
    `${lampBack}Make the room dark and switch the lamp on. The shadow should draw the picture, about **${wholeMm(shadow.width)} mm wide and ${wholeMm(shadow.height)} mm high**. Its edge is sharpest close to the lamp and softer far out: measure to the middle of the soft edge. Light between the blocks close to the lamp is normal.`,
  );
  paragraph('If something is off, look at the whole outline first, then at single blocks:');
  bullets([
    '**Too big all round:** the light is too low. Move it away from the ' +
      ground +
      ' a little. **Too small all round:** move it closer. Do this before you touch a block.',
    '**Too far out on one side and short on the other:** the light is not over the middle. Shift or straighten the bulb toward the side where the shadow reaches too far.',
    '**One dent or one bump:** a block has moved. It is the one in line between the lamp and that place.',
    '**Soft everywhere:** the bulb glows too wide. Take one with a smaller glowing part.',
  ]);

  if (placed) {
    heading(2, 'Place blocks by hand');
    paragraph(
      `You need this only when ${onBase ? 'a section of the base' : 'a stencil'} broke, does not fit, or stands too far from the others. It works for every block.${surface && ring ? ' It needs the ring round the lamp: put it back first if it is off, with its sides along the tape.' : ''}`,
    );
    markByHand();
    paragraph(
      'Then set each block on its own number, flat side down, **the groove toward the lamp**.',
    );
  }

  heading(2, 'How exact it must be');
  const enlarged = Math.max(1, Math.round(1 / assembly.clusterSize));
  // With the ring the tape turns about its rim, not about the middle.
  const start = ring?.rimMm ?? 0;
  const byString = stringTolerance(farthest - start, circle.radiusMm - start);
  // Half a millimetre a seam, over the seams between the lamp and the farthest page.
  const byPaper = Math.ceil(1 + 0.5 * Math.floor(Math.max(layout.rows, layout.cols) / 2));
  bullets([
    `Height of the light: within ${String(lzTolerance)} mm. This matters most.`,
    ring && plan
      ? 'Middle of the ring: the left and the right spot within 1 mm of each other, on two sides.'
      : `Middle of the ${surface ? 'lamp' : 'lamp hole'}: within 1 mm.`,
    ...(placed ? [toleranceWords(placed)] : []),
    `${placed ? 'Placed by hand' : 'Blocks'}: within ${String(byString)} mm with the ${ring ? 'ring' : 'string'}, or ${String(byPaper)} mm with paper. That is what each way can give at this size when you read the tape to 1 mm, and it is enough.`,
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
          : `${several ? `Map ${String(sheet.part)}. ` : ''}Dot: groove. Circle: far corner. Dashed: the up line. Not to scale.`,
      md:
        i === 0
          ? 'The maps are in `guide.html`. The template (`template.svg`) shows every block with its number, a dot at its groove and a small circle at its far corner.'
          : '',
    });
  });
  paragraph(
    `Angles are degrees clockwise from the up line, seen facing the ${ground}. Distances are in mm from ${ring ? 'the outside of the raised edge of the ring' : 'the middle of the lamp'}${underRing ? '; those with a † are measured inward from the circle, for dots under the ring' : ''}. The same table is in \`placement.csv\` for a spreadsheet.`,
  );
  // One digit more where a tenth of a degree would be a whole millimetre.
  const digits = farthest > 600 ? 2 : 1;
  const byId = new Map(manifest.pieces.map((p) => [p.id, p]));
  parts.push({
    kind: 'table',
    head: [
      'Block',
      onBase ? 'Section' : 'Plate',
      ...(several ? ['Map'] : []),
      'Groove angle',
      ring ? 'Groove, from the ring' : 'Groove distance',
      'Far corner angle',
      ring ? 'Far corner, from the ring' : 'Far corner distance',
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
        distance(r.at),
        angleText(r.farCorner.angleDeg, digits),
        distance(r.farCorner),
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
      ...(plan ? [[`\`${GAUGE_FILE}\``, 'The gauge that measures the lamp']] : []),
      ...(ring
        ? [
            [
              ringFiles(ring)
                .map((f) => `\`${f}\``)
                .join(', '),
              `The ${ringParts} of the ring round the lamp, ${mm(2 * ring.halfMm)} mm wide`,
            ],
          ]
        : []),
      ...(placed ? fileRows(placed) : []),
      ...(onBase
        ? []
        : [
            [plateFiles, 'The blocks, ready to slice'],
            [
              plates === 1 ? '`plate-1.svg`' : '`plate-1.svg` and so on',
              'Which block is which on each plate',
            ],
          ]),
      ['`placement.csv`', 'Where every block goes, as a spreadsheet'],
      [
        '`template.pdf`',
        surface
          ? `${paperFirst ? 'The' : 'Optional: the'} places of the blocks at full size on ${paperName} pages`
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
