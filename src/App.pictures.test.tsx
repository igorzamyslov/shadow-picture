// @vitest-environment happy-dom
/** Choosing pictures, how they are read, and the ones that will not do. See `App.testutil.tsx`. */

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  asked,
  button,
  buttons,
  chosen,
  darkShare,
  drop,
  dropOn,
  field,
  finishReading,
  greySquare,
  heading,
  matching,
  host,
  items,
  nextRequest,
  pause,
  press,
  refusals,
  reply,
  settledRequest,
  shownName,
  slide,
  solvedExample,
  StubWorker,
  tick,
  until,
} from './App.testutil';
import { EXAMPLES } from './ui/examples';
import { SETTINGS_KEY } from './ui/persist';

describe('choosing pictures', () => {
  it('keeps the picture dropped last, though an earlier one takes longer to read', async () => {
    await drop(chosen('first.png'));
    await drop(chosen('second.png'));
    await finishReading('second.png');
    expect(shownName()).toBe('second.png');
    await finishReading('first.png');
    expect(shownName()).toBe('second.png');
  });

  it('says that a tiny picture gives a stepped outline', async () => {
    await drop(chosen('icon.png'));
    await finishReading('icon.png', { width: 32, height: 24 });
    expect(host.textContent).toContain('It is 32 × 24 pixels');
  });

  it('changes to another example from the small ones beside it, silhouette and all', async () => {
    await press('Hare and moon');
    expect(shownName()).toBe('Hare');
    expect(buttons('Remove silhouette')).toHaveLength(1);
    const group = host.querySelector('.rail-picker');
    const names = [...(group?.querySelectorAll('button') ?? [])].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(names).toEqual(EXAMPLES.map((e) => e.name));
    await press('Horse');
    expect(shownName()).toBe('Horse');
    expect(buttons('Remove silhouette')).toHaveLength(0);
    await press('Undo');
    expect(shownName()).toBe('Hare');
    expect(buttons('Remove silhouette')).toHaveLength(1);
  });

  it('puts the keyboard on the way to a new silhouette after Remove', async () => {
    await press(/^Portrait and heart/);
    await press('Remove silhouette');
    expect(document.activeElement?.textContent).toBe('Choose a file for the silhouette');
  });
});

describe('how a picture is read', () => {
  it('finds a pale shape by itself, and lets the person choose and go back', async () => {
    await drop(chosen('pale.png'));
    await finishReading('pale.png', null, greySquare(150, 220));
    expect(darkShare(await nextRequest(0))).toBeCloseTo(0.74, 1);

    await slide('What counts as dark', [160, 240]);
    // All of it is dark now: nothing round the shape is left to cut off either.
    expect(darkShare(await nextRequest(1))).toBe(1);
    await press('Back to automatic for what counts as dark in the picture');
    expect(darkShare(await nextRequest(2))).toBeCloseTo(0.74, 1);
  });

  it('gives each new picture its own threshold', async () => {
    await drop(chosen('a.png'));
    await finishReading('a.png', null, greySquare(0, 255));
    await slide('What counts as dark', [40]);
    await drop(chosen('b.png'));
    await finishReading('b.png', null, greySquare(150, 220));
    expect(darkShare(await settledRequest())).toBeCloseTo(0.74, 1);
    expect(items.get(SETTINGS_KEY)).not.toContain('threshold');
  });

  it('cuts off empty margins, and keeps them when asked', async () => {
    await drop(chosen('far.png'));
    await finishReading('far.png', null, greySquare(0, 255, 200, 40));
    expect(darkShare(await nextRequest(0))).toBeGreaterThan(0.6);
    await tick("Keep the picture's own margins");
    expect(darkShare(await nextRequest(1))).toBeCloseTo(0.04, 2);
  });
});

describe('a picture that comes out as specks', () => {
  it('leads to what counts as dark, not to a bigger size', async () => {
    const image = greySquare(0, 255, 200, 40);
    for (let i = 0; i < 200 * 200; i++) {
      const [x, y] = [i % 200, Math.floor(i / 200)];
      if (x % 20 < 10 && y % 20 < 10) image.data.set([0, 0, 0, 255], i * 4);
    }
    await drop(chosen('leaves.png'));
    await finishReading('leaves.png', null, image);
    await reply(StubWorker.last, await nextRequest(0), (a) => ({
      ...matching(0.5)(a),
      reasons: [{ code: 'picture-too-small', scaleNeeded: 1.4 }],
    }));
    expect(host.querySelector('.notes strong')?.textContent).toBe(
      'The picture came out as specks, not as one shape.',
    );
    expect(buttons(/^Make the picture/)).toHaveLength(0);
    await press('Change what counts as dark');
    expect(document.activeElement === field('What counts as dark')).toBe(true);
    expect(host.querySelector('.notes strong')?.textContent).toContain('specks');
  });
});

describe('a file that cannot be read', () => {
  const broken = (): Error => new TypeError("Cannot read properties of undefined (reading 'x')");
  const refuseReading = async (name: string, error: Error): Promise<void> => {
    await until(`${name} to be read`, () => refusals.has(name));
    await act(async () => {
      refusals.get(name)?.(error);
      await Promise.resolve();
    });
  };
  const alerts = (): string[] =>
    [...host.querySelectorAll('.ws-stage [role="alert"].k-notice')].map((e) => e.textContent);

  it('is said over the view, stays until it is dealt with, and never in a developer’s words', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await solvedExample();
    await drop(chosen('odd.png'));
    await refuseReading('odd.png', broken());
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toContain("The picture couldn't be opened.");
    expect(host.textContent).not.toContain('Cannot read');
    expect(log).toHaveBeenCalled();
    // No × on it: the way on is one of its two buttons.
    expect(buttons('Hide this note')).toHaveLength(0);
    expect(buttons('Choose another picture')).toHaveLength(1);
    await press('Keep what is here');
    expect(alerts()).toHaveLength(0);
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('goes when another picture comes', async () => {
    await solvedExample();
    await drop(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(alerts()[0]).toContain("That isn't a picture");
    await drop(chosen('good.png'));
    await finishReading('good.png');
    expect(alerts()).toHaveLength(0);
  });
});

describe('a picture of one plain colour', () => {
  it.each([
    ['white', 255],
    ['black', 0],
  ])('is said to be one when it is all %s, and nothing is made of it', async (_name, grey) => {
    await drop(chosen('plain.png'));
    await finishReading('plain.png', { width: 32, height: 24 }, greySquare(grey, grey));
    await pause(400);
    expect(asked()).toHaveLength(0);
    expect(heading()).toBe('This picture is one plain colour');
    expect(host.textContent).not.toContain('light shape on a dark ground');
    expect(host.querySelector('.notes')).toBeNull();
    const offered = [...host.querySelectorAll('.k-status button:not([aria-pressed])')].map(
      (b) => b.textContent,
    );
    expect(offered).toEqual(['Choose another picture']);
    expect(() => field('What counts as dark')).toThrow();
    const blocked = button('Download');
    expect(blocked.getAttribute('aria-disabled')).toBe('true');
    const why = document.getElementById(blocked.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toContain('one plain colour');
  });

  it('is told of a silhouette too, which can go', async () => {
    await press(/^Portrait and heart/);
    await dropOn('silhouette', chosen('plain.png'));
    await finishReading('plain.png', null, greySquare(0, 0));
    expect(heading()).toBe('This silhouette is one plain colour');
    await press('Remove the silhouette');
    expect((await settledRequest()).options.silhouette).toBeUndefined();
  });
});
