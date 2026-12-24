// @vitest-environment happy-dom
/**
 * The app as a person uses it, from a picture to a downloaded kit, with the three things this DOM
 * cannot do stubbed: the worker (each request is answered by hand, with a real solve), the 3D
 * view (WebGL) and the reading of a picture file (the DOM here decodes none).
 */

import { act } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { type RasterImage } from './core/raster';
import { type SolveOptions, solve } from './core/solve';
import { type Assembly } from './core/types';
import { type LoadedPicture } from './io/imageLoader';
import { SETTINGS_KEY } from './ui/persist';
import { maskToRaster } from './ui/pictures';
import { DEFAULT_SETTINGS } from './ui/settings';
import { type Viewer3DProps } from './ui/Viewer3D';
import { type SolveRequest, type WorkerMessage } from './worker/solve.worker';

const reads = vi.hoisted(() => new Map<string, (loaded: unknown) => void>());
const viewer = vi.hoisted((): { props: unknown } => ({ props: null }));

vi.mock('./ui/Viewer3D', () => ({
  Viewer3D: (props: Viewer3DProps): null => {
    viewer.props = props;
    return null;
  },
}));

vi.mock('./io/imageLoader', async (original) => ({
  ...(await original<object>()),
  // This DOM draws no canvas, and an empty address for a thumbnail is a warning on every draw.
  rasterToDataUrl: () => 'data:,',
  maskToDataUrl: () => 'data:,',
  // A file is read when the test says so (`finishReading`).
  readPictureFile: (file: File): Promise<unknown> =>
    new Promise((resolve) => {
      reads.set(file.name, resolve);
    }),
}));

/** Every worker made, in order. It answers only when told to. */
class StubWorker {
  static all: StubWorker[] = [];
  static get last(): StubWorker {
    const w = StubWorker.all.at(-1);
    if (!w) throw new Error('no worker yet');
    return w;
  }
  onmessage: ((e: { readonly data: WorkerMessage }) => void) | null = null;
  onerror: ((e: { readonly message: string }) => void) | null = null;
  readonly requests: SolveRequest[] = [];
  terminated = false;
  constructor() {
    StubWorker.all.push(this);
  }
  postMessage(request: SolveRequest): void {
    this.requests.push(request);
  }
  terminate(): void {
    this.terminated = true;
  }
}

/** Every request posted to any worker, oldest first. */
const asked = (): SolveRequest[] => StubWorker.all.flatMap((w) => w.requests);

let solved: Assembly | null = null;
/** One real solve serves every test: only its report and figures are varied. */
function realAssembly(options: SolveOptions): Assembly {
  solved ??= solve(options);
  return { ...solved, scene: { ...solved.scene, board: options.scene.board } };
}

const PIXEL: RasterImage = { width: 1, height: 1, data: new Uint8ClampedArray(4) };

async function reply(
  worker: StubWorker,
  request: SolveRequest,
  change: (a: Assembly) => Assembly = (a) => a,
): Promise<void> {
  const assembly = change(realAssembly(request.options));
  await act(async () => {
    worker.onmessage?.({
      data: { kind: 'solved', id: request.id, assembly, litBoard: PIXEL, elapsedMs: 5 },
    });
    await Promise.resolve();
  });
}

const matching = (share: number) => (a: Assembly) => ({
  ...a,
  metrics: { ...a.metrics, iouBeyondCluster: share },
});

async function fail(worker: StubWorker, request: SolveRequest, message: string): Promise<void> {
  await act(async () => {
    worker.onmessage?.({ data: { kind: 'error', id: request.id, message } });
    await Promise.resolve();
  });
}

let root: Root;
let host: HTMLElement;

const heading = (): string => host.querySelector('h1')?.textContent ?? '';
const status = (): string => host.querySelector('[data-region="status"]')?.textContent ?? '';
const buttons = (name: string | RegExp): HTMLButtonElement[] =>
  [...host.querySelectorAll('button')].filter((b) => {
    const label = (b.getAttribute('aria-label') ?? b.textContent).trim();
    return typeof name === 'string' ? label === name : name.test(label);
  });
function button(name: string | RegExp): HTMLButtonElement {
  const [found] = buttons(name);
  if (!found) throw new Error(`no button ${String(name)} in: ${host.textContent}`);
  return found;
}
async function press(name: string | RegExp): Promise<void> {
  await act(async () => {
    button(name).click();
    await Promise.resolve();
  });
}

/** Wait, letting React and the debounce run, until `check` holds. */
async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  if (!check()) throw new Error(`waited for ${what}; the page says: ${host.textContent}`);
}
const pause = (ms: number): Promise<void> =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

/** The next request after the `n` already posted. */
async function nextRequest(n: number): Promise<SolveRequest> {
  await until(`request ${String(n + 1)}`, () => asked().length > n);
  const request = asked()[n];
  if (!request) throw new Error('no request');
  return request;
}

function field(label: string): HTMLInputElement {
  const l = [...host.querySelectorAll('label')].find((x) => x.textContent.startsWith(label));
  const input = l && document.getElementById(l.htmlFor);
  if (!(input instanceof HTMLInputElement)) throw new Error(`no field ${label}`);
  return input;
}
async function type(label: string, value: string): Promise<void> {
  const input = field(label);
  await act(async () => {
    input.focus();
    // React listens for the native setter's change, not for an assignment to its own tracker.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await Promise.resolve();
  });
}

