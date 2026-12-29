/**
 * How to read the lamp gauge: the drawings and the steps, shared by the kit's
 * guide and by the one-page sheet that comes with the gauge on its own. Nothing
 * here asks for the middle of the lamp or for a distance from it.
 */

import {
  BASE_DEPTH_MM,
  GAUGE_REACH_MM,
  GAUGE_WIDTH_MM,
  type GaugeLine,
  type GaugePlan,
  type GaugeWay,
  LOW,
  MIDDLE_WINDOW_MM,
  TALL,
  TALL_FROM_MM,
  WALL_HEIGHT_MM,
  spotFactor,
} from '../core/gauge';
import { renderHtml, writer } from './document';
import { openings, scaleMarks, scaleNumbers } from './gaugePart';
import { GAUGE_FILE } from './measuring';
import { fmt } from './svg';
import { type Mounting } from './template';

const FONT = 'font-family="Helvetica, Arial, sans-serif"';
const LIGHT = 'fill="#ffe9a8" stroke="#c2620f"';
/** The glow the drawings show, mm. */
const DRAWN_GLOW_MM = 8;

/** What the sheet draws: a usual light, close by. */
const SAMPLE = { heightMm: 62, distanceMm: 42 } as const;
function samplePlan(): GaugePlan {
  const line = LOW.lines[2];
  if (!line) throw new Error('the low way has five lines');
  return { way: LOW, line, distanceMm: SAMPLE.distanceMm };
}

interface DrawnSpot {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
}

/** The spots of one line where this light throws them. */
function lineSpots(line: GaugeLine, light: number, distance: number): DrawnSpot[] {
  const m = light / (light - line.highMm);
  const y = (m - 1) * distance;
  const ry = Math.max(1.6, ((line.windowMm / 2 + 1.5) * m * distance) / (light - line.highMm));
  const f = spotFactor(line, light);
  return [-line.leftMm, line.asideMm, line.rightMm].map((x) => ({
    x: x * f,
    y,
    rx: (m * MIDDLE_WINDOW_MM + (m - 1) * DRAWN_GLOW_MM) / 2,
    ry,
  }));
}

