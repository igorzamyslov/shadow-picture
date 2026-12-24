/** Waiting, as the page shows it. */

import { useEffect, useState } from 'react';

/** `value`, but true only once it has stayed true for `ms`. */
export function useLate(value: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!value) {
      setLate(false);
      return undefined;
    }
    const t = setTimeout(() => {
      setLate(true);
    }, ms);
    return (): void => {
      clearTimeout(t);
    };
  }, [value, ms]);
  return value && late;
}

/** Whole seconds since `running` turned true. */
export function useSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    if (!running) return undefined;
    const started = performance.now();
    const t = setInterval(() => {
      setSeconds(Math.floor((performance.now() - started) / 1000));
    }, 500);
    return (): void => {
      clearInterval(t);
    };
  }, [running]);
  return seconds;
}
