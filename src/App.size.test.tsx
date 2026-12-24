// @vitest-environment happy-dom
/** The size, the place, the printer and the lamp. See `App.testutil.tsx`. */

import { act } from 'react';
import { describe, expect, it } from 'vitest';
import {
  asked,
  button,
  buttons,
  downloadKit,
  field,
  heading,
  host,
  items,
  lastOptions,
  nextRequest,
  pause,
  press,
  reply,
  settledRequest,
  slide,
  solvedExample,
  status,
  StubWorker,
  type,
  until,
} from './App.testutil';
import { SETTINGS_KEY } from './ui/persist';
import { DEFAULT_SETTINGS } from './ui/settings';

describe('a size for a wall or a ceiling', () => {
  it('is typed in metres or pressed, and takes the light with it', async () => {
    await solvedExample();
    await type('Longer side', '2,4 m');
    expect(field('Longer side').value).toBe('2.4 m');
    await settledRequest();
    expect(lastOptions().scene).toMatchObject({ board: { width: 2400 }, lamp: { heightMm: 98 } });
    // Never more than 800 pixels a side, whatever the size.
    expect(lastOptions().target.width).toBe(800);

    await press('3 m');
    expect(button('3 m').getAttribute('aria-pressed')).toBe('true');
    await settledRequest();
    expect(lastOptions().scene).toMatchObject({ board: { width: 3000 }, lamp: { heightMm: 110 } });
    expect(JSON.parse(items.get(SETTINGS_KEY) ?? '{}')).toMatchObject({ boardLongMm: 3000 });

    await type('Longer side', '3 yards');
    expect(host.textContent).toContain('Not a size. Type it like 400 mm, 1.5 m or 4 ft.');
    await pause(400);
    expect(lastOptions().scene.board.width).toBe(3000);
    // Feet and inches are understood, and said back in metres.
    await type('Longer side', `6' 6"`);
    expect(field('Longer side').value).toBe('1.981 m');
  });

  it('goes on a wall or a ceiling, clear of the fitting that is there', async () => {
    await solvedExample();
    expect(button('A board with a hole for the lamp').getAttribute('aria-pressed')).toBe('true');
    expect(() => field('Fitting width')).toThrow();
    await press('A wall or ceiling with a lamp fitting');
    await type('Fitting width', '10 cm');
    await settledRequest();
    expect(lastOptions().scene.lamp.socketRadiusMm).toBe(50);
    // The kit is for that place too: its guide, and the width the blocks were kept clear of.
    await reply(StubWorker.last, await settledRequest());
    const kit = new TextDecoder().decode(await (await downloadKit()).arrayBuffer());
    expect(kit).toMatch(/"mounting":\s*"surface"/);
    expect(kit).toContain('At most 100 mm wide');
    await press('A board with a hole for the lamp');
    await settledRequest();
    expect(lastOptions().scene.lamp.socketRadiusMm).toBeUndefined();
  });

  it('leaves a height the person typed, says when it is far off, and goes back on request', async () => {
    await solvedExample();
    await press(/^More options/);
    await type('Height of the light', '45');
    await press('3 m');
    await settledRequest();
    expect(lastOptions().scene.lamp.heightMm).toBe(45);
    expect(host.querySelector('.notes')?.textContent).toContain('Your light is low for this size.');
    await press('Use 110 mm');
    expect(host.querySelector('.notes')?.textContent ?? '').not.toContain('Your light is low');
    await press('40 cm');
    await settledRequest();
    expect(lastOptions().scene.lamp.heightMm).toBe(40);
  });

  it('widens the gap with the size, until the person types one, and goes back on request', async () => {
    await solvedExample();
    await press(/^More options/);
    await press('3 m');
    expect(field('Gap between blocks').value).toBe('2.2');
    await settledRequest();
    expect(lastOptions().gapMm).toBe(2.2);
    // What follows the size is no change of the person's.
    expect(button(/^More options/).textContent).not.toContain('changed');

    await type('Gap between blocks', '9');
    expect(host.textContent).toContain('Must be between 0.6 mm and 7 mm.');
    await type('Gap between blocks', '4');
    expect(button(/^More options/).textContent).toContain('1 changed');
    await settledRequest();
    expect(lastOptions().gapMm).toBe(4);
    expect(JSON.parse(items.get(SETTINGS_KEY) ?? '{}')).toMatchObject({ gapMm: 4, autoGap: false });
    await press('Undo');
    expect(field('Gap between blocks').value).toBe('2.2');
    await press('Redo');
    await press('Back to 2.2 mm for Gap between blocks');
    await press('40 cm');
    await settledRequest();
    expect(lastOptions().gapMm).toBe(1);
  });

  it('goes from too many blocks to the bed, or back to the usual cluster', async () => {
    await solvedExample();
    await slide('Cluster size', [1]);
    await reply(StubWorker.last, await settledRequest(), (a) => ({
      ...a,
      reasons: [{ code: 'too-many-blocks', blocks: 5713, maxBlocks: 1500, neededPieceMm: 176 }],
    }));
    await press("Change the printer's size");
    expect(document.activeElement).toBe(field('Bed width'));
    await press('Use the usual cluster');
    expect(field('Cluster size').value).toBe('0.4');
    await settledRequest();
    expect(lastOptions().clusterPosition).toBe(0.4);
  });

  it('keeps the slider where it is, for the range of the new size', async () => {
    await solvedExample();
    await slide('Cluster size', [0.8]);
    await press('1.5 m');
    await settledRequest();
    expect(field('Cluster size').value).toBe('0.8');
    expect(lastOptions().clusterPosition).toBe(0.8);
  });

  it('makes the blocks for the printer, and lays the kit out for it and its paper', async () => {
    await solvedExample();
    await press(/^More options/);
    await press(/^180 mm bed/);
    const next = await settledRequest();
    expect(next.options.maxPieceMm).toEqual({ width: 170, depth: 170, height: 180 });
    await press('Letter');
    await reply(StubWorker.last, next);
    await press('Download');
    await until('the summary', () => host.textContent.includes('Print plates'));
    const dialog = host.querySelector('dialog')?.textContent;
    expect(dialog).toContain('for a printer of 180 × 180 × 180 mm');
    expect(dialog).toContain('Letter');
  });

  it('counts the plates and the pages for the details', async () => {
    await solvedExample();
    await press(/^Details/);
    await until('the count', () => host.textContent.includes('Print plates'));
    expect(host.textContent).toMatch(/Template\d+ pages of A4/);
  });

  it('shows what a big print takes before it is saved, and the way to a smaller one', async () => {
    await solvedExample((a) => ({
      ...a,
      metrics: { ...a.metrics, filamentGrams: 8100 },
      // Far over the least: the smallest cluster saves a third only then.
      clusterSize: 0.9,
    }));
    const cost = (): string => host.querySelector('.k-status strong')?.textContent ?? '';
    expect(cost()).toBe('About 8.1 kg of filament.');
    await until('the plates', () => cost().includes('plate'));
    expect(host.querySelector('.k-status')?.getAttribute('data-tone')).toBe('warn');
    await press('Download');
    await until('the summary', () => host.textContent.includes('Print plates'));
    expect(host.querySelector('dialog')?.textContent).toContain(
      'This is a big print. About 8.1 kg',
    );
    // One in the note, one in the dialog over it.
    await act(async () => {
      const [, inDialog] = buttons('Use the smallest cluster');
      inDialog?.click();
      await Promise.resolve();
    });
    expect(host.querySelector('dialog')).toBeNull();
    expect((await settledRequest()).options.clusterPosition).toBe(0);
  });

  it('leads from a printer that is too low to its height', async () => {
    await solvedExample((a) => ({
      ...a,
      reasons: [
        {
          code: 'printer-too-low',
          bedHeightMm: 60,
          neededBedHeightMm: 90,
          maxLampHeightMm: 34,
        },
      ],
    }));
    expect(button('Lower the light to 34 mm')).toBeDefined();
    await press("Change the printer's size");
    expect(document.activeElement).toBe(field('Print height'));
  });
});

