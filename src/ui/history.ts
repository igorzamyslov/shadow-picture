/**
 * Undo and redo over one immutable value (here the pictures with the settings). Each change is one
 * step; changes under the same `key` in quick succession, such as a slider nudged with the arrow
 * keys, make one step together (the insert generator's history rules).
 */

import { useCallback, useState } from 'react';

const LIMIT = 100;
const COALESCE_MS = 1000;

export interface History<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
  /** The last change, while another like it may still join it. */
  readonly last: { readonly key: string; readonly at: number } | null;
}

export function startHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], last: null };
}

export function pushStep<T>(h: History<T>, next: T, at: number, key?: string): History<T> {
  if (next === h.present) return h;
  const last = key === undefined ? null : { key, at };
  if (h.last && h.last.key === key && at - h.last.at < COALESCE_MS) {
    return { ...h, present: next, future: [], last };
  }
  return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], last };
}

export function undoStep<T>(h: History<T>): History<T> {
  const present = h.past.at(-1);
  if (present === undefined) return h;
  return { past: h.past.slice(0, -1), present, future: [h.present, ...h.future], last: null };
}

export function redoStep<T>(h: History<T>): History<T> {
  const [present, ...future] = h.future;
  if (present === undefined) return h;
  return { past: [...h.past, h.present], present, future, last: null };
}

export interface HistoryState<T> {
  readonly present: T;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** `update` returning the value it was given makes no step. */
  readonly change: (update: (was: T) => T, key?: string) => void;
  readonly undo: () => void;
  readonly redo: () => void;
}

export function useHistory<T extends object>(first: () => T): HistoryState<T> {
  const [history, setHistory] = useState(() => startHistory(first()));
  const change = useCallback((update: (was: T) => T, key?: string): void => {
    const at = Date.now();
    setHistory((h) => pushStep(h, update(h.present), at, key));
  }, []);
  const undo = useCallback((): void => {
    setHistory(undoStep);
  }, []);
  const redo = useCallback((): void => {
    setHistory(redoStep);
  }, []);
  return {
    present: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    change,
    undo,
    redo,
  };
}
