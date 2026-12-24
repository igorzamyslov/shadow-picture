// @vitest-environment happy-dom
/** Answers and failures, notes, Undo, the views and the phone. See `App.testutil.tsx`. */

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  button,
  buttons,
  chosen,
  drop,
  fail,
  field,
  finishReading,
  greySquare,
  heading,
  host,
  key,
  matching,
  mount,
  nextRequest,
  press,
  reply,
  shownName,
  slide,
  solvedExample,
  status,
  StubWorker,
  tick,
  type,
  until,
  viewer,
} from './App.testutil';
import { type Assembly } from './core/types';
import { type Viewer3DProps } from './ui/Viewer3D';

describe('answers and failures', () => {
  it('ignores the late reply of a solve that was superseded', async () => {
    await solvedExample(matching(0.9));
    await press('Shuffle the blocks');
    const old = await nextRequest(1);
    const oldWorker = StubWorker.last;
    await press('Shuffle the blocks');
    const latest = await nextRequest(2);
    expect(oldWorker.terminated).toBe(true);
    await reply(oldWorker, old, matching(0.7));
    expect(button('Download').getAttribute('aria-disabled')).toBe('true');
    await reply(StubWorker.last, latest, matching(0.8));
    expect(heading()).toBe('The shadow matches 80 % of the picture');
    await reply(oldWorker, old, matching(0.7));
    expect(heading()).toBe('The shadow matches 80 % of the picture');
  });

  it('recovers from a failure with Retry, and reads the failure out with its fix', async () => {
    await press(/^Head(?!.*heart)/);
    await fail(StubWorker.last, await nextRequest(0), 'boom');
    expect(heading()).toBe("The blocks couldn't be worked out");
    const alert = [...host.querySelectorAll('[role="alert"]')].map((e) => e.textContent).join();
    expect(alert).toContain('Retry, or try another picture.');
    expect(alert).not.toContain('boom');
    await press('Retry');
    expect(heading()).toBe('Working out the blocks…');
    expect(document.activeElement?.tagName).toBe('H1');
    await reply(StubWorker.last, await nextRequest(1));
    expect(heading()).toMatch(/^The shadow matches/);
  });

  it('starts a fresh worker when the script did not load', async () => {
    await press(/^Head(?!.*heart)/);
    await nextRequest(0);
    const dead = StubWorker.last;
    await act(async () => {
      dead.onerror?.({ message: '' });
      await Promise.resolve();
    });
    expect(status()).toContain('A part of this page did not load.');
    await press('Retry');
    expect(StubWorker.last).not.toBe(dead);
    await reply(StubWorker.last, await nextRequest(1));
    expect(heading()).toMatch(/^The shadow matches/);
  });

  it('never shows an old result as the state of a new request after a failure', async () => {
    await solvedExample(matching(0.98));
    await press('Shuffle the blocks');
    await fail(StubWorker.last, await nextRequest(1), 'boom');
    await press(/^Head and heart$/);
    expect(heading()).toBe('Working out the blocks…');
    await nextRequest(2);
    expect(heading()).toBe('Working out the blocks…');
  });

  it('names a silhouette with nothing dark in it, and takes it away', async () => {
    await press(/^Head and heart/);
    await fail(StubWorker.last, await nextRequest(0), 'x', 'silhouette-empty');
    expect(status()).toContain('The silhouette has nothing dark in it.');
    expect(buttons('Invert the silhouette')).toHaveLength(1);
    await press('Remove the silhouette');
    expect((await nextRequest(1)).options.silhouette).toBeUndefined();
  });
});

