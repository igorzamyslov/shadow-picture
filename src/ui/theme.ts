/**
 * The colour scheme: the device's, put in `data-theme` on <html>, where tokens.css reads it. index.html runs the same few lines before first paint, so
 * there is no flash of the other scheme. The 3D view reads the resolved scheme's colours from the
 * tokens (`readToken`), so it follows a change at once.
 */

import { useEffect, useLayoutEffect, useState } from 'react';

export type Scheme = 'light' | 'dark';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function systemScheme(): Scheme {
  return globalThis.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

function paint(scheme: Scheme): void {
  document.documentElement.dataset['theme'] = scheme;
  // The browser chrome takes the page's colour, read from the token once the scheme is painted.
  const page = readToken('--page');
  if (page !== '')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', page);
}

/** The device's scheme, painted, and followed when it changes. */
export function useScheme(): Scheme {
  const [scheme, setScheme] = useState<Scheme>(systemScheme);

  useEffect(() => {
    const query = globalThis.matchMedia(DARK_QUERY);
    const onChange = (): void => {
      setScheme(query.matches ? 'dark' : 'light');
    };
    query.addEventListener('change', onChange);
    return (): void => {
      query.removeEventListener('change', onChange);
    };
  }, []);

  // Layout effect: before the 3D view's passive effects read the tokens of the new scheme.
  useLayoutEffect(() => {
    paint(scheme);
  }, [scheme]);

  return scheme;
}

/** A token's value as the page resolves it now, e.g. `readToken('--page')` → "#f4f3ef". */
export function readToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Whether the person asked for less motion. */
export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
