import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_KEY, loadSettings, saveSettings } from './persist';
import { DEFAULT_SETTINGS, changedCount, resetKeys } from './settings';

/** A plain in-memory Storage: the test environment's own is not always there. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => {
      items.delete(k);
    },
    setItem: (k, v) => {
      items.set(k, v);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('persist', () => {
  it('keeps the settings, but not the shuffle or a lamp placed by hand', () => {
    saveSettings({
      ...DEFAULT_SETTINGS,
      boardLongMm: 500,
      seed: 7,
      autoLamp: false,
      lampX: 30,
      lampY: -20,
    });
    const stored: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    expect(stored).toMatchObject({ boardLongMm: 500 });
    expect(stored).not.toHaveProperty('seed');
    expect(stored).not.toHaveProperty('lampX');
    const loaded = loadSettings();
    expect(loaded.boardLongMm).toBe(500);
    expect(loaded.seed).toBe(DEFAULT_SETTINGS.seed);
    expect(loaded.autoLamp).toBe(true);
    expect(loaded.lampX).toBe(0);
  });

  it('ignores a seed or lamp stored by an older version', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ seed: 9, lampX: 40, autoLamp: false, gapMm: 2 }),
    );
    const loaded = loadSettings();
    expect(loaded).toMatchObject({ seed: 1, lampX: 0, autoLamp: true, gapMm: 2 });
  });
});

describe('a stored setting no solve could run with', () => {
  const store = (v: object): void => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(v));
  };

  it('is ignored when it is outside its field’s range, one field at a time', () => {
    store({
      boardLongMm: 9,
      gapMm: -1,
      pieces: 7,
      clusterSize: 0,
      threshold: 300,
      glassDiameterMm: 30,
    });
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, glassDiameterMm: 30 });
  });

  it('gives the lamp’s defaults, and only those, when its fields do not go together', () => {
    store({ glassDiameterMm: 95, lampHeightMm: 40, emitterLateralMm: 12, gapMm: 2 });
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, gapMm: 2 });
  });

  it('is never written: the last lamp that worked stays, with the other changes', () => {
    saveSettings({ ...DEFAULT_SETTINGS, glassDiameterMm: 60, lampHeightMm: 50 });
    saveSettings({ ...DEFAULT_SETTINGS, glassDiameterMm: 95, lampHeightMm: 50, gapMm: 2 });
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')).toMatchObject({
      glassDiameterMm: 60,
      lampHeightMm: 50,
      gapMm: 2,
    });
  });
});

describe('More options’ changes', () => {
  it('counts what differs from the default and puts it back', () => {
    const s = { ...DEFAULT_SETTINGS, boardLongMm: 150, gapMm: 2, pieces: 0.9 };
    expect(changedCount(s)).toBe(2);
    const reset = resetKeys(s);
    expect(changedCount(reset)).toBe(0);
    // The rail's own slider is not More options'.
    expect(reset.pieces).toBe(0.9);
  });
});
