import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_KEY, loadSettings, saveSettings } from './persist';
import {
  DEFAULT_SETTINGS,
  betterHeight,
  changeSettings,
  changedCount,
  heldAt,
  sceneOf,
  silhouetteCluster,
  usableBed,
} from './settings';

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
  it('keeps the settings, but not the cut or a lamp placed by hand', () => {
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

  it('does not keep what was said of one silhouette', () => {
    saveSettings({
      ...DEFAULT_SETTINGS,
      silhouetteMaxMm: 150,
      autoSilhouetteLamp: false,
      silhouetteLampX: 10,
    });
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps a 5 m picture and the printer', () => {
    const s = changeSettings(DEFAULT_SETTINGS, {
      boardLongMm: 5000,
      bedWidthMm: 350,
      bedDepthMm: 350,
    });
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
  });

  it('keeps the width of the fitting, and refuses one no lamp has', () => {
    const s = changeSettings(DEFAULT_SETTINGS, { fittingMm: 100 });
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ fittingMm: 4 }));
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('takes over what an older version stored, less what is worked out now', () => {
    const old = (v: object): void => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(v));
    };
    // The height was the default then, not a choice.
    old({ boardLongMm: 1200, lampHeightMm: 40, clusterSize: 0.7 });
    expect(loadSettings()).toEqual(changeSettings(DEFAULT_SETTINGS, { boardLongMm: 1200 }));
    old({ boardLongMm: 1200, lampHeightMm: 52 });
    expect(loadSettings()).toMatchObject({ lampHeightMm: 52, autoHeight: false });

    const last = {
      boardLongMm: 900,
      mounting: 'surface',
      fittingMm: 100,
      clusterPosition: 1,
      tileStyle: 'masonry',
      gapMm: 4,
      autoGap: false,
      emitterLateralMm: 20,
      emitterAxialMm: 1,
      paper: 'letter',
    };
    const plain = changeSettings(DEFAULT_SETTINGS, { boardLongMm: 900, fittingMm: 100 });
    old(last);
    expect(loadSettings()).toEqual(plain);
    // On a board the hole was 30 mm, whatever the fitting had been set to before.
    old({ ...last, mounting: 'board' });
    expect(loadSettings()).toEqual({ ...plain, fittingMm: 30 });
  });

  it('takes the old default printer for no choice, and another one for the person’s own', () => {
    const old = (bed: object): void => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ mounting: 'board', ...bed }));
    };
    old({ bedWidthMm: 220, bedDepthMm: 220, bedHeightMm: 250 });
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    old({ bedWidthMm: 256, bedDepthMm: 256, bedHeightMm: 256 });
    expect(loadSettings().bedWidthMm).toBe(256);
    // Chosen since, it is a choice.
    const own = { ...DEFAULT_SETTINGS, bedWidthMm: 220, bedDepthMm: 220, bedHeightMm: 250 };
    saveSettings(own);
    expect(loadSettings()).toEqual(own);
  });

  it('ignores a seed or lamp stored by an older version', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ seed: 9, lampX: 40, autoLamp: false, pieces: 0.9 }),
    );
    const loaded = loadSettings();
    expect(loaded).toMatchObject({ seed: 1, lampX: 0, autoLamp: true, pieces: 0.9 });
  });
});

describe('a stored setting no solve could run with', () => {
  const store = (v: object): void => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(v));
  };

  it('is ignored when it is outside its field’s range, one field at a time', () => {
    store({
      boardLongMm: 9,
      pieces: 7,
      bedWidthMm: 5,
      placing: 'magnets',
      glassDiameterMm: 30,
    });
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, glassDiameterMm: 30 });
  });

  it('gives the lamp’s defaults, and only those, when its fields do not go together', () => {
    store({ glassDiameterMm: 95, lampHeightMm: 41, pieces: 0.9 });
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, pieces: 0.9 });
  });

  it('is never written: the last lamp that worked stays, with the other changes', () => {
    saveSettings({ ...DEFAULT_SETTINGS, glassDiameterMm: 60, lampHeightMm: 50, autoHeight: false });
    saveSettings({
      ...DEFAULT_SETTINGS,
      glassDiameterMm: 95,
      lampHeightMm: 50,
      autoHeight: false,
      pieces: 0.9,
    });
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')).toMatchObject({
      glassDiameterMm: 60,
      lampHeightMm: 50,
      pieces: 0.9,
    });
  });
});