describe('the notes under the view', () => {
  const FEATURE = { run: 2, reason: '' };
  /** Four notes: small for the lamp, too fine, parts left out, parts half drawn. */
  const noted = (a: Assembly): Assembly => ({
    ...a,
    reasons: [
      { code: 'picture-too-small', scaleNeeded: 1.5 },
      { code: 'detail-too-fine', lostShare: 0.2, minWidthMm: 4 },
    ],
    metrics: { ...a.metrics, spill: 0 },
    report: {
      ...a.report,
      infeasibleBins: 30,
      droppedFeatures: [
        { ...FEATURE, bins: 10, uncoveredBins: 10 },
        { ...FEATURE, bins: 12, uncoveredBins: 12 },
        { ...FEATURE, bins: 12, uncoveredBins: 2 },
      ],
    },
  });
  const titles = (): string[] =>
    [...host.querySelectorAll('.notes strong')].map((e) => e.textContent);

  it('show three, then all, and hand the keyboard on when one is hidden', async () => {
    await solvedExample(noted);
    expect(titles()).toHaveLength(3);
    await press('Show all (4)');
    expect(titles()).toHaveLength(4);
    expect(titles()).toContain('2 separate parts of the picture are left out.');
    expect(button('Show fewer').getAttribute('aria-expanded')).toBe('true');

    for (let left = 3; left >= 0; left--) {
      await press('Hide this note');
      expect(titles()).toHaveLength(left);
      const at = document.activeElement;
      if (left > 0) expect(at?.getAttribute('aria-label')).toBe('Hide this note');
      else expect(at?.textContent).toBe('Show hidden notes (4)');
    }
    // Hidden is not gone: the notes still hold, and there is a way back to them.
    await press('Show hidden notes (4)');
    expect(titles()).toHaveLength(4);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Hide this note');
  });

  it('come after the view, so they never push it down', async () => {
    await solvedExample(noted);
    const frame = host.querySelector('.frame');
    const notes = host.querySelector('.notes');
    if (!frame || !notes) throw new Error('no frame or notes');
    expect(frame.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('enlarge the picture once, however often the fix is pressed', async () => {
    await solvedExample(noted);
    await press('Make the picture 600 mm');
    await press('Make the picture 600 mm');
    const { board } = (await nextRequest(1)).options.scene;
    expect(Math.max(board.width, board.height)).toBe(600);
  });
});

describe('undo and redo', () => {
  it('take a box ticked and another ticked at once back one at a time', async () => {
    await drop(chosen('far.png'));
    await finishReading('far.png', null, greySquare(0, 255, 200, 40));
    await tick("Keep the picture's own margins");
    await tick('Invert the picture');
    await press('Undo');
    expect(field('Invert the picture').checked).toBe(false);
    expect(field("Keep the picture's own margins").checked).toBe(true);
    await press('Undo');
    expect(field("Keep the picture's own margins").checked).toBe(false);
  });

  it('work from a number field whose value is in, and leave one being typed in its own', async () => {
    await solvedExample();
    await press(/^More options/);
    await type('Glow width', '10');
    const glow = field('Glow width');
    await key('z', { metaKey: true }, glow);
    expect(field('Glow width').value).toBe('8');
    await key('z', { metaKey: true, shiftKey: true }, glow);
    expect(field('Glow width').value).toBe('10');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(glow, '1');
      glow.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
    await key('z', { metaKey: true }, glow);
    expect(field('Glow width').value).toBe('1');
  });

  const blocks = (): string => field('How many blocks').value;

  it('take back a drag as one step, by button and by key', async () => {
    await solvedExample();
    const before = blocks();
    await slide('How many blocks', [0.6, 0.7, 0.8]);
    expect(blocks()).toBe('0.8');
    await press('Undo');
    expect(blocks()).toBe(before);
    await key('z', { ctrlKey: true, shiftKey: true });
    expect(blocks()).toBe('0.8');
    // Nudged with the arrow keys: each a change of its own, all one step.
    await slide('How many blocks', [0.85], 'keyup');
    await slide('How many blocks', [0.9], 'keyup');
    await key('z', { metaKey: true });
    expect(blocks()).toBe('0.8');
  });

  it('go through the silhouette, the shuffle and back to the first visit', async () => {
    await press(/^Head and heart/);
    await press('Remove silhouette');
    await press('Undo');
    expect(buttons('Remove silhouette')).toHaveLength(1);
    await press('Undo');
    expect(heading()).toBe('Make a picture out of shadow');
    expect(button('Undo').getAttribute('aria-disabled')).toBe('true');
    expect(button('Undo').title).toBe('Nothing to undo');
    await press('Redo');
    expect(shownName()).toBe('Head (example)');
  });

  it('take back Reset all, there or in the header', async () => {
    await solvedExample();
    await press(/^More options/);
    await type('Glow width', '10');
    await press(/^Reset all/);
    expect(field('Glow width').value).toBe('8');
    expect(buttons('Undo')).toHaveLength(2);
    await act(async () => {
      buttons('Undo')[1]?.click();
      await Promise.resolve();
    });
    expect(field('Glow width').value).toBe('10');
    expect(buttons('Undo')).toHaveLength(1);
  });
});

describe('the flat view', () => {
  /** The solved shadow with a hole of light burnt into the picture, far from the lamp. */
  const leaking = (a: Assembly): Assembly => {
    if (!a.shadow) return a;
    const { field: f } = a.shadow;
    const data = f.data.slice();
    const rows = Math.round(f.height * 0.2);
    for (let i = 0; i < f.width * rows; i++) data[i] = 0;
    for (let i = f.width * (f.height - rows); i < data.length; i++) data[i] = 0;
    return { ...a, shadow: { ...a.shadow, field: { ...f, data } } };
  };

  it('shows the shadow straight on with its faults, and what the marks mean', async () => {
    await solvedExample(leaking);
    await press('Flat');
    const canvas = host.querySelector('.flat canvas');
    expect(canvas?.getAttribute('aria-label')).toContain('Marked: light inside the picture');
    expect(host.querySelector('.legend')?.textContent).toBe(
      'Light inside the pictureShadow outside it',
    );
    await press('Lamp on');
    expect(host.querySelector('.flat')).toBeNull();
  });

  it('stands in where the 3D view cannot be drawn, and says so', async () => {
    await solvedExample();
    await until('the view', () => viewer.props !== null);
    await act(async () => {
      (viewer.props as Viewer3DProps).onFail();
      await Promise.resolve();
    });
    expect(host.querySelector('.flat canvas')).not.toBeNull();
    expect(host.textContent).toContain('The shadow is shown flat.');
    expect(button('Lamp on').getAttribute('aria-disabled')).toBe('true');
    expect(button('Download').getAttribute('aria-disabled')).toBeNull();
  });
});

describe('on a phone', () => {
  it('has the sliders in a sheet under the view', async () => {
    const real = globalThis.matchMedia.bind(globalThis);
    vi.stubGlobal('matchMedia', (q: string) =>
      q === '(width < 760px)'
        ? { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }
        : real(q),
    );
    await mount();
    expect(host.querySelector('.k-sheet')).toBeNull();
    await press(/^Head(?!.*heart)/);
    const sheet = host.querySelector('.k-sheet');
    expect(sheet?.querySelector('h2')?.textContent).toBe('Picture');
    await press('Picture, size and blocks');
    expect(sheet?.getAttribute('data-open')).toBe('true');
    await key('Escape', {}, field('How many blocks'));
    expect(sheet?.getAttribute('data-open')).toBe('false');
    expect(document.activeElement === button('Picture, size and blocks')).toBe(true);
  });
});

describe('the 3D view', () => {
  it('gets the solved blocks', async () => {
    await solvedExample();
    await until('the view', () => viewer.props !== null);
    expect((viewer.props as Viewer3DProps).assembly?.pieces.length).toBeGreaterThan(0);
  });
});
