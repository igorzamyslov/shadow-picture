import { describe, expect, it } from 'vitest';
import { type SolveReason } from '../core/types';
import { type ReasonContext, pictureAdvice, reasonNote } from './reasonNotes';

/** One of each code: the type fails to compile when the core adds one that is not here. */
const REASONS: { readonly [C in SolveReason['code']]: Extract<SolveReason, { code: C }> } = {
  'picture-all-dark': { code: 'picture-all-dark' },
  'no-lamp-room': { code: 'no-lamp-room', widestRadiusMm: 15, neededRadiusMm: 25 },
  'lamp-off-picture': { code: 'lamp-off-picture' },
  'picture-too-small': { code: 'picture-too-small', scaleNeeded: 1.5 },
  'lamp-too-high': { code: 'lamp-too-high', heightMm: 200, minHeightMm: 25, maxHeightMm: 90 },
  'lamp-too-low': { code: 'lamp-too-low', heightMm: 12, minHeightMm: 17 },
  'picture-too-thin': { code: 'picture-too-thin', widthMm: 10, minWidthMm: 30 },
  'silhouette-open': { code: 'silhouette-open', openShare: 0.3 },
  'printer-too-low': {
    code: 'printer-too-low',
    bedHeightMm: 120,
    neededBedHeightMm: 260,
    maxLampHeightMm: 80.6,
  },
  'detail-too-fine': { code: 'detail-too-fine', lostShare: 0.2, minWidthMm: 4 },
  'parts-over-budget': { code: 'parts-over-budget', droppedPieces: 4, keptPieces: 40 },
  'too-many-blocks': { code: 'too-many-blocks', blocks: 5100, maxBlocks: 1500, neededPieceMm: 166 },
  'pieces-broke-rules': { code: 'pieces-broke-rules', pieces: 1 },
  'silhouette-too-thin': {
    code: 'silhouette-too-thin',
    depthMm: 10,
    neededMm: 25,
    scaleNeeded: 1.4,
  },
  'silhouette-held-small': {
    code: 'silhouette-held-small',
    maxMm: 100,
    leastMm: 140.4,
    freeMm: 230.2,
  },
  'silhouette-overhang': { code: 'silhouette-overhang', share: 0.27 },
  'cluster-covers-picture': { code: 'cluster-covers-picture', visibleShare: 0.004 },
  'poor-match': { code: 'poor-match', severity: 'failed', litShare: 0.5, iou: 0.4 },
};

const CONTEXT: ReasonContext = {
  boardLongMm: 400,
  mode: 'scatter',
  autoLamp: true,
  autoSilhouetteLamp: true,
  ownThreshold: false,
  pieces: 0.5,
  lampHeightMm: 150,
  leastLampHeightMm: 28,
  pictureFirst: false,
};
const note = (code: SolveReason['code'], more: Partial<ReasonContext> = {}) =>
  reasonNote(REASONS[code], { ...CONTEXT, ...more });