describe('More options’ changes', () => {
  it('counts what differs from the default there, and nothing of the rail', () => {
    const s = changeSettings(DEFAULT_SETTINGS, {
      boardLongMm: 1500,
      fittingMm: 80,
      pieces: 0.9,
      placing: 'stencil',
      lampHeightMm: 50,
    });
    expect(changedCount(s)).toBe(2);
    expect(changedCount(changeSettings(s, { autoLamp: false }))).toBe(3);
  });
});

describe('a lamp that has its place', () => {
  it('keeps it, finer than the blocks can tell, whatever the light and the bulb', () => {
    const held = changeSettings(DEFAULT_SETTINGS, {
      ...heldAt({ ...sceneOf(DEFAULT_SETTINGS).lamp, x: 12.3454, y: -40.0626 }),
    });
    expect(held).toMatchObject({ autoLamp: false, lampX: 12.345, lampY: -40.063 });
    expect(
      changeSettings(held, { lampHeightMm: 44, glassDiameterMm: 60, pieces: 1 }),
    ).toMatchObject({ lampX: 12.345, lampY: -40.063 });
  });

  it('grows with the picture, so that it stays in the same part of it', () => {
    const held = changeSettings(DEFAULT_SETTINGS, { autoLamp: false, lampX: 20, lampY: -10 });
    expect(changeSettings(held, { boardLongMm: 800 })).toMatchObject({ lampX: 40, lampY: -20 });
    expect(changeSettings(held, { boardLongMm: 800, lampX: 5 }).lampX).toBe(5);
  });
});

describe('what follows the size', () => {
  const at = (boardLongMm: number, more = {}) =>
    changeSettings(DEFAULT_SETTINGS, { boardLongMm, ...more });

  it('moves the light, until the person says how high it is', () => {
    expect(DEFAULT_SETTINGS).toEqual(changeSettings(DEFAULT_SETTINGS, {}));
    expect(at(3000).lampHeightMm).toBe(110);
    const own = changeSettings(at(3000), { lampHeightMm: 60 });
    expect(changeSettings(own, { boardLongMm: 10_000 }).lampHeightMm).toBe(60);
    expect(changeSettings(own, { autoHeight: true }).lampHeightMm).toBe(110);
  });

  it('keeps the light low enough for the narrow blocks of a small bed', () => {
    expect(at(10_000, { bedWidthMm: 100, bedDepthMm: 100 }).lampHeightMm).toBe(180);
    expect(at(10_000).lampHeightMm).toBe(200);
  });

  it('keeps the light above what a large bulb needs, and inside a low printer', () => {
    expect(at(400, { glassDiameterMm: 80 }).lampHeightMm).toBe(45);
    expect(at(10_000, { bedHeightMm: 120 }).lampHeightMm).toBeLessThan(at(10_000).lampHeightMm);
  });

  it('speaks up only for a height of the person’s own that is far off', () => {
    expect(betterHeight(at(10_000))).toBeNull();
    expect(betterHeight(at(400, { lampHeightMm: 50 }))).toBeNull();
    expect(betterHeight(at(3000, { lampHeightMm: 40 }))).toBe(110);
    expect(betterHeight(at(400, { lampHeightMm: 110 }))).toBe(40);
  });

  it('fits a silhouette as ever at 400 mm, and smaller on a wall', () => {
    expect(silhouetteCluster(at(400))).toBe(0.65);
    expect(silhouetteCluster(at(3000))).toBe(0.35);
  });

  it('keeps the edges of the bed free', () => {
    expect(usableBed(DEFAULT_SETTINGS)).toEqual({ width: 170, depth: 170, height: 180 });
  });
});
