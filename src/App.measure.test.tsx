// @vitest-environment happy-dom
/** "Measure your lamp": the gauge by itself, its readings, and what they change. */

import { describe, expect, it } from 'vitest';
import {
  button,
  downloads,
  field,
  host,
  lastOptions,
  press,
  settledRequest,
  solvedExample,
  type,
  until,
} from './App.testutil';
import { readZipEntry } from './ui/unzip';

async function open(): Promise<void> {
  await solvedExample();
  await press(/^Measure your lamp/);
}
async function readOff(left: string, right: string, from: string, to: string): Promise<void> {
  await type('Left spot', left);
  await type('Right spot', right);
  await type('Middle spot from', from);
  await type('Middle spot to', to);
}
const why = (name: string): string =>
  document.getElementById(button(name).getAttribute('aria-describedby') ?? '')?.textContent ?? '';

describe('measuring the lamp', () => {
  it('saves the gauge and its page before there is a kit', async () => {
    await open();
    await press('Download the gauge');
    await until('the gauge', () => downloads.length > 0);
    expect(downloads[0]?.name).toBe('lamp-gauge.zip');
    const saved = new Uint8Array(await (downloads[0]?.blob ?? new Blob()).arrayBuffer());
    const page = await readZipEntry(saved, (path) => path.endsWith('/lamp-gauge.html'));
    expect(new TextDecoder().decode(page ?? undefined)).toContain('Read four numbers');
    // The size in hand is filled in already.
    expect(field('Size on the gauge').value).toBe('2');
  });

  it('sets the height and the glow in one step, and one Undo takes both back', async () => {
    await open();
    expect(button('Use these').getAttribute('aria-disabled')).toBe('true');
    expect(why('Use these')).toBe('Type "Left spot" first.');
    await readOff('54', '55', '12', '27');
    expect(host.textContent).toMatch(/Light [\d.]+ mm above the surface; glow about \d+ mm wide\./);
    await press('Use these');
    await settledRequest();
    const { lamp } = lastOptions().scene;
    expect(lamp.heightMm).toBeGreaterThan(40);
    expect(lamp.heightMm).toBeLessThan(45);
    expect(lamp.emitterLateralMm).toBeGreaterThan(8);
    expect(why('Use these')).toBe('These are in use. Undo takes them back.');
    // They are the person's own now, and still open to change by hand.
    await press(/^More options/);
    expect(field('Height of the light').value).toContain(String(lamp.heightMm));

    await press('Undo');
    await settledRequest();
    expect(lastOptions().scene.lamp).toMatchObject({ heightMm: 40, emitterLateralMm: 8 });
  });

  it('blocks readings that cannot be right, and says which one to look at', async () => {
    await open();
    await readOff('66', '56', '14', '26');
    expect(button('Use these').getAttribute('aria-disabled')).toBe('true');
    expect(why('Use these')).toContain('The middle spot is not where');
  });

  it('leaves a light beyond the gauge to a tape measure', async () => {
    await solvedExample();
    await press(/^More options/);
    await type('Height of the light', '400');
    await press(/^Measure your lamp/);
    expect(host.textContent).toContain('a tape measure is as exact as a gauge');
    expect(() => button('Use these')).toThrow();
  });
});
