/**
 * How to read the lamp gauge: the drawing and the steps, shared by the kit's
 * guide and by the one-page sheet that comes with the gauge on its own. Nothing
 * here asks for the middle of the lamp or for a distance from it.
 */

import {
  GAUGE_HALF_WIDTH_MM,
  type GaugePlan,
  MIDDLE_SCALE,
  NUMBERS_MM,
  SCALE_LIFT_MM,
  outerSpot,
} from '../core/gauge';
import { renderHtml, writer } from './document';
import { WALL_HALF_MM, baseCells, scaleMarks } from './gaugePart';
import { GAUGE_FILE } from './measuring';
import { fmt } from './svg';
import { type Mounting } from './template';

/** The gauge from above with its three spots of light, and the four places to read. */
export function gaugeSvg(plan: GaugePlan, heightMm: number): string {
  const light = heightMm - SCALE_LIFT_MM;
  const side = outerSpot(plan.size, light);
  const middleM = light / (light - plan.size.middleMm);
  const half = 1.2 * middleM + 3 * (middleM - 1);
  const end = plan.depthMm - NUMBERS_MM;
  const spotAt = (share: number): number => plan.scaleFromMm + share * (end - plan.scaleFromMm);
  const top = 30;
  const X = (x: number): number => GAUGE_HALF_WIDTH_MM + 6 + x;
  const Y = (y: number): number => top + y;
  const w = 2 * GAUGE_HALF_WIDTH_MM + 12;
  const h = top + plan.depthMm + 22;
  const text = (x: number, y: number, t: string, more = ''): string =>
    `<text x="${fmt(x)}" y="${fmt(y)}" text-anchor="middle"${more}>${t}</text>`;
  const spot = (x: number, y: number, rx: number, lean: number): string =>
    `<ellipse cx="${fmt(X(x))}" cy="${fmt(Y(y))}" rx="${fmt(rx)}" ry="6" fill="#ffe9a8" stroke="#c2620f" stroke-width="0.4" transform="rotate(${fmt(lean)} ${fmt(X(x))} ${fmt(Y(y))})"/>`;
  /** From a place on a scale down to the words that say what to read there. */
  const lead = (x: number, y: number, tx: number): string =>
    `<path d="M${fmt(X(x))} ${fmt(Y(y))} V${fmt(Y(plan.depthMm + 3))} L${fmt(X(tx))} ${fmt(Y(plan.depthMm + 8))}" fill="none" stroke="#2f5bb8" stroke-width="0.6"/>`;
  const at = Y(plan.depthMm + 13);
  const blue = ' fill="#1b3d7a"';
  return [
    `<svg viewBox="0 0 ${fmt(w)} ${fmt(h)}" role="img" aria-label="The gauge from above, with three spots of light on its scales and the four places to read" font-family="Helvetica, Arial, sans-serif" font-size="5" fill="#1d1f1c">`,
    `<circle cx="${fmt(X(0))}" cy="10" r="6" fill="#fce6cf" stroke="#c2620f" stroke-width="0.8"/>`,
    `<text x="${fmt(X(9))}" y="12">lamp</text>`,
    ...baseCells(plan).map(
      (cell) =>
        `<path d="M${cell.map((p) => `${fmt(X(p.x))} ${fmt(Y(-p.y))}`).join('L')}Z" fill="#e9e4d8" stroke="#e9e4d8" stroke-width="0.2"/>`,
    ),
    spot(-side, spotAt(0.45), 6, 30),
    spot(side, spotAt(0.45), 6, -30),
    spot(0, spotAt(0.6), half, 0),
    ...scaleMarks(plan).map(
      (m) =>
        `<line x1="${fmt(X(m.x))}" y1="${fmt(Y(m.from))}" x2="${fmt(X(m.x))}" y2="${fmt(Y(m.to))}" stroke="#8d897c" stroke-width="${m.numbered ? '0.5' : '0.2'}"/>`,
    ),
    ...scaleMarks(plan).flatMap((m) =>
      m.numbered ? [text(X(m.x), Y(plan.depthMm - 2.6), String(m.value))] : [],
    ),
    `<rect x="${fmt(X(-WALL_HALF_MM))}" y="${fmt(Y(0))}" width="${fmt(2 * WALL_HALF_MM)}" height="2.4" fill="#5f625c"/>`,
    text(X(0), Y(10), `size ${String(plan.size.number)}`),
    lead(-side, spotAt(0.45), -side),
    lead(side, spotAt(0.45), side),
    lead(-half, spotAt(0.6), -half - 3),
    lead(half, spotAt(0.6), half + 3),
    text(X(-side), at, 'left: middle', blue),
    text(X(side), at, 'right: middle', blue),
    text(X(-half - 5), at, 'from', blue),
    text(X(half + 5), at, 'to', blue),
    '</svg>',
  ].join('');
}

