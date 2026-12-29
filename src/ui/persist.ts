/**
 * What this browser remembers: the settings and the colour scheme. Never the pictures (they can be
 * large and private), and never what only makes sense for one picture: how it is read, the shuffle and a lamp the
 * person placed by hand (`SESSION_ONLY`); a new visit starts those from their defaults. Storage that
 * is blocked, full or damaged gives the defaults, and a stored value of the wrong type or outside
 * its field's range is ignored field by field, so a setting added later never breaks a load. A lamp
 * no solve can run with is neither stored nor taken back: it would fail on every later visit.
 */

import { RANGES, type Range } from './fieldRules';
import { lampFits, lampOf } from './lampRules';
import { DEFAULT_SETTINGS, type Settings, changeSettings, followSize } from './settings';

const PREFIX = 'shadow-picture:';
export const SETTINGS_KEY = `${PREFIX}settings`;
/** index.html reads this key before first paint; keep the two in step. */
export const THEME_KEY = `${PREFIX}theme`;

/** Settings that belong to the picture in front of the person, not to this browser. */
export const SESSION_ONLY: readonly (keyof Settings)[] = ['seed', 'autoLamp', 'lampX', 'lampY'];

export type ThemeChoice = 'system' | 'light' | 'dark';

function storage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function inRange(key: string, v: number): boolean {
  const range = (RANGES as Partial<Record<string, Range>>)[key];
  return Number.isFinite(v) && (!range || (v >= range.min && v <= range.max));
}

/**
 * Settings from outside (this browser's storage, a kit's file), field by field: a value of the wrong
 * type or outside its field's range gives the default, and so does a lamp no solve can run with.
 */
export function readSettings(stored: object, skip: readonly (keyof Settings)[] = []): Settings {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if ((skip as readonly string[]).includes(key)) continue;
    const v: unknown = (stored as Record<string, unknown>)[key];
    if (typeof fallback === 'number' && typeof v === 'number' && inRange(key, v)) out[key] = v;
    else if (typeof fallback === 'boolean' && typeof v === 'boolean') out[key] = v;
    else if (key === 'tileStyle' && (v === 'shards' || v === 'masonry')) out[key] = v;
    else if (key === 'mounting' && (v === 'board' || v === 'surface')) out[key] = v;
    else if (key === 'placing' && (v === 'base' || v === 'stencil' || v === 'paper')) out[key] = v;
    else if (key === 'paper' && (v === 'a4' || v === 'letter')) out[key] = v;
  }
  // The slider was the cluster size itself, 0.45 to 0.7, before its range followed the picture's.
  const size: unknown = 'clusterSize' in stored ? stored.clusterSize : undefined;
  if (!('clusterPosition' in stored) && typeof size === 'number' && size >= 0.45 && size <= 0.7)
    out['clusterPosition'] = Math.round((size - 0.45) * 400) / 100;
  // A height or a gap stored before it followed the size was typed in, if it is not the default.
  const height = out['lampHeightMm'];
  if (!('autoHeight' in stored) && height !== DEFAULT_SETTINGS.lampHeightMm)
    out['autoHeight'] = false;
  if (!('autoGap' in stored) && out['gapMm'] !== DEFAULT_SETTINGS.gapMm) out['autoGap'] = false;
  const settings = followSize(out as unknown as Settings);
  return lampFits(settings) ? settings : changeSettings(settings, lampOf(DEFAULT_SETTINGS));
}

export function loadSettings(): Settings {
  try {
    const raw = storage()?.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return DEFAULT_SETTINGS;
    return readSettings(stored, SESSION_ONLY);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    // A lamp being edited can pass through values that do not go together: the last good one stays.
    const good = lampFits(settings) ? settings : { ...settings, ...lampOf(loadSettings()) };
    const kept = Object.fromEntries(
      Object.entries(good).filter(([key]) => !(SESSION_ONLY as readonly string[]).includes(key)),
    );
    storage()?.setItem(SETTINGS_KEY, JSON.stringify(kept));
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
