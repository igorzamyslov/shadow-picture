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
  viewer,
} from './App.testutil';
import { gaugeTooBig } from './core/gauge';
import { READING_NAMES } from './ui/measureRules';
import { PRINTER_PRESETS, usableBed } from './ui/settings';
import { type Viewer3DProps } from './ui/Viewer3D';
import { readZipEntry } from './ui/unzip';

async function open(): Promise<void> {
  await solvedExample();
  await press(/^Measure your lamp/);
}
async function readOff(...spots: readonly string[]): Promise<void> {
  const names = Object.values(READING_NAMES);
  for (const [i, value] of spots.entries()) await type(names[i] ?? '', value);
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
    const text = new TextDecoder().decode(page ?? undefined);
    // Every field has the name the page gives it, and nothing has to be known beforehand.
    for (const name of Object.values(READING_NAMES)) {
      expect(text).toContain(name);
      expect(field(name).value).toBe('');
    }
  });

  it('sets the height in one step, and one Undo takes it back', async () => {
    await open();
    expect(button('Use these').getAttribute('aria-disabled')).toBe('true');
    expect(why('Use these')).toBe('Type "Left spot" first.');
    await readOff('62', '64', '69');
    expect(host.textContent).toContain('Light 42.5 mm above the surface, give or take 1 mm.');
    await until('the view', () => viewer.props !== null);
    const before = (viewer.props as Viewer3DProps).assembly?.scene.lamp;
    if (!before) throw new Error('no blocks yet');
    await press('Use these');
    await settledRequest();
    const { lamp } = lastOptions().scene;
    expect(lamp.heightMm).toBe(42.5);
    // The hole for it may be cut: it stays where the blocks shown have it.
    expect(lastOptions().autoLamp).toBe(false);
    expect(lamp.x).toBeCloseTo(before.x, 1);
    expect(lamp.y).toBeCloseTo(before.y, 1);
    expect(why('Use these')).toBe('These are in use. Undo takes them back.');
    // They are the person's own now, and still open to change by hand.
    expect(field('Height of the light').value).toContain(String(lamp.heightMm));

    await press('Undo');
    await settledRequest();
    expect(lastOptions().scene.lamp).toMatchObject({ heightMm: 40 });
    expect(lastOptions().autoLamp).toBe(true);
  });

  it('blocks readings that cannot be right, and says which one to look at', async () => {
    await open();
    await readOff('62', '58', '69');
    expect(button('Use these').getAttribute('aria-disabled')).toBe('true');
    expect(why('Use these')).toContain('The middle spot looks like it came from the next line');
  });

  it('offers the gauge whatever height is set, on a printer of 180 mm as well', async () => {
    await open();
    await type('Height of the light', '400');
    const [smallest] = PRINTER_PRESETS;
    expect(smallest).toEqual({ side: 180, height: 180, names: 'Bambu A1 mini, Prusa Mini' });
    const { side, height } = smallest;
    const bed = usableBed({ bedWidthMm: side, bedDepthMm: side, bedHeightMm: height });
    expect(gaugeTooBig(bed)).toBeNull();
    expect(button('Download the gauge')).toBeDefined();
    expect(host.textContent).not.toContain('does not fit your printer');
  });
});
