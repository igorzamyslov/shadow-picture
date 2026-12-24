import { describe, expect, it } from 'vitest';
import { fixtureMask, silhouetteMask } from '../core/fixtures';
import { type Mask, createMask, gridAtResolution } from '../core/raster';
import { DEFAULT_CLUSTER_SIZE, solve } from '../core/solve';
import { type Assembly, type SolveReason } from '../core/types';
import { type NoteAction } from './reasonNotes';
import {
  DEFAULT_SETTINGS,
  type Settings,
  changeSettings,
  sceneOf,
  silhouetteCluster,
  usableBed,
} from './settings';
import { type Summary, summarise } from './summary';

/** What the app asks for with these settings, on a coarser grid: the causes do not depend on it. */
function solved(s: Settings, silhouette: Mask | null): Assembly {
  const scene = sceneOf(s);
  return solve({
    scene,
    target: fixtureMask('head', gridAtResolution(scene.board, s.boardLongMm / 400)),
    ...(silhouette
      ? { silhouette, tileStyle: s.tileStyle, mosaicClusterSize: silhouetteCluster(s) }
      : {}),
    pieces: s.pieces,
    clusterSize: DEFAULT_CLUSTER_SIZE,
    clusterPosition: s.clusterPosition,
    maxPieceMm: usableBed(s),
    gapMm: s.gapMm,
    seed: 1,
    autoLamp: s.autoLamp,
    solverMmPerPx: s.boardLongMm / 400,
    metricsMmPerPx: s.boardLongMm / 200,
    metricsSamples: 8,
  });
}

const said = (a: Assembly, s: Settings): Summary =>
  summarise(a, {
    elapsedMs: null,
    autoLamp: s.autoLamp,
    ownThreshold: false,
    pieces: s.pieces,
    clusterPosition: s.clusterPosition,
    speckled: false,
    plates: null,
    limit: usableBed(s),
  });

/** Solve, find the note, press its button, solve again: what is there before and after. */
function press(
  code: SolveReason['code'],
  title: string,
  settings: Settings,
  silhouette: Mask | null = null,
): { before: Summary; after: Summary; then: Assembly; next: Settings; action: NoteAction } {
  const a = solved(settings, silhouette);
  expect(a.reasons.map((r) => r.code)).toContain(code);
  const before = said(a, settings);
  const action = before.notes.find((n) => n.title === title)?.action;
  if (!action) throw new Error(`no button in ${JSON.stringify(before.notes)}`);
  const next = action.kind === 'settings' ? changeSettings(settings, action.patch) : settings;
  const then = solved(next, action.kind === 'remove-silhouette' ? null : silhouette);
  expect(then.reasons.map((r) => r.code)).not.toContain(code);
  expect(then.reasons.map((r) => r.code)).not.toContain('poor-match');
  return { before, after: said(then, next), then, next, action };
}

const SMALL_BED = { boardLongMm: 10_000, bedWidthMm: 100, bedDepthMm: 100 };
const withThe = (patch: Partial<Settings>): Settings => changeSettings(DEFAULT_SETTINGS, patch);

describe('one press answers', () => {
  it('a gap left over from a larger size', () => {
    const own = withThe({ boardLongMm: 10_000, gapMm: 9 });
    const small = changeSettings(own, { boardLongMm: 150 });
    const { next } = press('gap-too-wide', 'The gaps are too wide.', small);
    expect(next).toMatchObject({ gapMm: 1, autoGap: true });
  });

  it('a light too low for any block under it', () => {
    const low = withThe({
      boardLongMm: 150,
      lampHeightMm: 12,
      glassDiameterMm: 10,
      emitterAxialMm: 0,
      emitterLateralMm: 2,
    });
    const { next } = press('lamp-too-low', 'The light is too low.', low);
    expect(next.autoHeight).toBe(false);
  });

  it('a silhouette that light gets past', () => {
    const parts = createMask(300, 300);
    for (const [cx, cy, r] of [
      [150, 190, 75],
      [60, 60, 55],
      [240, 60, 55],
    ] as const)
      for (let i = 0; i < parts.data.length; i++)
        if (Math.hypot((i % 300) - cx, Math.floor(i / 300) - cy) < r) parts.data[i] = 1;
    const { before, action, after } = press(
      'silhouette-open',
      'The silhouette is open on some sides.',
      DEFAULT_SETTINGS,
      parts,
    );
    // Usable, but the heading does not make it sound good.
    expect(before.tone).toBe('warn');
    expect(before.title).toMatch(/^The shadow matches only \d+ % of the picture$/);
    expect(before.line).toMatch(/^The silhouette is open on some sides\. \d+ blocks/);
    expect(before.blocked).toBeUndefined();
    expect(action.kind).toBe('remove-silhouette');
    expect(after.title).toMatch(/^The shadow matches \d+ % of the picture$/);
  });

  it('a cluster of too many blocks', () => {
    const { before, then, next, after } = press(
      'too-many-blocks',
      'A cluster this big would take too many blocks.',
      withThe({ ...SMALL_BED, clusterPosition: 1 }),
    );
    // It was made all the same, closer together, and matches well.
    expect(before.title).toMatch(/^The shadow matches \d+ % of the picture$/);
    expect(before.tone).toBe('warn');
    expect(next.clusterPosition).toBe(DEFAULT_SETTINGS.clusterPosition);
    expect(then.pieces.length).toBeLessThan(400);
    expect(after.notes.map((n) => n.title)).not.toContain(
      'The light is too high for this picture.',
    );
  });

  it('a silhouette of too many blocks, which was not made', () => {
    const { before, action, then } = press(
      'too-many-blocks',
      'The silhouette would take too many blocks.',
      withThe(SMALL_BED),
      silhouetteMask('heart', 180, 165),
    );
    expect(before.title).toBe('No blocks for this picture yet');
    expect(before.line).toBe('The silhouette would take too many blocks.');
    expect(before.blocked).toBe('There are no blocks to print.');
    expect(action.kind).toBe('remove-silhouette');
    expect(then.pieces.length).toBeGreaterThan(50);
  });
});
