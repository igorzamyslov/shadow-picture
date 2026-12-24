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
import type * as Exporters from './export/index';
import { type LoadedPicture } from './io/imageLoader';
import { crc32 } from './io/zip';
import { SETTINGS_KEY } from './ui/persist';
import { maskToRaster } from './ui/pictures';
import { DEFAULT_SETTINGS } from './ui/settings';
import { type Viewer3DProps } from './ui/Viewer3D';
import { type SolveRequest, type WorkerMessage } from './worker/solve.worker';

const reads = vi.hoisted(() => new Map<string, (loaded: unknown) => void>());
const refusals = vi.hoisted(() => new Map<string, (error: Error) => void>());
/** Thrown by the count, when a test says so. */
const exporter = vi.hoisted((): { fault: Error | null } => ({ fault: null }));
const viewer = vi.hoisted((): { props: unknown } => ({ props: null }));

vi.mock('./ui/Viewer3D', () => ({
  Viewer3D: (props: Viewer3DProps): null => {
    viewer.props = props;
    return null;
  },
}));

/** A picture's pixels written out as its "file", in place of the PNG this DOM cannot make. */
const RAW = 'data:image/png;base64,';
function rawUrl({ width, height, data }: RasterImage): string {
  const bytes = new Uint8Array(4 + data.length);
  new DataView(bytes.buffer).setUint16(0, width);
  new DataView(bytes.buffer).setUint16(2, height);
  bytes.set(data, 4);
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return RAW + btoa(text);
}

vi.mock('./io/imageLoader', async (original) => ({
  ...(await original<object>()),
  // This DOM draws no canvas, and an empty address for a thumbnail is a warning on every draw.
  rasterToDataUrl: (image: RasterImage, maxSize?: number) =>
    maxSize === undefined ? rawUrl(image) : 'data:,',
  maskToDataUrl: () => 'data:,',
  // A file is read when the test says so (`finishReading`); one out of a kit is read at once.
  readPictureFile: async (file: File): Promise<unknown> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length < 8) {
      return new Promise((resolve, reject) => {
        reads.set(file.name, resolve);
        refusals.set(file.name, reject);
      });
    }
    const view = new DataView(bytes.buffer);
    const image: RasterImage = {
      width: view.getUint16(0),
      height: view.getUint16(2),
      data: new Uint8ClampedArray(bytes.slice(4)),
    };
    return { image, original: image, small: null, source: rawUrl(image) } satisfies LoadedPicture;
  },
}));

vi.mock('./export/index', async (original) => {
  const real = await original<typeof Exporters>();
  const summariseKit: typeof real.summariseKit = (...args) => {
    if (exporter.fault) throw exporter.fault;
    return real.summariseKit(...args);
  };
  return { ...real, summariseKit };
});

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