describe('a lamp that cannot work', () => {
  it('is not solved or stored: the page says what it needs, and does it', async () => {
    await solvedExample();
    await press(/^More options/);
    await type('Height of the light', '40');
    await type('Glass diameter', '80');
    expect(heading()).toBe('The lamp needs a change first');
    expect(status()).toContain('An 80 mm bulb needs the light at least 45 mm up.');
    expect(button('Download').getAttribute('aria-disabled')).toBe('true');
    await pause(400);
    expect(asked()).toHaveLength(1);
    expect(JSON.parse(items.get(SETTINGS_KEY) ?? '{}')).toMatchObject({
      glassDiameterMm: DEFAULT_SETTINGS.glassDiameterMm,
      lampHeightMm: DEFAULT_SETTINGS.lampHeightMm,
    });

    await press('Set height to 45 mm');
    const { lamp } = (await nextRequest(1)).options.scene;
    expect(lamp).toMatchObject({ glassDiameterMm: 80, heightMm: 45 });
    expect(JSON.parse(items.get(SETTINGS_KEY) ?? '{}')).toMatchObject({
      glassDiameterMm: 80,
      lampHeightMm: 45,
    });
  });

  it('is refused off the board, with the range, instead of being moved in silence', async () => {
    await solvedExample();
    await press(/^More options/);
    await press('Where I put it');
    await type('Across', '900');
    expect(host.textContent).toContain('Must be between -200 mm and 200 mm.');
  });
});

describe('going back to a default', () => {
  it('leaves the keyboard on the setting', async () => {
    await solvedExample();
    await press(/^More options/);
    await press('Where I put it');
    await press('Back to Best spot for Where the lamp goes');
    expect(document.activeElement?.textContent).toBe('Best spot');
    await type('Glow width', '10');
    await press('Back to 8 mm for Glow width');
    expect(document.activeElement).toBe(field('Glow width'));
  });
});
