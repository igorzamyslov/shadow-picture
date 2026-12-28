// @vitest-environment happy-dom
/** From a picture to a downloaded kit, and back from one. See `App.testutil.tsx`. */

import { describe, expect, it, vi } from 'vitest';
import {
  asked,
  button,
  buttons,
  darkShare,
  digest,
  downloadKit,
  downloads,
  drop,
  exporter,
  field,
  heading,
  host,
  items,
  nextRequest,
  press,
  reply,
  settledRequest,
  shownName,
  slide,
  solvedExample,
  StubWorker,
  tick,
  until,
} from './App.testutil';
import { fixtureMask } from './core/fixtures';
import { solve } from './core/solve';
import { crc32 } from './io/zip';
import { SETTINGS_KEY } from './ui/persist';
import { examplePicture } from './ui/picture';
import { maskToRaster } from './ui/pictures';
import { makeProject } from './ui/project';
import { DEFAULT_SETTINGS } from './ui/settings';
import { type SolveRequest } from './worker/solve.worker';

describe('from a picture to a kit', () => {
  it('solves an example, says how well it matches and downloads a zip', async () => {
    expect(heading()).toBe('Make a picture out of shadow');
    await press('Cat');
    expect(heading()).toBe('Working out the blocks…');
    // The button that chose the picture is gone: the keyboard is on the heading, not on the page.
    expect(document.activeElement?.tagName).toBe('H1');
    expect(button('Download').getAttribute('aria-disabled')).toBe('true');

    await reply(StubWorker.last, await nextRequest(0));
    expect(heading()).toMatch(/^The shadow matches \d+(\.\d)? % of the picture$/);
    expect(button('Download').getAttribute('aria-disabled')).toBeNull();

    // A real press puts the keyboard on the button; the dialog gives it back.
    button('Download').focus();
    await press('Download');
    // A summary first: nothing is saved until it is asked for.
    await until('the summary', () => host.textContent.includes('Print plates'));
    expect(document.activeElement?.textContent).toBe('Ready to print');
    expect(downloads).toHaveLength(0);
    await press('Download the kit');
    await until('the download', () => downloads.length > 0);
    expect(host.querySelector('dialog')).toBeNull();
    expect(document.activeElement === button('Download')).toBe(true);
    expect(host.textContent).toContain('Start with guide.html.');
    expect(downloads[0]?.name).toMatch(/-shadow-kit\.zip$/);
    const bytes = new Uint8Array(await (downloads[0]?.blob ?? new Blob()).arrayBuffer());
    expect(String.fromCharCode(...bytes.subarray(0, 2))).toBe('PK');
    expect(new TextDecoder('latin1').decode(bytes)).toContain('guide.html');
    expect(host.textContent).toContain('Kit downloaded.');
  });

  it('never downloads the blocks of settings that have changed since', async () => {
    await solvedExample();
    await press('Shuffle the blocks');
    // Nothing is running yet (the request waits for a pause in the edits): the result is still old.
    expect(asked()).toHaveLength(1);
    expect(button('Download').getAttribute('aria-disabled')).toBe('true');
    await press('Download');
    await reply(StubWorker.last, await nextRequest(1));
    expect(button('Download').getAttribute('aria-disabled')).toBeNull();
    expect(downloads).toHaveLength(0);
  });
});

