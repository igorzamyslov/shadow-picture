/**
 * What this browser remembers: the settings. Never the pictures (they can be
 * large and private), and never what only makes sense for one picture: how it is read, its cut, a lamp the
 * person placed by hand and the silhouette's size (`SESSION_ONLY`); a new visit starts those from their defaults. Storage that
 * is blocked, full or damaged gives the defaults, and a stored value of the wrong type or outside
 * its field's range is ignored field by field, so a setting added later never breaks a load. A lamp
 * no solve can run with is neither stored nor taken back: it would fail on every later visit.
 */

import { RANGES, type Range } from './fieldRules';
import { lampFits, lampOf } from './lampRules';
import {
  DEFAULT_PRINTER,
  DEFAULT_SETTINGS,
  type Printer,
  type Settings,
  changeSettings,
  followSize,
  sameBed,
} from './settings';

export const SETTINGS_KEY = 'shadow-picture:settings';

/** Settings that belong to the picture in front of the person, not to this browser. */
export const SESSION_ONLY: readonly (keyof Settings)[] = [
  'seed',
  'autoLamp',
  'lampX',
  'lampY',
  'silhouetteMaxMm',
  'autoSilhouetteLamp',
  'silhouetteLampX',
  'silhouetteLampY',
];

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
 * Settings from when the app asked for more: they hold one of the fields that went. What those set
 * is worked out from the size now, or is always the same.
 */
export const fromBefore = (stored: object): boolean =>
  ['mounting', 'clusterPosition', 'clusterSize', 'tileStyle'].some((k) => k in stored);

/** The printer that was assumed until the person said otherwise. */
const OLD_DEFAULT_BED: Printer = { bedWidthMm: 220, bedDepthMm: 220, bedHeightMm: 250 };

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
    else if (key === 'placing' && (v === 'base' || v === 'stencil' || v === 'paper')) out[key] = v;
  }
  // A height stored before it followed the size was typed in, if it is not the default.
  const height = out['lampHeightMm'];
  if (!('autoHeight' in stored) && height !== DEFAULT_SETTINGS.lampHeightMm)
    out['autoHeight'] = false;
  // A board had a hole of one width, and the fitting's was kept beside it for walls and ceilings.
  if ('mounting' in stored && stored.mounting !== 'surface')
    out['fittingMm'] = DEFAULT_SETTINGS.fittingMm;
  const settings = followSize(out as unknown as Settings);
  return lampFits(settings) ? settings : changeSettings(settings, lampOf(DEFAULT_SETTINGS));
}

export function loadSettings(): Settings {
  try {
    const raw = storage()?.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return DEFAULT_SETTINGS;
    const settings = readSettings(stored, SESSION_ONLY);
    // The old default was stored like a choice. The smaller bed prints on both.
    return fromBefore(stored) && sameBed(settings, OLD_DEFAULT_BED)
      ? followSize({ ...settings, ...DEFAULT_PRINTER })
      : settings;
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
