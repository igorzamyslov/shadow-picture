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
  'gap-too-wide': { code: 'gap-too-wide', gapMm: 20, maxGapMm: 5 },
  'silhouette-open': { code: 'silhouette-open', openShare: 0.3 },
  'printer-too-low': {
    code: 'printer-too-low',
    bedHeightMm: 120,
    neededBedHeightMm: 260,
    maxLampHeightMm: 80.6,
  },
  'glow-too-large': { code: 'glow-too-large', penumbraMm: 12, minLampHeightMm: 60 },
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
  'silhouette-overhang': { code: 'silhouette-overhang', share: 0.27 },
  'cluster-covers-picture': { code: 'cluster-covers-picture', visibleShare: 0.004 },
  'poor-match': { code: 'poor-match', severity: 'failed', litShare: 0.5, iou: 0.4 },
};

const CONTEXT: ReasonContext = {
  boardLongMm: 400,
  mode: 'scatter',
  autoLamp: true,
  ownThreshold: false,
  pieces: 0.5,
  clusterPosition: 0.4,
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
    expect(note('glow-too-large').action).toMatchObject({ patch: { lampHeightMm: 60 } });
    expect(note('parts-over-budget').action).toMatchObject({ patch: { pieces: 0.75 } });
    expect(note('pieces-broke-rules').action?.kind).toBe('shuffle');
    expect(note('lamp-too-low').action).toMatchObject({ patch: { lampHeightMm: 28 } });
    expect(note('gap-too-wide').action).toMatchObject({
      label: 'Set the gap to 1 mm',
      patch: { autoGap: true },
    });
    expect(note('picture-too-thin').action?.kind).toBe('choose-picture');
    expect(note('poor-match').action?.kind).toBe('choose-picture');
    expect(note('silhouette-open').action?.kind).toBe('remove-silhouette');
    expect(note('silhouette-overhang').action?.kind).toBe('remove-silhouette');
    expect(note('picture-all-dark', { ownThreshold: true }).action?.kind).toBe('auto-threshold');
    expect(note('lamp-off-picture', { autoLamp: false }).action).toMatchObject({
      patch: { autoLamp: true },
    });
  });

  it('answers too many blocks with a smaller cluster, or without the silhouette', () => {
    const wide = note('too-many-blocks', { clusterPosition: 1 });
    expect(wide.action).toMatchObject({ patch: { clusterPosition: 0.4 } });
    expect(wide.text).toContain('A bed at least 176 mm wide and deep');
    expect(note('too-many-blocks', { mode: 'mosaic' }).action?.kind).toBe('remove-silhouette');
    for (const mode of ['scatter', 'mosaic'] as const)
      expect(note('too-many-blocks', { mode }).other).toMatchObject({ field: 'bed' });
    // A cluster that is no bigger than usual has nothing to go back to.
    expect(note('too-many-blocks', { clusterPosition: 0.4 }).action).toBeUndefined();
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
    expect(note('picture-too-small', { boardLongMm: 9000 }).action).toBeUndefined();
    expect(note('lamp-off-picture').action).toBeUndefined();
    expect(note('cluster-covers-picture', { clusterPosition: 0 }).action).toBeUndefined();
  });
});
