import { describe, expect, it } from 'vitest';
import { LOW, TALL, TALL_FROM_MM } from '../core/gauge';
import { look, onMarks } from '../core/gauge.testutil';
import {
  type TypedReadings,
  checkReadings,
  lampPlace,
  measureWords,
  measuredDesign,
} from './measureRules';

/** What is typed off the gauge under this light, 45 mm from it. */
function typedAt(heightMm: number): TypedReadings {
  const seen = look({
    way: heightMm < TALL_FROM_MM ? LOW : TALL,
    heightMm,
    distance: 45,
    aside: 0,
    glowWidth: 8,
    glowHeight: 4,
  });
  if (!seen) throw new Error('nothing to read');
  const r = onMarks(seen.readings);
  return {
    left: String(r.left),
    middle: String(r.middle),
    right: String(r.right),
  };
}
const good = typedAt(40);
const says = (r: Partial<TypedReadings>): string => {
  const c = checkReadings({ ...good, ...r });
  return c.kind === 'read' ? c.kind : c.text;
};

describe('readings typed off the gauge', () => {
  it('asks for what is missing before it judges anything', () => {
    expect(checkReadings({ ...good, left: '' })).toEqual({
      kind: 'incomplete',
      text: 'Type "Left spot" first.',
    });
    expect(says({ right: ' ' })).toBe('Type "Right spot" first.');
  });

  it('refuses a number that is on neither scale, with the scales', () => {
    expect(checkReadings({ ...good, right: '12' })).toEqual({
      kind: 'wrong',
      text: 'Right spot: the scales read 46 to 84, or 146 to 184.',
    });
    expect(says({ middle: 'x' })).toContain('Middle spot: the scales read 0 to 80');
  });

  it('names the likely misreading when the numbers contradict each other', () => {
    expect(says({ left: String(Number(good.left) + 100) })).toContain('plate that lies flat');
    expect(says({ left: '62', middle: '3', right: '69' })).toContain('do not go together');
    expect(says({ left: '47', right: '47' })).toContain('too close together');
    expect(says({ middle: String(Number(good.middle) + 5) })).toContain('from one line across');
  });

  it('turns good ones into the height of the light and a change of it', () => {
    const c = checkReadings(good);
    if (c.kind !== 'read') throw new Error(c.text);
    expect(measureWords(c.measure)).toMatch(
      /^Light [\d.]+ mm above the surface, give or take \d+ mm\./,
    );
    expect(lampPlace(c.measure)).toContain('within 1 mm of the gauge’s middle');
    expect(lampPlace({ ...c.measure, lampAsideMm: -2.2 })).toContain('about 2 mm to the left');
    const design = measuredDesign(c.measure);
    // The lamp keeps its place: the hole for it may be cut.
    expect(design).toMatchObject({ autoHeight: false, autoLamp: false });
    expect(Math.abs((design.lampHeightMm ?? 0) - 40)).toBeLessThan(1.5);
  });

  it('knows from the numbers alone which way the gauge stood', () => {
    const c = checkReadings(typedAt(180));
    if (c.kind !== 'read') throw new Error(c.text);
    expect(c.measure.way).toBe(TALL);
    expect(Math.abs(c.measure.heightMm - 180)).toBeLessThan(6);
  });

  it('says how to do better when a mark more or less matters', () => {
    const c = checkReadings(good);
    if (c.kind !== 'read') throw new Error(c.text);
    const words = (heightOffMm: number): string => measureWords({ ...c.measure, heightOffMm });
    expect(words(0.02 * c.measure.heightMm)).not.toContain('better');
    expect(words(0.06 * c.measure.heightMm)).toContain('Move the gauge closer to the lamp');
  });
});
