import { describe, expect, it } from 'vitest';
import { REPAIR_WORK_BOARDS } from './repair';
import { MAX_BLOCKS } from './sizes';
import { SMALL_BED, mosaic, run, sceneOf } from './sizes.testutil';

describe('the work of a solve is bounded', () => {
  // In simulated pixels, not seconds: those depend on the machine. One trial
  // may run over the limit, by a board at the most.
  it.each([
    [400, 40],
    [3000, 110],
    // A lamp so high that every shadow is long: 37 s before the limit. (The
    // usual one at this size is in the next test.)
    [10_000, 1000],
  ])('%i mm under a %i mm lamp, spread wide from the smallest bed', (long, lampMm) => {
    const a = run(sceneOf(long, lampMm), 'bird', {
      clusterPosition: 1,
      maxPieceMm: SMALL_BED,
      solverMmPerPx: long / 400,
    });
    expect(a.report.repairBoards).toBeGreaterThan(0);
    expect(a.report.repairBoards).toBeLessThanOrEqual(REPAIR_WORK_BOARDS + 1);
    expect(a.pieces.length).toBeLessThanOrEqual(MAX_BLOCKS);
  });

  it('a design over the limit is made more compact, and says what would do', () => {
    const a = run(sceneOf(10_000), 'head', {
      clusterPosition: 1,
      maxPieceMm: SMALL_BED,
      solverMmPerPx: 25,
    });
    expect(a.pieces.length).toBeLessThanOrEqual(MAX_BLOCKS);
    expect(a.report.repairBoards).toBeLessThanOrEqual(REPAIR_WORK_BOARDS + 1);
    expect(a.status).toBe('ok');
    const r = a.reasons.find((x) => x.code === 'too-many-blocks');
    if (r?.code !== 'too-many-blocks') throw new Error(JSON.stringify(a.reasons));
    expect(r.blocks).toBeGreaterThan(MAX_BLOCKS);
    expect(r.maxBlocks).toBe(MAX_BLOCKS);
    // The bed it names is enough.
    const bed = { width: r.neededPieceMm, depth: r.neededPieceMm, height: 250 };
    const b = run(sceneOf(10_000), 'head', {
      clusterPosition: 1,
      maxPieceMm: bed,
      solverMmPerPx: 25,
    });
    expect(b.reasons.map((x) => x.code)).not.toContain('too-many-blocks');
    expect(b.pieces.length).toBeLessThanOrEqual(MAX_BLOCKS);
  });

  it('a mosaic over the limit is not started', () => {
    const s = sceneOf(10_000);
    const a = run(s, 'head', { ...mosaic('shards', s, SMALL_BED), solverMmPerPx: 25 });
    expect(a.status).toBe('unsuitable');
    expect(a.pieces).toEqual([]);
    expect(a.reasons.map((x) => x.code)).toEqual(['too-many-blocks']);
  });
});
