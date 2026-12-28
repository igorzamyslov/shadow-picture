import { describe, expect, it } from 'vitest';
import { checkReadings, measureWords, measuredDesign } from './measureRules';

const good = { size: '2', left: '56', right: '56', from: '14', to: '26' };

describe('readings typed off the gauge', () => {
  it('asks for what is missing before it judges anything', () => {
    expect(checkReadings({ size: '2', left: '', right: '', from: '', to: '' })).toEqual({
      kind: 'incomplete',
      text: 'Type "Left spot" first.',
    });
    expect(checkReadings({ ...good, to: ' ' })).toMatchObject({ kind: 'incomplete' });
  });

  it('refuses a number that is not on the scale, with the scale', () => {
    expect(checkReadings({ ...good, right: '12' })).toEqual({
      kind: 'wrong',
      text: 'Right spot: the gauge reads from 35 to 81.',
    });
    expect(checkReadings({ ...good, size: '2.5' })).toMatchObject({ kind: 'wrong' });
  });

  it('names the likely misreading when the numbers contradict each other', () => {
    const text = (r: Partial<typeof good>): string => {
      const c = checkReadings({ ...good, ...r });
      return c.kind === 'wrong' ? c.text : c.kind;
    };
    expect(text({ left: '66' })).toContain('The middle spot is not where');
    expect(text({ from: '26', to: '14' })).toContain('ends too soon');
    expect(text({ from: '0', to: '40' })).toContain('clear bulb');
    expect(text({ left: '36', right: '36' })).toContain('too close together for size 2');
    expect(text({ left: '88' })).toContain('from 35 to 81');
  });

  it('turns good ones into the light, the glow and a change of both', () => {
    const c = checkReadings(good);
    if (c.kind !== 'read') throw new Error(c.kind);
    expect(measureWords(c.size, c.measure, 8)).toMatch(
      /^Light [\d.]+ mm above the surface; glow about \d+ mm wide\.$/,
    );
    const design = measuredDesign(c.measure);
    expect(design).toMatchObject({ autoHeight: false });
    expect(design.lampHeightMm).toBeGreaterThan(35);
    expect(design.lampHeightMm).toBeLessThan(45);
    expect(design.emitterLateralMm).toBeGreaterThan(5);
  });

  it('keeps the glow it has when the gauge cannot tell, and says so', () => {
    const c = checkReadings({ ...good, from: '18', to: '23' });
    if (c.kind !== 'read') throw new Error(c.kind);
    expect(measureWords(c.size, c.measure, 8)).toContain('so its width stays at 8 mm.');
    expect(measuredDesign(c.measure)).not.toHaveProperty('emitterLateralMm');
  });

  it('calls a light outside the size’s range a first guess', () => {
    const c = checkReadings({ ...good, left: '44', right: '44', from: '15', to: '25' });
    if (c.kind !== 'read') throw new Error(c.kind);
    expect(measureWords(c.size, c.measure, 8)).toContain('take this as a first guess');
  });
});
