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
 *
 * A failure belongs to its request, as a result does, and a new request clears it: the failure of
 * one picture is never shown as the state of the next. A worker that failed (its script did not
 * load, or it crashed) is dead for good, so the next request starts a fresh one.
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

export interface SolveFailure {
  readonly message: string;
  /** The request that failed (same object identity). */
  readonly options: SolveOptions;
}

/** The failure of a worker that never answered: its script did not load. `failureWords` reads it. */
export const WORKER_DID_NOT_LOAD = 'the worker did not load';

export interface SolverState {
  readonly result: SolveOutcome | null;
  readonly busy: boolean;
  readonly failure: SolveFailure | null;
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
  const [failure, setFailure] = useState<SolveFailure | null>(null);

  const spawn = useCallback((): Worker => {
    const worker = new Worker(new URL('../worker/solve.worker.ts', import.meta.url), {
      type: 'module',
    });
    let answered = false;
    worker.onmessage = (event: MessageEvent<WorkerMessage>): void => {
      answered = true;
      const message = event.data;
      if (message.id !== latestIdRef.current) return;
      inFlightRef.current = false;
      setBusy(false);
      const options = latestOptionsRef.current;
      if (!options) return;
      if (message.kind === 'error') {
        setFailure({ message: message.message, options });
        return;
      }
      setFailure(null);
      setResult({
        assembly: message.assembly,
        litBoard: message.litBoard,
        elapsedMs: message.elapsedMs,
        options,
      });
    };
    worker.onerror = (event): void => {
      // Only the live worker reports; a terminated one is already detached.
      if (workerRef.current !== worker) return;
      worker.terminate();
      workerRef.current = null;
      // Nothing asked yet: the first request starts a fresh worker, and speaks for itself.
      if (!inFlightRef.current) return;
      inFlightRef.current = false;
      setBusy(false);
      const options = latestOptionsRef.current;
      if (options) {
        // A script that did not load gives a bare event, without a message.
        const message = answered || event.message ? event.message : WORKER_DID_NOT_LOAD;
        setFailure({ message, options });
      }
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
      if (!worker || inFlightRef.current) {
        // The running solve is already superseded: drop it rather than wait.
        worker?.terminate();
        worker = spawn();
      }
      const id = nextIdRef.current++;
      latestIdRef.current = id;
      latestOptionsRef.current = options;
      inFlightRef.current = true;
      setBusy(true);
      setFailure(null);
      worker.postMessage({ kind: 'solve', id, options } satisfies SolveRequest);
    },
    [spawn],
  );

  return { result, busy, failure, request };
}
