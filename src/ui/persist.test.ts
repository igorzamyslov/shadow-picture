import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_KEY, loadSettings, saveSettings } from './persist';
import {
  DEFAULT_SETTINGS,
  betterHeight,
  changeSettings,
  changedCount,
  resetKeys,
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

  it('keeps a 5 m picture and the printer', () => {
    const s = changeSettings(DEFAULT_SETTINGS, {
      boardLongMm: 5000,
      bedWidthMm: 350,
      bedDepthMm: 350,
      paper: 'letter',
    });
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
  });

  it('keeps where the picture goes, and refuses a place it does not know', () => {
    const s = changeSettings(DEFAULT_SETTINGS, { mounting: 'surface', fittingMm: 100 });
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ mounting: 'floor', fittingMm: 4 }));
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('takes over what an older version stored', () => {
    const old = (v: object): void => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(v));
    };
    // The height was the default then, not a choice; the cluster size was the slider's own value.
    old({ boardLongMm: 1200, lampHeightMm: 40, clusterSize: 0.7 });
    expect(loadSettings()).toMatchObject({
      lampHeightMm: 69,
      autoHeight: true,
      clusterPosition: 1,
    });
    old({ boardLongMm: 1200, lampHeightMm: 52 });
    expect(loadSettings()).toMatchObject({ lampHeightMm: 52, autoHeight: false });
    // Nor was a 1 mm gap a choice; another one was.
    old({ boardLongMm: 3000, gapMm: 1 });
    expect(loadSettings()).toMatchObject({ gapMm: 2.2, autoGap: true });
    old({ boardLongMm: 3000, gapMm: 2 });
    expect(loadSettings()).toMatchObject({ gapMm: 2, autoGap: false });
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
      clusterPosition: 2,
      bedWidthMm: 5,
      paper: 'a0',
      glassDiameterMm: 30,
    });
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, glassDiameterMm: 30 });
  });

  it('gives the lamp’s defaults, and only those, when its fields do not go together', () => {
    store({ glassDiameterMm: 95, lampHeightMm: 41, emitterLateralMm: 12, gapMm: 2 });
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, gapMm: 2, autoGap: false });
  });

  it('is never written: the last lamp that worked stays, with the other changes', () => {
    saveSettings({ ...DEFAULT_SETTINGS, glassDiameterMm: 60, lampHeightMm: 50, autoHeight: false });
    saveSettings({
      ...DEFAULT_SETTINGS,
      glassDiameterMm: 95,
      lampHeightMm: 50,
      autoHeight: false,
      gapMm: 2,
    });
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')).toMatchObject({
      glassDiameterMm: 60,
      lampHeightMm: 50,
      gapMm: 2,
    });
  });
});

describe('More options’ changes', () => {
  it('counts what differs from the default and puts it back', () => {
    const s = changeSettings(DEFAULT_SETTINGS, {
      boardLongMm: 1500,
      gapMm: 2,
      pieces: 0.9,
      lampHeightMm: 50,
    });
    expect(changedCount(s)).toBe(2);
    const reset = resetKeys(s);
    expect(changedCount(reset)).toBe(0);
    // The rail's own size and slider are not More options'.
    expect(reset).toMatchObject({ pieces: 0.9, boardLongMm: 1500, lampHeightMm: 77 });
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

  it('widens the gap, until the person says how wide it is', () => {
    expect([400, 3000, 10_000].map((v) => at(v).gapMm)).toEqual([1, 2.2, 3.6]);
    const own = changeSettings(at(3000), { gapMm: 4 });
    expect(changeSettings(own, { boardLongMm: 400 })).toMatchObject({ gapMm: 4, autoGap: false });
    expect(changedCount(own)).toBe(1);
    expect(changeSettings(own, { autoGap: true }).gapMm).toBe(2.2);
    saveSettings(own);
    expect(loadSettings()).toEqual(own);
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
    expect(usableBed(DEFAULT_SETTINGS)).toEqual({ width: 210, depth: 210, height: 250 });
  });
});
