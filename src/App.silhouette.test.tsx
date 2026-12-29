// @vitest-environment happy-dom
/** What a person may say of the silhouette: its size, and the lamp's place in it. See `App.testutil.tsx`. */

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  asked,
  button,
  buttons,
  downloadKit,
  drop,
  dropOn,
  chosen,
  finishReading,
  field,
  host,
  lastOptions,
  mount,
  press,
  reply,
  settledRequest,
  nextRequest,
  status,
  StubWorker,
  type,
} from './App.testutil';
import { type Assembly } from './core/types';

/** The solve as a silhouette's: the lamp a little right of and above its middle. */
const formed = (a: Assembly): Assembly => {
  const mask = lastOptions().silhouette;
  if (!mask) return a;
  return {
    ...a,
    mode: 'mosaic',
    report: { ...a.report, silhouetteMm: { width: 214, height: 130 } },
    placement: {
      lamp: { x: a.scene.lamp.x, y: a.scene.lamp.y },
      anchor: { x: 0.55 * mask.width, y: 0.46 * mask.height },
      mmPerPx: 1,
    },
  };
};
async function opened(): Promise<void> {
  await press(/^Portrait and heart/);
  await reply(StubWorker.last, await nextRequest(0), formed);
  await press(/^More options/);
}
const choices = (group: string): HTMLButtonElement[] => [
  ...(host.querySelector(`[role="group"][aria-label^="${group}"]`)?.querySelectorAll('button') ??
    []),
];
async function fix(group: string): Promise<void> {
  await act(async () => {
    choices(group)
      .find((b) => b.textContent === 'Fixed place')
      ?.click();
    await Promise.resolve();
  });
}
const IN_SILHOUETTE = 'Where the lamp goes in the silhouette';

describe('the largest silhouette size', () => {
  it('is empty until it is set, says the size there is, and goes back to automatic', async () => {
    await opened();
    const box = field('Largest silhouette size');
    expect(box.value).toBe('');
    expect(box.placeholder).toBe('Automatic');
    expect(host.textContent).toContain('The silhouette is 214 × 130 mm.');
    expect(status()).toContain('silhouette 214 × 130 mm');
    expect(lastOptions().silhouetteMaxMm).toBeUndefined();

    await type('Largest silhouette size', '15 cm');
    expect((await settledRequest()).options.silhouetteMaxMm).toBe(150);
    expect(box.value).toBe('150 mm');
    await press('Back to automatic for Largest silhouette size');
    expect(document.activeElement).toBe(box);
    expect((await settledRequest()).options.silhouetteMaxMm).toBeUndefined();

    await type('Largest silhouette size', '6 in');
    await type('Largest silhouette size', '');
    expect((await settledRequest()).options.silhouetteMaxMm).toBeUndefined();
    await type('Largest silhouette size', '5');
    expect(host.textContent).toContain('Must be between 30 mm and 10 m.');
  });

  it('is not asked without a silhouette, and goes with it', async () => {
    await opened();
    await type('Largest silhouette size', '150');
    await press('Remove silhouette');
    expect(host.textContent).not.toContain('Largest silhouette size');
    expect(host.textContent).not.toContain(IN_SILHOUETTE);
    expect(choices('Where the lamp goes')).toHaveLength(2);
    expect((await settledRequest()).options.silhouetteMaxMm).toBeUndefined();
    await press('Undo');
    expect((await settledRequest()).options.silhouetteMaxMm).toBe(150);
  });
});

describe("the lamp's place in the silhouette", () => {
  it('holds the spot the app found, and moves by keyboard and by click', async () => {
    await opened();
    const mask = lastOptions().silhouette;
    if (!mask) throw new Error('no silhouette');
    expect(lastOptions().silhouetteLamp).toBeUndefined();
    await fix(IN_SILHOUETTE);
    const held = (await settledRequest()).options.silhouetteLamp;
    expect(Math.abs((held?.x ?? 0) - 0.55 * mask.width)).toBeLessThan(1);
    expect(Math.abs((held?.y ?? 0) - 0.46 * mask.height)).toBeLessThan(1);
    // The lamp's place in the picture is still the app's.
    expect(lastOptions().autoLamp).toBe(true);

    await type('Across the silhouette', '0');
    expect((await settledRequest()).options.silhouetteLamp?.x).toBeCloseTo(mask.width / 2, 0);

    const picture = host.querySelector<HTMLElement>('.spot img');
    if (!picture) throw new Error('nothing to click');
    vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 200, 100));
    await act(async () => {
      picture.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 130, clientY: 60 }));
      await Promise.resolve();
    });
    expect(field('Across the silhouette').value).toBe('10');
    expect(field('Up the silhouette').value).toBe('10');
    // One click is one step back.
    await press('Undo');
    expect(field('Across the silhouette').value).toBe('0');

    await press(`Back to Best spot for ${IN_SILHOUETTE}`);
    expect((await settledRequest()).options.silhouetteLamp).toBeUndefined();
  });

  it('says so when the bulb cannot hide there', async () => {
    await opened();
    await fix(IN_SILHOUETTE);
    expect(host.querySelector('.spot-field [role="status"]')?.textContent).toBe('');
    await type('Across the silhouette', '50');
    expect(host.querySelector('.spot-field [role="status"]')?.textContent).toContain(
      'the nearest place where it can',
    );
  });

  it('is one for this silhouette: another gets its own best one', async () => {
    await opened();
    await fix(IN_SILHOUETTE);
    await type('Largest silhouette size', '150');
    await dropOn('silhouette', chosen('other.png'));
    await finishReading('other.png');
    const { options } = await settledRequest();
    expect(options.silhouetteLamp).toBeUndefined();
    expect(options.silhouetteMaxMm).toBe(150);
  });
});

it('a kit brings both back', async () => {
  await opened();
  await fix(IN_SILHOUETTE);
  await type('Across the silhouette', '-4');
  await type('Largest silhouette size', '180');
  const request = await settledRequest();
  await reply(StubWorker.last, request, formed);
  const kit = new File([await downloadKit()], 'cat-shadow-kit.zip');

  await mount();
  const before = asked().length;
  await drop(kit);
  await vi.waitFor(() => {
    expect(buttons('Download')).toHaveLength(1);
  });
  const again = await settledRequest();
  expect(asked().length).toBeGreaterThan(before);
  expect(again.options.silhouetteMaxMm).toBe(180);
  expect(again.options.silhouetteLamp).toEqual(request.options.silhouetteLamp);
  expect(button(/^More options/).textContent).toContain('2 changed');
});