describe('a kit opened again', () => {
  it('gives the same blocks', async () => {
    await press(/^Portrait and heart/);
    await press('Shuffle the blocks');
    await slide('How many blocks', [0.4]);
    await tick('Invert the silhouette');
    await tick('Invert the silhouette');
    const first = await settledRequest();
    await reply(StubWorker.last, first);
    const blob = await downloadKit();

    for (let i = 0; i < 3; i++) await press('Undo');
    await press(/^Reset|^Cat$/);
    await drop(new File([blob], 'head-shadow-kit.zip', { type: 'application/zip' }));
    await until('the kit', () => field('How many blocks').value === '0.4');
    const again = await settledRequest();
    expect(again === first).toBe(false);
    expect(digest(again)).toBe(digest(first));
    const kit = (r: SolveRequest): number =>
      crc32(new TextEncoder().encode(JSON.stringify(solve(r.options))));
    expect(kit(again)).toBe(kit(first));
  }, 60_000);

  it('opens one made from an example the app no longer has', async () => {
    const grid = { width: 200, height: 200, board: { width: 400, height: 400 } };
    const drawn = fixtureMask('head', grid);
    const head = examplePicture('Head (example)', maskToRaster(drawn));
    const text = JSON.stringify(makeProject(DEFAULT_SETTINGS, head, null));
    await drop(new File([text], 'project.json', { type: 'application/json' }));
    await until('the kit', () => shownName() === 'Head (example)');
    const dark = drawn.data.reduce((n, v) => n + v, 0) / drawn.data.length;
    expect(darkShare(await nextRequest(0))).toBeCloseTo(dark, 2);
  });

  it('says plainly when the file is not one', async () => {
    await solvedExample();
    await drop(new File(['{}'], 'notes.json', { type: 'application/json' }));
    await until('the answer', () => host.textContent.includes("The kit couldn't be opened."));
    expect(host.textContent).toContain("That file isn't a kit from this app.");
    expect(shownName()).toBe('Cat');
  });
});

describe('the printer', () => {
  it('stays the person’s own when somebody else’s kit is opened, and is offered theirs', async () => {
    await solvedExample();
    await press(/^More options/);
    await press(/^180 mm bed/);
    await reply(StubWorker.last, await settledRequest());
    const blob = await downloadKit();
    const kit = new File([blob], 'head-shadow-kit.zip', { type: 'application/zip' });

    await press(/^256 mm bed/);
    await drop(kit);
    await until('the note', () =>
      host.textContent.includes('This kit was made for a 180 × 180 × 180 mm printer.'),
    );
    expect((await settledRequest()).options.maxPieceMm?.width).toBe(246);
    expect(JSON.parse(items.get(SETTINGS_KEY) ?? '{}')).toMatchObject({ bedWidthMm: 256 });

    await press('Use that printer');
    expect(host.textContent).not.toContain('This kit was made for');
    expect((await settledRequest()).options.maxPieceMm?.width).toBe(170);
  });

  it('is not a step of Undo', async () => {
    await solvedExample();
    await press(/^More options/);
    await press('Shuffle the blocks');
    await press(/^180 mm bed/);
    await press('Undo');
    expect(button(/^180 mm bed/).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('when the kit cannot be made', () => {
  const dialog = (): string => host.querySelector('dialog')?.textContent ?? '';

  it('says so if the count fails, and counts again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await solvedExample();
    exporter.fault = new RangeError('Invalid array length');
    await press('Download');
    await until('the answer', () => dialog().includes("The kit couldn't be made."));
    expect(dialog()).not.toContain('Invalid array length');
    expect(dialog()).not.toContain('Counting');
    exporter.fault = null;
    await press('Try again');
    await until('the summary', () => dialog().includes('Print plates'));
    await press('Download the kit');
    await until('the download', () => downloads.length > 0);
  });

  it('offers to load the page again when a part of it did not come', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await solvedExample();
    vi.doMock('./export/index', () => {
      throw new TypeError('Failed to fetch dynamically imported module: http://localhost/x.js');
    });
    vi.resetModules();
    await press('Download');
    await until('the answer', () => dialog().includes("The kit couldn't be made."));
    expect(dialog()).toContain('A part of this page did not load.');
    expect(dialog()).not.toMatch(/http|module/);
    expect(buttons('Reload the page')).toHaveLength(1);
    vi.doUnmock('./export/index');
  });
});

describe('the Download summary', () => {
  it('lists a block that does not fit the printer', async () => {
    await solvedExample((a) => ({
      ...a,
      pieces: a.pieces.map((p, i) =>
        i > 0 ? p : { ...p, footprint: p.footprint.map((v) => ({ x: v.x * 12, y: v.y * 12 })) },
      ),
    }));
    await press('Download');
    await until('the summary', () => host.textContent.includes('Print plates'));
    expect(host.querySelector('dialog')?.textContent).toMatch(
      /1 block does not fit the printer\. Block \d+ is too big/,
    );
    await press('Close');
    expect(host.querySelector('dialog')).toBeNull();
    expect(downloads).toHaveLength(0);
  });
});
