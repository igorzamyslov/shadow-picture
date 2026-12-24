import { describe, expect, it } from 'vitest';
import { type SolveReason } from '../core/types';
import { type ReasonContext, reasonNote } from './reasonNotes';

/** One of each code: the type fails to compile when the core adds one that is not here. */
const REASONS: { readonly [C in SolveReason['code']]: Extract<SolveReason, { code: C }> } = {
  'picture-all-dark': { code: 'picture-all-dark' },
  'no-lamp-room': { code: 'no-lamp-room', widestRadiusMm: 15, neededRadiusMm: 25 },
  'lamp-off-picture': { code: 'lamp-off-picture' },
  'picture-too-small': { code: 'picture-too-small', scaleNeeded: 1.5 },
  'lamp-too-high': { code: 'lamp-too-high', heightMm: 200, minHeightMm: 25, maxHeightMm: 90 },
  'glow-too-large': { code: 'glow-too-large', penumbraMm: 12, minLampHeightMm: 60 },
  'detail-too-fine': { code: 'detail-too-fine', lostShare: 0.2, minWidthMm: 4 },
  'parts-over-budget': { code: 'parts-over-budget', droppedPieces: 4, keptPieces: 40 },
  'pieces-broke-rules': { code: 'pieces-broke-rules', pieces: 1 },
  'silhouette-too-thin': {
    code: 'silhouette-too-thin',
    depthMm: 10,
    neededMm: 25,
    scaleNeeded: 1.4,
  },
  'silhouette-overhang': { code: 'silhouette-overhang', share: 0.27 },
  'cluster-covers-picture': { code: 'cluster-covers-picture', visibleShare: 0.004 },
  'poor-match': { code: 'poor-match', litShare: 0.5, iou: 0.4 },
};

const CONTEXT: ReasonContext = {
  boardLongMm: 400,
  mode: 'scatter',
  autoLamp: true,
  ownThreshold: false,
  pieces: 0.5,
  clusterSize: 0.6,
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
    expect(note('silhouette-overhang').action?.kind).toBe('remove-silhouette');
    expect(note('picture-all-dark', { ownThreshold: true }).action?.kind).toBe('auto-threshold');
    expect(note('lamp-off-picture', { autoLamp: false }).action).toMatchObject({
      patch: { autoLamp: true },
    });
  });

  it('offers none that would change nothing or that no field allows', () => {
    expect(note('parts-over-budget', { pieces: 1 }).action).toBeUndefined();
    expect(note('picture-too-small', { boardLongMm: 1100 }).action).toBeUndefined();
    expect(note('lamp-off-picture').action).toBeUndefined();
    expect(note('cluster-covers-picture', { clusterSize: 0 }).action).toBeUndefined();
  });
});
