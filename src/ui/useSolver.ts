/**
 * React binding for the solve worker.
 *
 * Requests are numbered and only the newest reply is accepted, so a slow solve
 * never lands on top of a newer one. While a solve is in flight — or after it
 * fails — the previous result stays on screen: a blank view between frames
 * reads as a bug, and a failed mosaic should not erase a good scatter.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { type RasterImage } from '../core/raster';
import { type SolveOptions } from '../core/solve';
import { type Assembly } from '../core/types';
import { type SolveRequest, type WorkerMessage } from '../worker/solve.worker';

export interface SolveOutcome {
  readonly assembly: Assembly;
  readonly litBoard: RasterImage;
  readonly elapsedMs: number;
}

export interface SolverState {
  readonly result: SolveOutcome | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly request: (options: SolveOptions) => void;
}

export function useSolver(): SolverState {
  const workerRef = useRef<Worker | null>(null);
  const nextIdRef = useRef(1);
  const latestIdRef = useRef(0);
  const [result, setResult] = useState<SolveOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const worker = new Worker(new URL('../worker/solve.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerMessage>): void => {
      const message = event.data;
      if (message.id !== latestIdRef.current) return;
      setBusy(false);
      if (message.kind === 'error') {
        setError(message.message);
        return;
      }
      setError(null);
      setResult({ assembly: message.assembly, litBoard: message.litBoard, elapsedMs: message.elapsedMs });
    };
    worker.onerror = (event): void => {
      setBusy(false);
      setError(event.message || 'The solver stopped unexpectedly.');
    };
    workerRef.current = worker;
    return (): void => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const request = useCallback((options: SolveOptions): void => {
    const worker = workerRef.current;
    if (!worker) return;
    const id = nextIdRef.current++;
    latestIdRef.current = id;
    setBusy(true);
    worker.postMessage({ kind: 'solve', id, options } satisfies SolveRequest);
  }, []);

  return { result, busy, error, request };
}