/** The gauge from above with its lines of light, and the places to read. */
export function gaugeSvg({ way, line, distanceMm }: GaugePlan, heightMm: number): string {
  const light = heightMm - way.liftMm;
  const W = GAUGE_WIDTH_MM / 2;
  const depth = way === LOW ? BASE_DEPTH_MM : WALL_HEIGHT_MM;
  const top = 18;
  const X = (x: number): string => fmt(W + 4 + x);
  const Y = (y: number): string => fmt(top + y);
  const h = top + depth + 26;
  const on = ({ x, y, rx, ry }: DrawnSpot): boolean =>
    Math.abs(x) + rx <= W && y + ry <= way.scaleTo && y > 3;
  const lines = way.lines
    .filter((l) => light > 1.3 * l.highMm)
    .map((l) => ({ l, spots: lineSpots(l, light, distanceMm) }));
  const spot = ({ x, y, rx, ry }: DrawnSpot, faint: boolean): string =>
    `<ellipse cx="${X(x)}" cy="${Y(y)}" rx="${fmt(rx)}" ry="${fmt(ry)}" ${LIGHT} stroke-width="0.4"${faint ? ' opacity="0.45"' : ''}/>`;
  const read = lineSpots(line, light, distanceMm);
  const [left, middle, right] = read;
  // The farthest on the middle scale, whatever line it is in.
  const glow = lines
    .map(({ l, spots }) => ({ l, at: spots[1] }))
    .filter(({ at }) => at && on(at) && Math.abs(at.x) + at.rx < 40)
    .at(-1)?.at;
  if (!left || !middle || !right || !glow) return '';
  const row = depth + 12;
  const below = depth + 22;
  const [glowFrom, glowTo] = [glow.x - glow.rx, glow.x + glow.rx];
  // No line to a name may cross another name: the glow's go below the spots' and beside them,
  // or, where the middle spot lies between its ends, the middle spot's name goes below theirs.
  const same = middle.x > glowFrom && middle.x < glowTo;
  const lead = (x: number, y: number, to: number): string =>
    `<path d="M${X(x)} ${Y(y)} V${Y(to - 4.6)}" stroke="#2f5bb8" stroke-width="0.5"/>`;
  const says = (
    x: number,
    y: number,
    t: string,
    anchor: 'start' | 'middle' | 'end' = 'middle',
  ): string => {
    const over = { start: -3, middle: 0, end: 3 }[anchor];
    return `<text x="${X(x + over)}" y="${Y(y)}" text-anchor="${anchor}" fill="#1b3d7a">${t}</text>`;
  };
  const holes = openings(way === LOW ? TALL : LOW).map(({ near: { from, to } }) => ({
    x: -to.x,
    y: from.y,
    w: to.x - from.x,
    h: to.y - from.y,
  }));
  const label = `The gauge from above, standing the ${way.name} way, with lines of light spots on its scales and the places to read`;
  return [
    `<svg viewBox="0 0 ${fmt(2 * W + 8)} ${fmt(h)}" role="img" aria-label="${label}" ${FONT} font-size="5" fill="#1d1f1c">`,
    `<circle cx="${X(0)}" cy="7" r="5" fill="#fce6cf" stroke="#c2620f" stroke-width="0.8"/>`,
    `<text x="${X(8)}" y="9">lamp</text>`,
    `<rect x="${X(-W)}" y="${Y(0)}" width="${fmt(2 * W)}" height="${fmt(depth)}" fill="#ece7db"/>`,
    ...scaleMarks(way).flatMap((m) =>
      m.runs.map(
        ([from, to]) =>
          `<line x1="${X(m.x)}" y1="${Y(from)}" x2="${X(m.x)}" y2="${Y(to)}" stroke="#8d897c" stroke-width="${m.ten ? '0.6' : '0.2'}"/>`,
      ),
    ),
    ...holes.map(
      (o) =>
        `<rect x="${X(o.x)}" y="${Y(o.y)}" width="${fmt(o.w)}" height="${fmt(o.h)}" fill="#ffffff" stroke="#8d897c" stroke-width="0.3"/>`,
    ),
    ...lines.flatMap(({ l, spots }) => spots.filter(on).map((s) => spot(s, l !== line))),
    ...scaleNumbers(way).map(
      (n) =>
        `<text x="${X(n.x)}" y="${Y(n.at + 2)}" text-anchor="middle" font-weight="bold">${String(n.value)}</text>`,
    ),
    `<rect x="${X(-W)}" y="${Y(-1.6)}" width="${fmt(2 * W)}" height="2.4" fill="#5f625c"/>`,
    `<path d="M${X(left.x)} ${Y(left.y)} H${X(right.x)}" stroke="#2f5bb8" stroke-width="0.4" stroke-dasharray="2 1.5"/>`,
    lead(left.x, left.y, row),
    lead(middle.x, middle.y, same ? below : row),
    lead(right.x, right.y, row),
    lead(glowFrom, glow.y, same ? row : below),
    lead(glowTo, glow.y, same ? row : below),
    says(left.x, row, 'Left spot'),
    same
      ? says(middle.x, below, 'Middle spot')
      : says(middle.x, row, 'Middle spot', glow.x < middle.x ? 'start' : 'end'),
    says(right.x, row, 'Right spot'),
    says(glowFrom, same ? row : below, 'Glow from', 'end'),
    says(glowTo, same ? row : below, 'Glow to', 'start'),
    '</svg>',
  ].join('');
}

/** The two ways to stand the gauge, from the side. */
export function waysSvg(): string {
  const ground = 104;
  const panel = (x: number, way: GaugeWay, lamp: number, title: string): string => {
    const [flat, up] =
      way === LOW ? [BASE_DEPTH_MM, WALL_HEIGHT_MM] : [WALL_HEIGHT_MM, BASE_DEPTH_MM];
    const wall = x + 48;
    // A line whose light lands on the plate from where the lamp is drawn.
    const line = way.lines.at(way === LOW ? -1 : 0)?.highMm ?? 0;
    const lands = ((wall - x - 14) * line) / (lamp - line);
    return [
      `<line x1="${fmt(x)}" y1="${String(ground)}" x2="${fmt(x + 142)}" y2="${String(ground)}" stroke="#8d897c" stroke-width="1"/>`,
      `<path d="M${fmt(x + 14)} ${fmt(ground - lamp)} L${fmt(wall + lands)} ${fmt(ground - 2)}" stroke="#c2620f" stroke-width="0.6" stroke-dasharray="3 2"/>`,
      `<circle cx="${fmt(x + 14)}" cy="${fmt(ground - lamp)}" r="5" fill="#fce6cf" stroke="#c2620f" stroke-width="0.8"/>`,
      `<path d="M${fmt(wall)} ${fmt(ground - up)} V${fmt(ground - 1.2)} H${fmt(wall + flat)}" fill="none" stroke="#5f625c" stroke-width="2.4"/>`,
      `<text x="${fmt(x + 71)}" y="${String(ground + 12)}" text-anchor="middle">${title}</text>`,
    ].join('');
  };
  return [
    `<svg viewBox="0 0 300 120" style="display:block;max-width:290px;margin:0 auto" role="img" aria-label="The two ways to stand the gauge, from the side: low with the wide plate flat, tall with the wide plate up" ${FONT} font-size="10.5" fill="#1d1f1c">`,
    panel(4, LOW, 80, `low way: up to about ${String(TALL_FROM_MM / 10)} cm`),
    panel(154, TALL, 98, 'tall way: higher'),
    '</svg>',
  ].join('');
}

