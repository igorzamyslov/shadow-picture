import { describe, expect, it } from 'vitest';
import { type Assembly, type Metrics, type SolveReport } from '../core/types';
import { LOW_MATCH, UNUSABLE_MATCH, count, failureWords, percent, summarise } from './summary';

const METRICS: Metrics = {
  litBeyondClusterMm2: 303,
  litBeyondClusterPct: 1.44,
  runCoverage: [],
  outlineErrorMeanMm: 0.57,
  outlineErrorP95Mm: 1.45,
  spill: 0.02,
  iouBeyondCluster: 0.967,
  coverageBeyondCluster: 0.98,
  innerLeak: 0.06,
  pieces: 58,
  tallestMm: 30.8,
  volumeMm3: 185031,
  filamentMm3: 98857,
  filamentGrams: 122.6,
  infeasibleBins: 0,
  droppedFeatures: 0,
};

/** The solver's own notes, as the reviewed build showed them word for word. */
const RAW_NOTES = [
  'lamp at (8.0, 0.0) mm, star-shaped 100 %',
  'penumbra ≈ 6.6 mm; picture filtered at 2.3 mm',
  '54 tiles (shards), B covered 76 % (96.0 % except gaps)',
  '3 outline bins fall short: their rim tile could not stand to the cone',
  '1 tiles broke a build rule and were left out',
];

function assembly(metrics: Partial<Metrics> = {}, report: Partial<SolveReport> = {}): Assembly {
  const pieces = Array.from({ length: metrics.pieces ?? METRICS.pieces }, (_, id) => ({
    id,
    footprint: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ],
    role: 'tile' as const,
    plane: null,
    minHeightMm: 1.5,
  }));
  return {
    scene: {
      board: { width: 400, height: 400 },
      lamp: {
        x: 45,
        y: -35,
        heightMm: 40,
        glassDiameterMm: 45,
        emitterLateralMm: 8,
        emitterAxialMm: 4,
      },
    },
    pieces,
    mode: 'mosaic',
    status: 'ok',
    reasons: [],
    metrics: { ...METRICS, ...metrics },
    report: {
      infeasibleBins: 0,
      droppedFeatures: [],
      mosaicCoverage: { tiled: 0.87, exceptGaps: 0.9966 },
      notes: RAW_NOTES,
      ...report,
    },
    profile: { bins: 360, center: { x: 45, y: -35 }, runs: [[{ a: 10, b: 100 }]] },
    clusterSize: 0.6,
  };
}

/** Every word the summary would put on screen. */
function words(s: ReturnType<typeof summarise>): string {
  return [
    s.title,
    s.line,
    ...s.notes.flatMap((n) => [n.title, n.text, n.action?.label ?? '']),
    ...s.details.flatMap((d) => [d.label, d.value]),
  ].join('\n');
}

describe('percent', () => {
  it('never rounds up to 100 % or down to 0 % a figure that is not', () => {
    expect(percent(0.997)).toBe('99.7 %');
    expect(percent(0.9999)).toBe('99.9 %');
    expect(percent(1)).toBe('100 %');
    expect(percent(0.004)).toBe('0.4 %');
    expect(percent(0.0001)).toBe('under 0.1 %');
    expect(percent(0)).toBe('0 %');
    expect(percent(0.967)).toBe('97 %');
  });
});

describe('count', () => {
  it('says one block, two blocks', () => {
    expect(count(1, 'block')).toBe('1 block');
    expect(count(2, 'block')).toBe('2 blocks');
    expect(count(0, 'block')).toBe('0 blocks');
  });
});

describe('summarise', () => {
  it('says the result in plain words, never the solver’s own notes', () => {
    const text = words(summarise(assembly(), 400, 1234));
    for (const raw of RAW_NOTES) expect(text).not.toContain(raw);
    expect(text).not.toMatch(/≈|star-shaped|penumbra|\btiles?\b|\bbins?\b|\bB\b|\bpieces?\b/);
    expect(text).toContain('99.7 %, not counting the gaps');
    expect(text).toContain('45 mm right and 35 mm down from the centre');
  });

  it('counts blocks with the right plural', () => {
    expect(summarise(assembly({ pieces: 1 }), 400, null).line).toMatch(/^1 block ·/);
    expect(summarise(assembly(), 400, null).line).toMatch(/^58 blocks ·/);
  });

  it('is a fit when the shadow matches well and nothing needs attention', () => {
    const s = summarise(assembly(), 400, null);
    expect(s.tone).toBe('fit');
    expect(s.title).toBe('The shadow matches 97 % of the picture');
    expect(s.blocked).toBeUndefined();
  });

  it('names the likely cause of a low match and offers a fix', () => {
    const s = summarise(
      assembly(
        { iouBeyondCluster: (LOW_MATCH + UNUSABLE_MATCH) / 2 },
        { silhouetteOverhang: 0.27 },
      ),
      400,
      null,
    );
    expect(s.tone).toBe('warn');
    expect(s.title).toMatch(/^The shadow matches only \d+ % of the picture$/);
    expect(s.line).toBe('The silhouette sticks out of the picture.');
    expect(s.notes[0]?.action).toEqual({
      kind: 'remove-silhouette',
      label: 'Remove the silhouette',
    });
    expect(s.blocked).toBeUndefined();
  });

  it('blocks Download, with its reason, when the shadow hardly matches (head and heart on 150 mm)', () => {
    const s = summarise(
      assembly({ iouBeyondCluster: 0 }, { silhouetteOverhang: 0.27, infeasibleBins: 3 }),
      150,
      null,
    );
    expect(s.title).toBe('The shadow hardly matches the picture');
    expect(s.line).toBe('It matches 0 %. The silhouette sticks out of the picture.');
    expect(s.notes[0]?.action).toEqual({
      kind: 'board',
      label: 'Use a 400 mm board',
      boardLongMm: 400,
    });
    expect(s.blocked).toBe('The shadow hardly matches the picture yet.');
  });

  it('offers a bigger board when the picture is small for the lamp', () => {
    const s = summarise(assembly({}, { lampGate: { scaleNeeded: 2.07 } }), 150, null);
    const note = s.notes.find((n) => n.title === 'The picture is small for the lamp.');
    expect(note?.action).toEqual({ kind: 'board', label: 'Use a 320 mm board', boardLongMm: 320 });
  });

  it('says a failed solve in plain words', () => {
    expect(failureWords('the picture is empty: nothing dark to cast a shadow of')).toMatch(
      /^The picture has nothing dark/,
    );
    expect(failureWords('invalid scene: lamp outside the board')).not.toContain('invalid scene');
  });
});
