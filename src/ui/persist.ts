/**
 * What this browser remembers: the settings and the colour scheme. Never the pictures (they can be
 * large and private). Storage that is blocked, full or damaged gives the defaults, and a stored
 * value of the wrong type is ignored field by field, so a setting added later never breaks a load.
 */

import { DEFAULT_SETTINGS, type Settings } from './settings';

const PREFIX = 'shadow-picture:';
export const SETTINGS_KEY = `${PREFIX}settings`;
/** index.html reads this key before first paint; keep the two in step. */
export const THEME_KEY = `${PREFIX}theme`;

export type ThemeChoice = 'system' | 'light' | 'dark';

function storage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  try {
    const raw = storage()?.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return DEFAULT_SETTINGS;
    const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
      const v: unknown = (stored as Record<string, unknown>)[key];
      if (typeof fallback === 'number' && typeof v === 'number' && Number.isFinite(v)) out[key] = v;
      else if (typeof fallback === 'boolean' && typeof v === 'boolean') out[key] = v;
      else if (key === 'tileStyle' && (v === 'shards' || v === 'masonry')) out[key] = v;
    }
    return out as unknown as Settings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    storage()?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // full or blocked: the settings hold until the page is closed
  }
}

export function forgetSettings(): void {
  try {
    storage()?.removeItem(SETTINGS_KEY);
  } catch {
    // nothing kept, nothing to forget
  }
}

export function loadTheme(): ThemeChoice {
  try {
    const raw = storage()?.getItem(THEME_KEY);
    return raw === 'light' || raw === 'dark' ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function saveTheme(choice: ThemeChoice): void {
  try {
    storage()?.setItem(THEME_KEY, choice);
  } catch {
    // the choice holds for this visit only
  }
}