/** What to read once the gauge lies right. */
export const readTheSpots = (): string =>
  `Read four numbers. A raised line is an even millimetre, the gap after it an odd one, and the tall lines have the numbers. **"Left spot" and "Right spot": where their middle is. "Middle spot from" and "Middle spot to": where the middle one starts and ends**, on its own scale from ${String(MIDDLE_SCALE.min)} to ${String(MIDDLE_SCALE.max)}, out to where the light fades into the dark.`;

/** How to set the gauge by the lamp and read it, as steps. */
export function readingSteps(mounting: Mounting): string[] {
  const surface = mounting === 'surface';
  return [
    surface
      ? 'Hold the gauge flat against the surface beside the fitting, wall toward the lamp, as close as it goes. Tape over its open places and its far edge keeps it there and leaves your hands free.'
      : 'Lay the gauge flat on the board beside the lamp, wall toward the lamp, as close to the bulb as it goes without touching.',
    'Switch the lamp on and make the room dim, not dark: you have to see the numbers. Do not touch the bulb, it is hot. **Three spots of light** fall on the scales behind the wall, one through each window in it.',
    'Turn or push the gauge until the left and the right spot read about the same. It need not be exact, and you need no distance from the lamp. If the spots fall past the end of the scales, bring the gauge closer; if they fall short of them, move it away.',
    readTheSpots(),
  ];
}

const FIGURE_CAPTION =
  'The gauge from above. Read the middle of the left and of the right spot, and both ends of the middle one.';

export const gaugeFigure = (plan: GaugePlan, heightMm: number) =>
  ({
    kind: 'figure',
    svg: gaugeSvg(plan, heightMm),
    caption: FIGURE_CAPTION,
    md: 'The drawing of the gauge is in `guide.html`.',
  }) as const;

/** The one page that comes with the gauge when it is downloaded by itself. */
export function gaugeSheetHtml(plan: GaugePlan, heightMm: number, mounting: Mounting): string {
  const { parts, heading, paragraph, bullets, note } = writer();
  heading(1, 'Measure your lamp');
  paragraph(
    `Print \`${GAUGE_FILE}\` as it lies: flat side down, no supports, 0.2 mm layers, in a filament that is light in colour and lets no light through. It is size ${String(plan.size.number)}, for a light ${String(plan.size.fromMm)} to ${String(plan.size.toMm)} mm from the surface.`,
  );
  bullets(readingSteps(mounting), true);
  parts.push(gaugeFigure(plan, heightMm));
  paragraph(
    `In the app, open "Measure your lamp", choose size ${String(plan.size.number)}, type the four numbers and press "Use these". The app works out how high the light is and how wide it glows.`,
  );
  note(
    'info',
    'If the left and the right spot fall beside their scales, your light is not where this size expects it: closer to the surface if they lie farther out, farther from it if they lie farther in. Type a rough "Height of the light" under "More options" in the app and download the gauge again.',
  );
  note(
    'info',
    'One wide patch in place of three spots means that the whole glass glows: a frosted bulb, or a shade. Take a clear bulb with a small glowing part. Long streaks come from a tall glow, such as LED strips, which blur the picture. A mirrored top can add a second, fainter spot: read the bright one.',
  );
  return renderHtml(parts, 'Measure your lamp');
}
