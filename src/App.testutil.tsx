/**
 * The app as a person uses it, for the App tests: the page mounted fresh for each test, with the
 * three things this DOM cannot do stubbed: the worker (each request is answered by hand, with a
 * real solve), the 3D view (WebGL) and the reading of a picture file (the DOM here decodes none).
 *
 * Importing this file sets all of that up, so a test file imports nothing of the app before it. The
 * page's timers run on a clock the tests move: the pause before a solve costs them no time.
 */

import { act } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import { App } from './App';
import { fixtureMask } from './core/fixtures';
import { type RasterImage, gridAtResolution } from './core/raster';
import { defaultScene } from './core/scene';
import { type SolveOptions, defaultSolveOptions, solve } from './core/solve';
import { type Assembly } from './core/types';
import type * as Exporters from './export/index';
import { type LoadedPicture } from './io/imageLoader';
import { crc32 } from './io/zip';
import { PRINTER_ID } from './ui/fieldRules';
import { maskToRaster } from './ui/pictures';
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
/** One real solve, of the head, serves every test of a file: only its report and figures are varied. */
function realAssembly(options: SolveOptions): Assembly {
  if (!solved) {
    const scene = defaultScene(1, 400);
    const target = fixtureMask('head', gridAtResolution(scene.board, 1));
    solved = solve({ ...defaultSolveOptions(scene, target), solverMmPerPx: 1 });
  }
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

let root: Root | null = null;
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

/** Move the page's clock on, letting React and what waits on a promise run. */
const pause = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    // What is not on that clock (a module being loaded) gets its turn too.
    await new Promise((r) => setImmediate(r));
  });

/** How long, in real time, something may take before the test gives up on it. */
const GIVE_UP_MS = 10_000;
/** Move the clock on until `check` holds. */
async function until(what: string, check: () => boolean): Promise<void> {
  const end = Date.now() + GIVE_UP_MS;
  while (!check() && Date.now() < end) await pause(10);
  if (!check()) throw new Error(`waited for ${what}; the page says: ${host.textContent}`);
}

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
  await press('Cat');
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
const shownName = (): string => host.querySelector('.pic__name')?.textContent ?? '';

const items = new Map<string, string>();
const downloads: { readonly name: string; readonly blob: Blob }[] = [];

/** The page as it is on a visit; again for one that begins on another screen. */
async function mount(): Promise<void> {
  await act(async () => {
    root?.unmount();
    root = createRoot(host);
    root.render(<App />);
    await Promise.resolve();
  });
}

beforeEach(async () => {
  // Not the date: Undo joins changes by it.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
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
  await mount();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
    root = null;
    await Promise.resolve();
  });
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
const printer = (): HTMLSelectElement => {
  const list = document.getElementById(PRINTER_ID);
  if (!(list instanceof HTMLSelectElement)) throw new Error('no printer');
  return list;
};
/** Choose a printer by the side of its bed, or "other". */
async function choosePrinter(side: string): Promise<void> {
  await act(async () => {
    const list = printer();
    list.value = side;
    list.dispatchEvent(new Event('change', { bubbles: true }));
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

/** Through the summary to the saved zip. */
async function downloadKit(): Promise<Blob> {
  await press('Download');
  await until('the summary', () => host.textContent.includes('Print plates'));
  await press('Download the kit');
  await until('the download', () => downloads.length > 0);
  return downloads[0]?.blob ?? new Blob();
}

/** What the last request asks for. */
function lastOptions(): SolveOptions {
  const request = asked().at(-1);
  if (!request) throw new Error('no request');
  return request.options;
}

// Listed here, as vi.hoisted allows no `export` in front.
export {
  reads,
  refusals,
  exporter,
  viewer,
  StubWorker,
  asked,
  reply,
  matching,
  fail,
  host,
  heading,
  status,
  buttons,
  button,
  press,
  pause,
  until,
  nextRequest,
  settledRequest,
  digest,
  field,
  type,
  solvedExample,
  chosen,
  drop,
  dropOn,
  finishReading,
  shownName,
  items,
  downloads,
  mount,
  greySquare,
  darkShare,
  slide,
  printer,
  choosePrinter,
  tick,
  key,
  downloadKit,
  lastOptions,
};
