import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureMask } from '../core/fixtures';
import { createMask, gridAtResolution } from '../core/raster';
import { defaultScene } from '../core/scene';
import { type SolveOptions, defaultSolveOptions } from '../core/solve';
import { litBoardRgba } from './litBoard';
import { type SolveRequest, type WorkerMessage } from './solve.worker';

/** What the module sees as its worker scope. */
const scope: {
  onmessage: ((event: MessageEvent<SolveRequest>) => void) | null;
  postMessage: (message: WorkerMessage, options?: { transfer: ArrayBuffer[] }) => void;
} = { onmessage: null, postMessage: () => undefined };

const sent: { message: WorkerMessage; transfer: readonly ArrayBuffer[] }[] = [];

function ask(id: number, options: SolveOptions): WorkerMessage {
  scope.onmessage?.({ data: { kind: 'solve', id, options } } as MessageEvent<SolveRequest>);
  const last = sent.at(-1);
  if (!last) throw new Error('no reply');
  return last.message;
}

const scene = defaultScene(1, 200);
const target = fixtureMask('disc', gridAtResolution(scene.board, 1));
const options: SolveOptions = {
  ...defaultSolveOptions(scene, target),
  solverMmPerPx: 1,
  metricsMmPerPx: 2,
};

describe('solve worker', () => {
  beforeAll(async () => {
    vi.stubGlobal('self', scope);
    scope.postMessage = (message, opts) => {
      sent.push({ message, transfer: opts?.transfer ?? [] });
    };
    await import('./solve.worker');
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    sent.length = 0;
  });

  it('answers a request once, under its own id, with the scored shadow as the lit board', () => {
    const reply = ask(41, options);
    expect(sent).toHaveLength(1);
    expect([reply.kind, reply.id]).toEqual(['solved', 41]);
    if (reply.kind !== 'solved') throw new Error(reply.message);
    const { assembly, litBoard } = reply;
    expect(assembly.status).toBe('ok');
    expect(assembly.pieces.length).toBeGreaterThan(5);
    expect(reply.elapsedMs).toBeGreaterThan(0);
    const field = assembly.shadow?.field;
    if (!field) throw new Error('no shadow');
    expect([field.width, field.height]).toEqual([100, 100]);
    expect([litBoard.width, litBoard.height]).toEqual([100, 100]);
    expect(litBoard.data).toEqual(litBoardRgba(assembly.scene, field).data);
    expect(sent[0]?.transfer).toEqual([litBoard.data.buffer, field.data.buffer]);
  });

  it('replies with a bare lit board when nothing could be placed', () => {
    const dot = createMask(target.width, target.height);
    dot.data[100 * target.width + 100] = 1;
    const reply = ask(42, { ...options, target: dot });
    if (reply.kind !== 'solved') throw new Error(reply.message);
    expect(reply.assembly.status).toBe('unsuitable');
    expect(reply.assembly.shadow).toBeUndefined();
    expect([reply.litBoard.width, reply.litBoard.height]).toEqual([200, 200]);
  });

  it('turns a failure into an error reply that names the input, and keeps serving', () => {
    const empty = ask(7, { ...options, target: createMask(target.width, target.height) });
    expect(empty).toMatchObject({
      kind: 'error',
      id: 7,
      code: 'picture-empty',
      message: expect.stringContaining('empty') as string,
    });
    const lamp = { ...scene.lamp, heightMm: 5 };
    expect(ask(8, { ...options, scene: { ...scene, lamp } })).toMatchObject({
      kind: 'error',
      id: 8,
      code: 'scene',
    });
    const blank = { ...options, silhouette: createMask(20, 20) };
    expect(ask(9, blank)).toMatchObject({ kind: 'error', id: 9, code: 'silhouette-empty' });
    expect(ask(10, options)).toMatchObject({ kind: 'solved', id: 10 });
  });
});
