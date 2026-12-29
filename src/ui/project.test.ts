import { describe, expect, it } from 'vitest';
import { zip } from '../io/zip';
import { maskToRaster } from './pictures';
import { makePicture } from './picture';
import { makeProject, parseProject, readProjectFile } from './project';
import { DEFAULT_SETTINGS, changeSettings } from './settings';
import { readZipEntry } from './unzip';

const PNG = 'data:image/png;base64,AAAA';
const picture = (() => {
  const image = maskToRaster({ width: 4, height: 4, data: new Uint8Array(16).fill(1, 5, 7) });
  const made = makePicture('cat.png', { image, original: image, small: null, source: PNG });
  return { ...made, look: { threshold: 90, invert: true, keepMargins: true } };
})();
const settings = changeSettings(DEFAULT_SETTINGS, { seed: 9, boardLongMm: 6000, bedWidthMm: 256 });
const project = makeProject(settings, picture, null);
const written = JSON.stringify(project, null, 2);
const bytesOf = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const kit = (name: string, text: string): Blob =>
  new Blob([new Uint8Array(zip([{ name, data: bytesOf(text) }]))]);

/** A folder packed again by the computer's own zip: deflated, with a folder entry first. */
const REPACKED =
  'UEsDBAoAAAAAAPyjmF0AAAAAAAAAAAAAAAAHAAAAbXkta2l0L1BLAwQUAAAACAD8o5hdanYsuQsAAAAvAAAAEwAAAG15LWtpdC9wcm9qZWN0Lmpzb27LSM3JyVfIIJYEAFBLAQIeAwoAAAAAAPyjmF0AAAAAAAAAAAAAAAAHAAAAAAAAAAAAEADtQQAAAABteS1raXQvUEsBAh4DFAAAAAgA/KOYXWp2LLkLAAAALwAAABMAAAAAAAAAAQAAAKSBJQAAAG15LWtpdC9wcm9qZWN0Lmpzb25QSwUGAAAAAAIAAgB2AAAAYQAAAAAA';