/** What to read once the gauge lies right. */
export const readTheSpots = (): string =>
  'Find the line across that is **farthest from the wall with all three spots wholly on the scales**, and read the middle of each: **"Left spot", "Middle spot" and "Right spot"**. All three have to be from the same line. The raised lines are 5 mm apart and the taller ones are the tens: judge the millimetres between them by eye. One more or less does no harm.';

export const readTheGlow = (): string =>
  'For the width of the glow, take the farthest spot on the middle scale that lies wholly on it, often one line farther back, and read where it starts and where it ends, out to where the light fades into the dark: **"Glow from" and "Glow to"**. You can leave these two out: the height matters far more.';

/** Which plate to lay flat, when the light's height is not known, and when it is. */
export const whichWay = (way: GaugeWay | null): string =>
  way === null
    ? `Choose how it stands. **The low way**, with the wide plate flat, is for a light up to about ${String(TALL_FROM_MM / 10)} cm from the surface. **The tall way**, with the narrow plate flat and the wide one up, is for a higher one. If you are not sure, try one: where no line of three spots lies on the scales, take the other. Always read the plate that lies flat.`
    : way === LOW
      ? 'Stand the gauge **the low way**, with the wide plate flat and the narrow one up. You read the wide plate.'
      : 'Stand the gauge **the tall way**, with the narrow plate flat and the wide one up. You read the narrow plate, where all numbers are over 100.';

/** How to set the gauge by the lamp and read it, as steps. */
export function readingSteps(mounting: Mounting, way: GaugeWay | null): string[] {
  const surface = mounting === 'surface';
  return [
    whichWay(way),
    surface
      ? 'Hold the gauge against the surface beside the fitting, the upright plate toward the lamp, as close as it goes. Tape over its ends and its far edge keeps it there and leaves your hands free.'
      : 'Put the gauge on the board beside the lamp, the upright plate toward the lamp, as close to the bulb as it goes without touching.',
    'Switch the lamp on and make the room dim, not dark: you have to see the numbers. Do not touch the bulb, it is hot. **Lines of three light spots** fall on the flat plate, one spot through each window.',
    'Point the middle of the gauge, where the notch is, at the lamp as straight as you can by eye. You need no distance: the app tells you if it is too far off, and to which side. If no full line of spots lies on the scales, move the gauge a little closer or farther away.',
    readTheSpots(),
    readTheGlow(),
  ];
}

const FIGURE_CAPTION =
  'The gauge from above. Dashed: the line across to read, the farthest with all three spots on the scales. The glow is read from the farthest spot on the middle scale.';

export const gaugeFigure = (plan: GaugePlan, heightMm: number) =>
  ({
    kind: 'figure',
    svg: gaugeSvg(plan, heightMm),
    caption: FIGURE_CAPTION,
    md: 'The drawing of the gauge is in `guide.html`.',
  }) as const;

/** The one page that comes with the gauge when it is downloaded by itself. */
export function gaugeSheetHtml(mounting: Mounting): string {
  const { parts, heading, paragraph, bullets, note } = writer();
  heading(1, 'Measure your lamp');
  paragraph(
    `Print \`${GAUGE_FILE}\` as it lies: wide plate down, no supports, layers of 0.2 or 0.28 mm, in a filament that is light in colour and lets no light through. One gauge serves lights up to ${String(GAUGE_REACH_MM / 10)} cm from the surface.`,
  );
  parts.push({ kind: 'figure', svg: waysSvg(), caption: 'The two ways to stand it.', md: '' });
  bullets(readingSteps(mounting, null), true);
  parts.push(gaugeFigure(samplePlan(), SAMPLE.heightMm));
  paragraph(
    'In the app, open "Measure your lamp", type the numbers and press "Use these". The app finds out which line you read, how high the light is and how wide it glows. It nearly always notices a spot from another line, and asks again.',
  );
  note(
    'info',
    '**No full line of spots?** Under 3 cm the light is too close to the surface; over 25 cm a tape measure is as exact; beside a fitting wider than about 20 cm the gauge cannot get close enough. **One wide patch in place of spots?** The whole glass glows: take a clear bulb with a small glowing part. **Fainter second spots** come from a mirrored top: read the bright ones.',
  );
  return renderHtml(parts, 'Measure your lamp', 'one-page');
}
