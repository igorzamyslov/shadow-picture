// @vitest-environment happy-dom
/** The size, the place, the printer and the lamp. See `App.testutil.tsx`. */

import { describe, expect, it } from 'vitest';
import {
  asked,
  button,
  choosePrinter,
  downloadKit,
  field,
  heading,
  host,
  items,
  lastOptions,
  nextRequest,
  pause,
  press,
  printer,
  reply,
  settledRequest,
  solvedExample,
  status,
  StubWorker,
  type,
  until,
} from './App.testutil';
import { SETTINGS_KEY } from './ui/persist';
import { DEFAULT_SETTINGS } from './ui/settings';

describe('a size for a wall or a ceiling', () => {
  it('is typed in metres, and takes the light with it', async () => {
    await solvedExample();
    await type('Longer side', '2,4 m');
    expect(field('Longer side').value).toBe('2.4 m');
    await settledRequest();
    expect(lastOptions().scene).toMatchObject({ board: { width: 2400 }, lamp: { heightMm: 98 } });
    // Never more than 800 pixels a side, whatever the size.
    expect(lastOptions().target.width).toBe(800);

    await type('Longer side', '3 m');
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

  it('keeps the blocks clear of a wide fitting, and rings it in the kit', async () => {
    await solvedExample();
    expect(field("Width of the lamp's fitting").value).toBe('30');
    expect(lastOptions().scene.lamp.socketRadiusMm).toBe(15);
    await type("Width of the lamp's fitting", '100');
    await settledRequest();
    expect(lastOptions().scene.lamp.socketRadiusMm).toBe(50);
    await reply(StubWorker.last, await settledRequest());
    const kit = new TextDecoder().decode(await (await downloadKit()).arrayBuffer());
    expect(kit).toContain('centre-ring-1.stl');
    expect(kit).toContain('At most 100 mm wide');
  });

  it('leaves a height the person typed, says when it is far off, and goes back on request', async () => {
    await solvedExample();
    await press(/^Measure your lamp/);
    await type('Height of the light', '45');
    await type('Longer side', '3 m');
    await settledRequest();
    expect(lastOptions().scene.lamp.heightMm).toBe(45);
    expect(host.querySelector('.notes')?.textContent).toContain('Your light is low for this size.');
    await press('Use 110 mm');
    expect(host.querySelector('.notes')?.textContent ?? '').not.toContain('Your light is low');
    await type('Longer side', '40 cm');
    await settledRequest();
    expect(lastOptions().scene.lamp.heightMm).toBe(40);
  });

  it('goes from too many blocks to the printer', async () => {
    await solvedExample((a) => ({
      ...a,
      reasons: [{ code: 'too-many-blocks', blocks: 5713, maxBlocks: 1500, neededPieceMm: 176 }],
    }));
    await press('Change the printer');
    expect(document.activeElement).toBe(printer());
  });

  it('sets how close the blocks stand by the size alone', async () => {
    await solvedExample();
    expect(lastOptions().clusterPosition).toBe(0.4);
    await type('Longer side', '1.5 m');
    await settledRequest();
    expect(lastOptions().clusterPosition).toBe(0);
  });

  it('makes the blocks for the printer, one of the list or any other', async () => {
    await solvedExample();
    expect(printer().value).toBe('180');
    expect(lastOptions().maxPieceMm).toEqual({ width: 170, depth: 170, height: 180 });
    await choosePrinter('256');
    await settledRequest();
    expect(lastOptions().maxPieceMm).toEqual({ width: 246, depth: 246, height: 256 });

    expect(() => field('Bed width')).toThrow();
    await choosePrinter('other');
    await type('Bed width', '200');
    await type('Bed depth', '210');
    await type('Height', '190');
    expect(printer().value).toBe('other');
    const next = await settledRequest();
    expect(next.options.maxPieceMm).toEqual({ width: 190, depth: 200, height: 190 });
    await reply(StubWorker.last, next);
    await press('Download');
    await until('the summary', () => host.textContent.includes('Print plates'));
    expect(host.querySelector('dialog')?.textContent).toContain('200 × 210 × 190 mm');
  });

  it('says how many plates it takes beside the blocks, once they are counted', async () => {
    await solvedExample();
    const line = (): string => host.querySelector('.k-status')?.textContent ?? '';
    await until('the count', () =>
      /\d+ blocks · \d+ plates? · about \d+ g of filament/.test(line()),
    );
  });

  it('shows what a big print takes before it is saved', async () => {
    await solvedExample((a) => ({
      ...a,
      metrics: { ...a.metrics, filamentGrams: 8100 },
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
  });

  it('leads from a printer that is too low to another one', async () => {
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
    await press('Change the printer');
    expect(document.activeElement).toBe(printer());
  });
});

describe('a lamp that cannot work', () => {
  it('is not solved or stored: the page says what it needs, and does it', async () => {
    await solvedExample();
    await press(/^Measure your lamp/);
    await type('Height of the light', '40');
    await press(/^More options/);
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
    await press('Fixed place');
    await type('Across the picture', '900 mm');
    expect(host.textContent).toContain('Must be between -200 mm and 200 mm.');
    await type('Across the picture', '51');
    expect(host.textContent).toContain('Must be between -50 and 50 %.');
  });
});

describe('going back to a default', () => {
  it('leaves the keyboard on the setting', async () => {
    await solvedExample();
    await press(/^More options/);
    await press('Fixed place');
    await press('Back to Best spot for Where the lamp goes');
    expect(document.activeElement?.textContent).toBe('Best spot');
    await type('Glass diameter', '50');
    await press('Back to 45 mm for Glass diameter');
    expect(document.activeElement).toBe(field('Glass diameter'));
  });
});