/** Open the page, choose the example and answer its solve. */
async function solvedExample(change?: (a: Assembly) => Assembly): Promise<void> {
  await press(/^Head(?!.*heart)/);
  await reply(StubWorker.last, await nextRequest(0), change);
}

const items = new Map<string, string>();
const downloads: { readonly name: string; readonly blob: Blob }[] = [];

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Worker', StubWorker);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => items.set(k, v),
    removeItem: (k: string) => items.delete(k),
  });
  StubWorker.all = [];
  items.clear();
  reads.clear();
  downloads.length = 0;
  let latest: Blob = new Blob();
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    if (b instanceof Blob) latest = b;
    return 'blob:kit';
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ name: this.download, blob: latest });
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<App />);
    await Promise.resolve();
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    await Promise.resolve();
  });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('from a picture to a kit', () => {
  it('solves an example, says how well it matches and downloads a zip', async () => {
    expect(heading()).toBe('Make a picture out of shadow');
    await press(/^Head(?!.*heart)/);
    expect(heading()).toBe('Working out the blocks…');
    // The button that chose the picture is gone: the keyboard is on the heading, not on the page.
    expect(document.activeElement?.tagName).toBe('H1');
    expect(button('Download').getAttribute('aria-disabled')).toBe('true');

    await reply(StubWorker.last, await nextRequest(0));
    expect(heading()).toMatch(/^The shadow matches \d+(\.\d)? % of the picture$/);
    expect(button('Download').getAttribute('aria-disabled')).toBeNull();

    await press('Download');
    await until('the download', () => downloads.length > 0);
    expect(downloads[0]?.name).toMatch(/-shadow-kit\.zip$/);
    const bytes = new Uint8Array(await (downloads[0]?.blob ?? new Blob()).arrayBuffer());
    expect(String.fromCharCode(...bytes.subarray(0, 2))).toBe('PK');
    expect(new TextDecoder('latin1').decode(bytes)).toContain('assembly.md');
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
    await fail(StubWorker.last, await nextRequest(0), 'silhouette is empty: the mosaic needs…');
    expect(status()).toContain('The silhouette has nothing dark in it.');
    expect(buttons('Invert the silhouette')).toHaveLength(1);
    await press('Remove the silhouette');
    expect((await nextRequest(1)).options.silhouette).toBeUndefined();
  });
});

describe('choosing pictures', () => {
  const chosen = (name: string): File => new File(['x'], name, { type: 'image/png' });
  async function drop(file: File): Promise<void> {
    await act(async () => {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.assign(event, { dataTransfer: { types: ['Files'], files: [file], items: [] } });
      window.dispatchEvent(event);
      await Promise.resolve();
    });
  }
  async function finishReading(name: string, small: LoadedPicture['small'] = null): Promise<void> {
    const image = maskToRaster({ width: 2, height: 2, data: Uint8Array.from([0, 1, 0, 0]) });
    await act(async () => {
      reads.get(name)?.({ image, original: image, small } satisfies LoadedPicture);
      await Promise.resolve();
    });
  }
  const shownName = (): string => host.querySelector('.hd-name')?.textContent ?? '';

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

  it('puts the keyboard on the way to a new silhouette after Remove', async () => {
    await press(/^Head and heart/);
    await press('Remove silhouette');
    expect(document.activeElement?.textContent).toBe('Choose a file for the silhouette');
  });
});

describe('a lamp that cannot work', () => {
  it('is not solved or stored: the page says what it needs, and does it', async () => {
    await solvedExample();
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
    await press('Where I put it');
    await type('Across', '900');
    expect(host.textContent).toContain('Must be between -200 and 200 mm.');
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

describe('the notes under the view', () => {
  const FEATURE = { run: 2, reason: '' };
  /** Four notes: small for the lamp, out of reach, parts left out, parts half drawn. */
  const noted = (a: Assembly): Assembly => ({
    ...a,
    metrics: { ...a.metrics, spill: 0 },
    report: {
      ...a.report,
      lampGate: { scaleNeeded: 1.5 },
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
      else expect(at?.tagName).toBe('H1');
    }
  });

  it('come after the view, so they never push it down', async () => {
    await solvedExample(noted);
    const frame = host.querySelector('.frame');
    const notes = host.querySelector('.notes');
    if (!frame || !notes) throw new Error('no frame or notes');
    expect(frame.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('enlarge the board once, however often the fix is pressed', async () => {
    await solvedExample(noted);
    await press('Use a 600 mm board');
    await press('Use a 600 mm board');
    const { board } = (await nextRequest(1)).options.scene;
    expect(Math.max(board.width, board.height)).toBe(600);
  });
});

describe('the 3D view', () => {
  it('gets the solved blocks', async () => {
    await solvedExample();
    await until('the view', () => viewer.props !== null);
    expect((viewer.props as Viewer3DProps).assembly?.pieces.length).toBeGreaterThan(0);
  });
});
