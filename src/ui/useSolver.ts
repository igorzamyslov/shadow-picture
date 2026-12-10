/**
 * React binding for the solve worker.
 *
 * Requests are numbered and only the newest reply is accepted, so a slow solve
 * never lands on top of a newer one. A solve cannot be interrupted from
 * outside (it is one synchronous call in the worker), and a mosaic takes
 * seconds, so a request that arrives while one is running terminates the
 * worker and starts a fresh one — otherwise superseded solves queue up and the
 * newest waits behind all of them. While a solve is in flight — or after it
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
  /**
   * The request this result answers (same object identity). Lets callers tell
   * a result for the current inputs from a leftover one, e.g. before export.
   */
  readonly options: SolveOptions;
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
  /** Options of the newest request, matched to its reply by id. */
  const latestOptionsRef = useRef<SolveOptions | null>(null);
  const inFlightRef = useRef(false);
  const [result, setResult] = useState<SolveOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const spawn = useCallback((): Worker => {
    const worker = new Worker(new URL('../worker/solve.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerMessage>): void => {
      const message = event.data;
      if (message.id !== latestIdRef.current) return;
      inFlightRef.current = false;
      setBusy(false);
      if (message.kind === 'error') {
        setError(message.message);
        return;
      }
      const options = latestOptionsRef.current;
      if (!options) return;
      setError(null);
      setResult({ assembly: message.assembly, litBoard: message.litBoard, elapsedMs: message.elapsedMs, options });
    };
    worker.onerror = (event): void => {
      // Only the live worker reports; a terminated one is already detached.
      if (workerRef.current !== worker) return;
      inFlightRef.current = false;
      setBusy(false);
      setError(event.message || 'The solver stopped unexpectedly.');
    };
    workerRef.current = worker;
    return worker;
  }, []);

  useEffect(() => {
    spawn();
    return (): void => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [spawn]);

  const request = useCallback(
    (options: SolveOptions): void => {
      let worker = workerRef.current;
      if (!worker) return;
      if (inFlightRef.current) {
        // The running solve is already superseded: drop it rather than wait.
        worker.terminate();
        worker = spawn();
      }
      const id = nextIdRef.current++;
      latestIdRef.current = id;
      latestOptionsRef.current = options;
      inFlightRef.current = true;
      setBusy(true);
      worker.postMessage({ kind: 'solve', id, options } satisfies SolveRequest);
    },
    [spawn],
  );

  return { result, busy, error, request };
}