describe('a project file', () => {
  it('gives back the settings, the cut, the picture and how it is read', () => {
    const opened = parseProject(written);
    expect(opened.settings).toEqual(settings);
    expect(opened.settings.boardLongMm).toBe(6000);
    expect(opened.picture).toEqual({ name: 'cat.png', source: PNG, look: picture.look });
    expect(opened.silhouette).toBeNull();
  });

  it('carries how the blocks are placed; a kit from before that choice opens with the usual one', () => {
    for (const placing of ['base', 'stencil', 'paper'] as const) {
      const made = makeProject(changeSettings(settings, { placing }), picture, null);
      expect(parseProject(JSON.stringify(made)).settings.placing).toBe(placing);
    }
    const { placing: _placing, ...before } = settings;
    const old = JSON.stringify({ ...project, settings: before });
    expect(parseProject(old).settings).toEqual(settings);
    const odd = JSON.stringify({ ...project, settings: { ...before, placing: 'magnets' } });
    expect(parseProject(odd).settings.placing).toBe('base');
  });

  it('is found in the kit, whatever the folder is called, and read on its own', async () => {
    const inZip = await readProjectFile(kit('cat-shadow-kit/project.json', written));
    expect(inZip).toEqual(parseProject(written));
    expect(await readProjectFile(new Blob([written]))).toEqual(inZip);
  });

  it('opens from a kit of an earlier version, with the gauge that one had', async () => {
    const old = zip([
      { name: 'cat-shadow-kit/gnomon.stl', data: new Uint8Array(84) },
      { name: 'cat-shadow-kit/assembly.json', data: bytesOf('{"gnomon":{"heightMm":25}}') },
      { name: 'cat-shadow-kit/project.json', data: bytesOf(written) },
    ]);
    expect(await readProjectFile(new Blob([new Uint8Array(old)]))).toEqual(parseProject(written));
  });

  it('opens from a kit made when the gauge came in nine sizes', async () => {
    const old = zip([
      { name: 'cat-shadow-kit/lamp-gauge.stl', data: new Uint8Array(84) },
      {
        name: 'cat-shadow-kit/assembly.json',
        data: bytesOf('{"gauge":{"size":2,"holeHeightMm":19}}'),
      },
      { name: 'cat-shadow-kit/project.json', data: bytesOf(written) },
    ]);
    expect(await readProjectFile(new Blob([new Uint8Array(old)]))).toEqual(parseProject(written));
  });

  it('opens one made when the app asked for more, at its size and for its printer, and says so', () => {
    const old = {
      ...DEFAULT_SETTINGS,
      pieces: 0.8,
      clusterPosition: 0.9,
      tileStyle: 'masonry',
      gapMm: 3,
      autoGap: false,
      seed: 4,
      boardLongMm: 750,
      mounting: 'surface',
      fittingMm: 90,
      lampHeightMm: 61,
      autoHeight: false,
      emitterLateralMm: 14,
      emitterAxialMm: 9,
      autoLamp: false,
      lampX: 33,
      lampY: 7,
      bedWidthMm: 220,
      bedDepthMm: 220,
      bedHeightMm: 250,
      paper: 'letter',
    };
    const opened = parseProject(JSON.stringify({ ...project, settings: old }));
    expect(opened.older).toBe(true);
    expect(parseProject(written).older).toBe(false);
    const { boardLongMm, fittingMm, lampHeightMm, bedWidthMm, lampX, lampY, seed } = old;
    expect(opened.settings).toEqual({
      ...DEFAULT_SETTINGS,
      ...{ boardLongMm, fittingMm, lampHeightMm, lampX, lampY, seed },
      ...{ pieces: 0.8, autoHeight: false, autoLamp: false },
      ...{ bedWidthMm, bedDepthMm: 220, bedHeightMm: 250 },
    });
  });

  it('says what is wrong with a file that is not one', async () => {
    await expect(readProjectFile(new Blob(['x']))).rejects.toThrow(/isn't a kit from this app/);
    await expect(readProjectFile(new Blob(['{"a":1}']))).rejects.toThrow(/isn't a kit/);
    await expect(readProjectFile(kit('a/readme.txt', 'x'))).rejects.toThrow(/no project\.json/);
    const whole = new Uint8Array(await kit('a/project.json', written).arrayBuffer());
    await expect(readProjectFile(new Blob([whole.slice(0, 200)]))).rejects.toThrow(/damaged/);
    whole[80] = (whole[80] ?? 0) ^ 1;
    await expect(readProjectFile(new Blob([whole]))).rejects.toThrow(/damaged/);
  });

  it('carries what was said of the silhouette, in a file an older app does not misread', () => {
    const said = {
      silhouetteMaxMm: 150,
      autoSilhouetteLamp: false,
      silhouetteLampX: -12.5,
      silhouetteLampY: 20,
    };
    const made = makeProject(changeSettings(settings, said), picture, picture);
    expect(made.version).toBe(2);
    expect(parseProject(JSON.stringify(made)).settings).toMatchObject(said);
    // Nothing said: any version opens it rightly.
    expect(project.version).toBe(1);
    const odd = { ...settings, silhouetteMaxMm: -5, silhouetteLampX: 80, autoSilhouetteLamp: 'no' };
    expect(parseProject(JSON.stringify({ ...project, settings: odd })).settings).toEqual(settings);
  });

  it('refuses one from a newer version, and pictures that are addresses', () => {
    const but = (p: object): string => JSON.stringify({ ...project, ...p });
    expect(() => parseProject(but({ version: 3 }))).toThrow(/newer version/);
    expect(() => parseProject(but({ pictures: { target: 'https://a.example/x.png' } }))).toThrow(
      /damaged/,
    );
  });

  it('puts settings no field allows back to their defaults', () => {
    const opened = parseProject(
      JSON.stringify({ ...project, settings: { boardLongMm: -4, pieces: 0.9, seed: 'x' } }),
    );
    expect(opened.settings).toEqual({ ...DEFAULT_SETTINGS, pieces: 0.9 });
  });
});

describe('readZipEntry', () => {
  it('reads a zip that was packed again by the computer', async () => {
    const bytes = Uint8Array.from(atob(REPACKED), (c) => c.charCodeAt(0));
    const data = await readZipEntry(bytes, (p) => p.endsWith('project.json'));
    expect(new TextDecoder().decode(data ?? new Uint8Array())).toMatch(/^hello hello/);
  });
});
