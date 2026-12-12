/**
 * The colour scheme: this browser's choice (System, Light or Dark) resolved to `data-theme` on
 * <html>, where tokens.css reads it. index.html runs the same few lines before first paint, so
 * there is no flash of the other scheme. The 3D view reads the resolved scheme's colours from the
 * tokens (`readToken`), so it follows a change at once.
 */

import { useEffect, useLayoutEffect, useState } from 'react';
import { loadTheme, saveTheme, type ThemeChoice } from './persist';

export type Scheme = 'light' | 'dark';

/** `--page` per scheme, for the browser chrome (`<meta name="theme-color">`). */
const THEME_COLOR: Record<Scheme, string> = { light: '#f4f3ef', dark: '#1b1a17' };

const DARK_QUERY = '(prefers-color-scheme: dark)';

function systemScheme(): Scheme {
  return globalThis.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

function paint(scheme: Scheme): void {
  document.documentElement.dataset['theme'] = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[scheme]);
}

/** The person's choice, kept in this browser, and the scheme it shows now. */
export function useTheme(): {
  readonly choice: ThemeChoice;
  readonly scheme: Scheme;
  readonly setChoice: (choice: ThemeChoice) => void;
} {
  const [choice, setChoiceState] = useState<ThemeChoice>(loadTheme);
  const [system, setSystem] = useState<Scheme>(systemScheme);

  useEffect(() => {
    const query = globalThis.matchMedia(DARK_QUERY);
    const onChange = (): void => {
      setSystem(query.matches ? 'dark' : 'light');
    };
    query.addEventListener('change', onChange);
    return (): void => {
      query.removeEventListener('change', onChange);
    };
  }, []);

  const scheme = choice === 'system' ? system : choice;
  // Layout effect: before the 3D view's passive effects read the tokens of the new scheme.
  useLayoutEffect(() => {
    paint(scheme);
  }, [scheme]);

  return {
    choice,
    scheme,
    setChoice: (c: ThemeChoice): void => {
      saveTheme(c);
      setChoiceState(c);
    },
  };
}

/** A token's value as the page resolves it now, e.g. `readToken('--page')` → "#f4f3ef". */
export function readToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Whether the person asked for less motion. */
export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
