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
function typedAt(heightMm: number, glowWidth = 12): TypedReadings {
  const seen = look({
    way: heightMm < TALL_FROM_MM ? LOW : TALL,
    heightMm,
    distance: 45,
    aside: 0,
    glowWidth,
    glowHeight: 4,
  });
  if (!seen?.readings.glow) throw new Error('nothing to read');
  const r = onMarks(seen.readings);
  return {
    left: String(r.left),
    middle: String(r.middle),
    right: String(r.right),
    glowFrom: String(r.glow?.from),
    glowTo: String(r.glow?.to),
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
    expect(checkReadings({ ...good, glowTo: ' ' })).toEqual({
      kind: 'incomplete',
      text: 'Type "Glow to" too, or leave both glow fields empty.',
    });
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
    expect(says({ glowFrom: good.glowTo, glowTo: good.glowFrom })).toContain('comes too soon');
    expect(says({ glowFrom: '0', glowTo: '70' })).toContain('clear bulb');
  });

  it('turns good ones into the light, the glow and a change of both', () => {
    const c = checkReadings(good);
    if (c.kind !== 'read') throw new Error(c.text);
    expect(measureWords(c.measure, 8)).toMatch(
      /^Light [\d.]+ mm above the surface, give or take \d+ mm; glow about \d+ mm wide\./,
    );
    expect(lampPlace(c.measure)).toContain('within 1 mm of the gauge’s middle');
    expect(lampPlace({ ...c.measure, lampAsideMm: -2.2 })).toContain('about 2 mm to the left');
    const design = measuredDesign(c.measure);
    expect(design).toMatchObject({ autoHeight: false });
    expect(Math.abs((design.lampHeightMm ?? 0) - 40)).toBeLessThan(1.5);
    expect(design.emitterLateralMm).toBeGreaterThan(8);
  });

  it('knows from the numbers alone which way the gauge stood', () => {
    const c = checkReadings(typedAt(180));
    if (c.kind !== 'read') throw new Error(c.text);
    expect(c.measure.way).toBe(TALL);
    expect(Math.abs(c.measure.heightMm - 180)).toBeLessThan(6);
  });

  it('keeps the glow it has when the gauge cannot tell or was not read, and says so', () => {
    const small = checkReadings(typedAt(40, 2));
    if (small.kind !== 'read') throw new Error(small.text);
    expect(measureWords(small.measure, 8)).toContain('too small to measure here');
    expect(measureWords(small.measure, 8)).toContain('so its width stays at 8 mm.');
    expect(measuredDesign(small.measure)).not.toHaveProperty('emitterLateralMm');
    const without = checkReadings({ ...good, glowFrom: '', glowTo: '' });
    if (without.kind !== 'read') throw new Error(without.text);
    expect(measureWords(without.measure, 8)).toContain('You did not read the glow');
    expect(measuredDesign(without.measure)).not.toHaveProperty('emitterLateralMm');
  });

  it('says how to do better when a mark more or less matters', () => {
    const c = checkReadings(good);
    if (c.kind !== 'read') throw new Error(c.text);
    const words = (heightOffMm: number): string => measureWords({ ...c.measure, heightOffMm }, 8);
    expect(words(0.02 * c.measure.heightMm)).not.toContain('better');
    expect(words(0.06 * c.measure.heightMm)).toContain('Move the gauge closer to the lamp');
  });
});