type ErrorCode = Extract<WorkerMessage, { kind: 'error' }>['code'];
async function fail(
  worker: StubWorker,
  request: SolveRequest,
  message: string,
  code?: ErrorCode,
): Promise<void> {
  await act(async () => {
    worker.onmessage?.({
      data: { kind: 'error', id: request.id, message, ...(code ? { code } : {}) },
    });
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

/** The request for what the page holds now, once the pause after the last change is over. */
async function settledRequest(): Promise<SolveRequest> {
  await pause(400);
  const request = asked().at(-1);
  if (!request) throw new Error('no request');
  return request;
}

/** Everything a request asks for, short enough to compare: a mask is a million pixels. */
function digest({ options }: SolveRequest): string {
  const { target, silhouette, ...rest } = options;
  return JSON.stringify([
    rest,
    [target, silhouette].map((m) => m && [m.width, m.height, crc32(new Uint8Array(m.data))]),
  ]);
}

function field(label: string): HTMLInputElement {
  const l = [...host.querySelectorAll('label')].find((x) => x.textContent.startsWith(label));
  const input = l && (l.querySelector('input') ?? document.getElementById(l.htmlFor));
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

const chosen = (name: string): File => new File(['x'], name, { type: 'image/png' });
async function drop(file: File): Promise<void> {
  await act(async () => {
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types: ['Files'], files: [file], items: [] } });
    window.dispatchEvent(event);
    await Promise.resolve();
  });
}
/** Drop it on a field of the rail, not anywhere on the page. */
async function dropOn(what: 'silhouette', file: File): Promise<void> {
  await act(async () => {
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types: ['Files'], files: [file], items: [] } });
    host.querySelector(`[data-drop="${what}"]`)?.dispatchEvent(event);
    await Promise.resolve();
  });
}
async function finishReading(
  name: string,
  small: LoadedPicture['small'] = null,
  image = maskToRaster({ width: 2, height: 2, data: Uint8Array.from([0, 1, 0, 0]) }),
): Promise<void> {
  await until(`${name} to be read`, () => reads.has(name));
  await act(async () => {
    reads.get(name)?.({ image, original: image, small, source: rawUrl(image) });
    await Promise.resolve();
  });
}
const shownName = (): string => host.querySelector('.hd-name')?.textContent ?? '';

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
  viewer.props = null;
  items.clear();
  reads.clear();
  refusals.clear();
  exporter.fault = null;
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

describe('a size for a wall or a ceiling', () => {
  const last = (): SolveOptions => {
    const request = asked().at(-1);
    if (!request) throw new Error('no request');
    return request.options;
  };

  it('is typed in metres or pressed, and takes the light with it', async () => {
    await solvedExample();
    await type('Longer side', '2,4 m');
    expect(field('Longer side').value).toBe('2.4 m');
    await settledRequest();
    expect(last().scene).toMatchObject({ board: { width: 2400 }, lamp: { heightMm: 98 } });
    // Never more than 800 pixels a side, whatever the size.
    expect(last().target.width).toBe(800);

    await press('3 m');
    expect(button('3 m').getAttribute('aria-pressed')).toBe('true');
    await settledRequest();
    expect(last().scene).toMatchObject({ board: { width: 3000 }, lamp: { heightMm: 110 } });
    expect(JSON.parse(items.get(SETTINGS_KEY) ?? '{}')).toMatchObject({ boardLongMm: 3000 });

    await type('Longer side', '3 yards');
    expect(host.textContent).toContain('Not a size. Type it like 400 mm, 1.5 m or 4 ft.');
    await pause(400);
    expect(last().scene.board.width).toBe(3000);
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
    expect(last().scene.lamp.socketRadiusMm).toBe(50);
    // The kit is for that place too: its guide, and the width the blocks were kept clear of.
    await reply(StubWorker.last, await settledRequest());
    await press('Download');
    await until('the summary', () => host.textContent.includes('Print plates'));
    await press('Download the kit');
    await until('the download', () => downloads.length > 0);
    const kit = new TextDecoder().decode(await downloads[0]?.blob.arrayBuffer());
    expect(kit).toMatch(/"mounting":\s*"surface"/);
    expect(kit).toContain('At most 100 mm wide');
    await press('A board with a hole for the lamp');
    await settledRequest();
    expect(last().scene.lamp.socketRadiusMm).toBeUndefined();
  });

  it('leaves a height the person typed, says when it is far off, and goes back on request', async () => {
    await solvedExample();
    await press(/^More options/);
    await type('Height of the light', '45');
    await press('3 m');
    await settledRequest();
    expect(last().scene.lamp.heightMm).toBe(45);
    expect(host.querySelector('.notes')?.textContent).toContain('Your light is low for this size.');
    await press('Use 110 mm');
    expect(host.querySelector('.notes')?.textContent ?? '').not.toContain('Your light is low');
    await press('40 cm');
    await settledRequest();
    expect(last().scene.lamp.heightMm).toBe(40);
  });

  it('keeps the slider where it is, for the range of the new size', async () => {
    await solvedExample();
    await slide('Cluster size', [0.8]);
    await press('1.5 m');
    await settledRequest();
    expect(field('Cluster size').value).toBe('0.8');
    expect(last().clusterPosition).toBe(0.8);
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

/** A square of one grey on another, in a picture of `size` pixels. */
function greySquare(shape: number, ground: number, size = 100, side = 60): RasterImage {
  const data = new Uint8ClampedArray(size * size * 4);
  const from = (size - side) / 2;
  for (let i = 0; i < size * size; i++) {
    const [x, y] = [i % size, Math.floor(i / size)];
    const inside = x >= from && x < from + side && y >= from && y < from + side;
    const v = inside ? shape : ground;
    data.set([v, v, v, 255], i * 4);
  }
  return { width: size, height: size, data };
}
const darkShare = ({ options }: SolveRequest): number =>
  options.target.data.reduce((n, v) => n + v, 0) / options.target.data.length;

async function slide(label: string, values: readonly number[], end = 'pointerup'): Promise<void> {
  const input = field(label);
  for (const v of values) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        input,
        String(v),
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  }
  await act(async () => {
    input.dispatchEvent(new Event(end, { bubbles: true }));
    await Promise.resolve();
  });
}
async function tick(label: string): Promise<void> {
  await act(async () => {
    field(label).click();
    await Promise.resolve();
  });
}
async function key(k: string, more: KeyboardEventInit, on: EventTarget = document.body) {
  await act(async () => {
    on.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }),
    );
    await Promise.resolve();
  });
}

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

