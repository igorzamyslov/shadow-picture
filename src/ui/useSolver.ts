/**
 * React binding for the solve worker.
 *
 * Requests are numbered and only the newest reply is accepted, so dragging a
 * slider never lands an older result on top of a newer one. While a solve is in
 * flight the previous assembly stays on screen — a blank viewer between frames
 * reads as a bug.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { type Mask } from '../core/raster';
import { type SolveRequest, type WorkerMessage } from '../worker/solve.worker';
import { type Assembly, type SceneConfig } from '../core/types';

export interface SolveInput {
  readonly scene: SceneConfig;
  readonly target: Mask;
  readonly silhouette: Mask | null;
  readonly gridLongSide: number;
  readonly previewLongSide: number;
  readonly tileCount: number;
  readonly gapMm: number;
  readonly blurBudgetMm: number;
  readonly thicknessMm: number;
  readonly seed: number;
  readonly accuratePreview: boolean;
}

export interface SolveOutcome {
  readonly assembly: Assembly;
  readonly preview: { width: number; height: number; data: Uint8ClampedArray };
  readonly unreachablePatches: number;
  readonly collisionsResolved: number;
  readonly occludedDropped: number;
  readonly elapsedMs: number;
}

export interface SolverState {
  readonly result: SolveOutcome | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly request: (input: SolveInput) => void;
}

export function useSolver(): SolverState {
  const workerRef = useRef<Worker | null>(null);
  const nextIdRef = useRef(1);
  const latestIdRef = useRef(0);
  const [result, setResult] = useState<SolveOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const worker = new Worker(new URL('../worker/solve.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<WorkerMessage>): void => {
      const message = event.data;
      // Drop anything superseded while it was in flight.
      if (message.id !== latestIdRef.current) return;
      setBusy(false);
      if (message.kind === 'error') {
        setError(message.message);
        return;
      }
      setError(null);
      setResult({
        assembly: message.assembly,
        preview: message.preview,
        unreachablePatches: message.unreachablePatches,
        collisionsResolved: message.collisionsResolved,
        occludedDropped: message.occludedDropped,
        elapsedMs: message.elapsedMs,
      });
    };
    worker.onerror = (event): void => {
      setBusy(false);
      setError(event.message || 'The solver worker failed.');
    };
    workerRef.current = worker;
    return (): void => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const request = useCallback((input: SolveInput): void => {
    const worker = workerRef.current;
    if (!worker) return;
    const id = nextIdRef.current++;
    latestIdRef.current = id;
    setBusy(true);
    worker.postMessage({ kind: 'solve', id, ...input } satisfies SolveRequest);
  }, []);

  return { result, busy, error, request };
}