describe('reasonNote', () => {
  it.each(Object.values(REASONS))('says $code in plain words', (reason) => {
    for (const mode of ['scatter', 'mosaic'] as const) {
      const { title, text } = reasonNote(reason, { ...CONTEXT, mode });
      expect(title).toMatch(/^[A-Z0-9].*\.$/);
      expect(text).toMatch(/\.$/);
      expect(`${title} ${text}`).not.toMatch(/undefined|NaN|Infinity|penumbra|\bpieces?\b/);
    }
  });

  it('offers the change that answers it', () => {
    expect(note('picture-too-small').action).toMatchObject({ patch: { boardLongMm: 600 } });
    expect(note('lamp-too-high').action).toMatchObject({ patch: { lampHeightMm: 90 } });
    expect(note('parts-over-budget', { pieces: 0.3 }).action).toMatchObject({
      patch: { pieces: 0.55 },
    });
    expect(note('pieces-broke-rules').text).toContain('Another number of blocks');
    expect(note('lamp-too-low').action).toMatchObject({ patch: { lampHeightMm: 28 } });
    expect(note('picture-too-thin').action?.kind).toBe('choose-picture');
    expect(note('poor-match').action?.kind).toBe('choose-picture');
    expect(note('silhouette-open').action?.kind).toBe('remove-silhouette');
    expect(note('silhouette-open', { autoLamp: false })).toMatchObject({
      action: { patch: { autoLamp: true } },
      other: { kind: 'remove-silhouette' },
    });
    expect(note('silhouette-overhang').action?.kind).toBe('remove-silhouette');
    expect(note('picture-all-dark', { ownThreshold: true }).action?.kind).toBe('auto-threshold');
    expect(note('lamp-off-picture', { autoLamp: false }).action).toMatchObject({
      patch: { autoLamp: true },
    });
  });

  it('offers the best spot wherever the lamp is held, in the silhouette first', () => {
    for (const code of ['silhouette-open', 'silhouette-too-thin', 'silhouette-overhang'] as const) {
      const both = note(code, { autoLamp: false, autoSilhouetteLamp: false });
      expect(both.action).toMatchObject({ patch: { autoSilhouetteLamp: true } });
      expect(both.other).toMatchObject({ patch: { autoLamp: true } });
      expect(both.action?.label).not.toBe(both.other?.label);
    }
  });

  it('says why a silhouette is not as small as asked, or that being held small costs', () => {
    const least = note('silhouette-held-small');
    expect(least.text).toContain('141 mm across to hide behind, so it is that size and not 100 mm');
    expect(least.action).toMatchObject({ patch: { silhouetteMaxMm: 141 } });
    expect(least.other).toMatchObject({ patch: { silhouetteMaxMm: 0 } });
    const placed = note('silhouette-held-small', { autoSilhouetteLamp: false });
    expect(placed.other).toMatchObject({ patch: { autoSilhouetteLamp: true } });
    const costs = reasonNote({ code: 'silhouette-held-small', maxMm: 150, freeMm: 230 }, CONTEXT);
    expect(costs.text).toContain('You set it to 150 mm at most. At about 230 mm');
    expect(costs.action).toMatchObject({ patch: { silhouetteMaxMm: 0 } });
  });

  it('answers too many blocks with a bigger printer, or without the silhouette', () => {
    expect(note('too-many-blocks').text).toContain('A bed at least 176 mm wide and deep');
    expect(note('too-many-blocks').action).toBeUndefined();
    expect(note('too-many-blocks', { mode: 'mosaic' }).action?.kind).toBe('remove-silhouette');
    for (const mode of ['scatter', 'mosaic'] as const)
      expect(note('too-many-blocks', { mode }).other?.kind).toBe('show-printer');
  });

  it('tells a weak match from a failed one', () => {
    const weak = (litShare: number) =>
      reasonNote({ code: 'poor-match', severity: 'weak', litShare, iou: 0.8 }, CONTEXT);
    expect(weak(0.12).title).not.toBe(note('poor-match').title);
    expect(weak(0.12).text).toContain('12 % of it stays lit.');
    expect(weak(0.01).text).toContain('The shadow spills past its outline.');
  });

  it('lowers the light for a low printer, or leads to the printer’s size', () => {
    const low = note('printer-too-low');
    expect(low.text).toContain('the tallest blocks need 260 mm, and the printer is set to 120 mm');
    expect(low.action).toEqual({
      kind: 'settings',
      label: 'Lower the light to 80 mm',
      patch: { lampHeightMm: 80 },
    });
    expect(low.other?.kind).toBe('show-printer');
    // A light that this bulb does not allow is no way out.
    const big = note('printer-too-low', { leastLampHeightMm: 90 });
    expect(big.action).toBeUndefined();
    expect(big.other?.kind).toBe('show-printer');
  });

  it('never promises that a size mends it, and offers none for a picture that is no clear shape', () => {
    for (const reason of Object.values(REASONS))
      expect(reasonNote(reason, CONTEXT).text).not.toMatch(/\bfix(es)?\b/);
    expect(note('detail-too-fine').text).toContain('may not be enough');
    for (const code of ['picture-too-small', 'no-lamp-room'] as const) {
      expect(note(code).action?.kind).toBe('settings');
      const poor = note(code, { pictureFirst: true });
      expect(poor.action).toBeUndefined();
      expect(poor.text).not.toMatch(/size/);
    }
    expect(pictureAdvice(true).action?.kind).toBe('show-threshold');
    expect(pictureAdvice(true).other?.kind).toBe('choose-picture');
  });

  it('says a large size in metres', () => {
    expect(note('picture-too-small', { boardLongMm: 1100 }).action).toMatchObject({
      label: 'Make the picture 1.7 m',
      patch: { boardLongMm: 1700 },
    });
  });

  it('offers none that would change nothing or that no field allows', () => {
    expect(note('parts-over-budget', { pieces: 1 }).action).toBeUndefined();
    // The usual number has been raised by itself already.
    expect(note('parts-over-budget').action).toBeUndefined();
    expect(note('picture-too-small', { boardLongMm: 9000 }).action).toBeUndefined();
    expect(note('lamp-off-picture').action).toBeUndefined();
    expect(note('cluster-covers-picture').action).toBeUndefined();
  });
});