describe('a kit opened again', () => {
  it('gives the same blocks', async () => {
    await press(/^Head and heart/);
    await press('Shuffle the blocks');
    await slide('How many blocks', [0.4]);
    await tick('Invert the silhouette');
    await tick('Invert the silhouette');
    const first = await settledRequest();
    await reply(StubWorker.last, first);
    await press('Download');
    await until('the summary', () => host.textContent.includes('Print plates'));
    await press('Download the kit');
    await until('the download', () => downloads.length > 0);
    const blob = downloads[0]?.blob ?? new Blob();

    for (let i = 0; i < 3; i++) await press('Undo');
    await press(/^Reset|^Head$/);
    await drop(new File([blob], 'head-shadow-kit.zip', { type: 'application/zip' }));
    await until('the kit', () => field('How many blocks').value === '0.4');
    const again = await settledRequest();
    expect(again === first).toBe(false);
    expect(digest(again)).toBe(digest(first));
    const kit = (r: SolveRequest): number =>
      crc32(new TextEncoder().encode(JSON.stringify(solve(r.options))));
    expect(kit(again)).toBe(kit(first));
  }, 60_000);

  it('says plainly when the file is not one', async () => {
    await solvedExample();
    await drop(new File(['{}'], 'notes.json', { type: 'application/json' }));
    await until('the answer', () => host.textContent.includes("The kit couldn't be opened."));
    expect(host.textContent).toContain("That file isn't a kit from this app.");
    expect(shownName()).toBe('Head (example)');
  });
});

describe('the printer', () => {
  it('stays the person’s own when somebody else’s kit is opened, and is offered theirs', async () => {
    await solvedExample();
    await press(/^More options/);
    await press(/^180 mm bed/);
    await reply(StubWorker.last, await settledRequest());
    await press('Download');
    await until('the summary', () => host.textContent.includes('Print plates'));
    await press('Download the kit');
    await until('the download', () => downloads.length > 0);
    const blob = downloads[0]?.blob ?? new Blob();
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
    await press(/^Head and heart/);
    await dropOn('silhouette', chosen('plain.png'));
    await finishReading('plain.png', null, greySquare(0, 0));
    expect(heading()).toBe('This silhouette is one plain colour');
    await press('Remove the silhouette');
    expect((await settledRequest()).options.silhouette).toBeUndefined();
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
    await act(async () => {
      root.unmount();
      root = createRoot(host);
      root.render(<App />);
      await Promise.resolve();
    });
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
