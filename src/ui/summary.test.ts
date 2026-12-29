import { describe, expect, it } from 'vitest';
import { type Assembly, type Metrics, type SolveReason, type SolveReport } from '../core/types';
import {
  LOW_MATCH,
  type SummaryInputs,
  UNUSABLE_MATCH,
  bigPrint,
  failureWords,
  mergeNotes,
  sizeWords,
  summarise,
} from './summary';

const AUTO: SummaryInputs = {
  autoLamp: true,
  autoSilhouetteLamp: true,
  ownThreshold: false,
  pieces: 0.5,
  speckled: false,
  plates: null,
  limit: undefined,
};

const METRICS: Metrics = {
  litBeyondClusterMm2: 303,
  litBeyondClusterPct: 1.44,
  runCoverage: [],
  outlineErrorMeanMm: 0.57,
  outlineErrorP95Mm: 1.45,
  edgeSoftnessMm: 9,
  edgeSoftnessP90Mm: 14,
  softestPartMm: 14,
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

function assembly(
  metrics: Partial<Metrics> = {},
  report: Partial<SolveReport> = {},
  boardMm = 400,
  reasons: readonly SolveReason[] = [],
): Assembly {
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
      board: { width: boardMm, height: boardMm },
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
    reasons,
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
  ].join('\n');
}

describe('a big print', () => {
  const wall = (clusterSize: number, mode: Assembly['mode'], filamentGrams = 6000): Assembly => ({
    ...assembly({ filamentGrams }, {}, 3000),
    // Seen from the lamp the picture reaches 900 mm, as a head does on 3 m.
    profile: { bins: 360, center: { x: 45, y: -35 }, runs: Array(360).fill([{ a: 10, b: 900 }]) },
    clusterSize,
    mode,
  });

  it('is said from 1 kg or five plates, not of a small one', () => {
    expect(bigPrint(wall(0.3, 'scatter', 900), 4, undefined)).toBeNull();
    expect(bigPrint(wall(0.3, 'scatter', 900), null, undefined)).toBeNull();
    expect(bigPrint(wall(0.3, 'scatter', 900), 5, undefined)?.cost).toBe(
      'About 900 g of filament on 5 plates.',
    );
    expect(bigPrint(wall(0.3, 'scatter', 1000), null, undefined)?.cost).toBe(
      'About 1.0 kg of filament.',
    );
  });

  it('is no plain tick: what it takes comes first', () => {
    const s = summarise(wall(0.7, 'scatter', 17_000), { ...AUTO, plates: 37 });
    expect(s.tone).toBe('warn');
    expect(s.cost).toBe('About 17.0 kg of filament on 37 plates.');
    expect(s.line).not.toContain('filament');
    // The figures are the headline's own: no note says them again.
    expect(s.notes.every((n) => n.info)).toBe(true);
    expect(summarise(wall(0.7, 'scatter', 120), AUTO).cost).toBeUndefined();
  });

  it('goes without the silhouette only where that saves a lot', () => {
    const one = bigPrint(wall(0.7, 'scatter'), 40, undefined);
    expect(one?.fix).toBeUndefined();
    expect(one?.text).toContain('Print one plate first');
    expect(bigPrint(wall(0.43, 'scatter', 90), 8, undefined, 149)?.cost).toContain('149 g');
    expect(bigPrint(wall(0.43, 'mosaic'), 40, undefined)?.fix).toBeUndefined();
    const mosaic = bigPrint(wall(0.7, 'mosaic'), 40, undefined);
    expect(mosaic?.fix?.kind).toBe('remove-silhouette');
    expect(mosaic?.text).toContain('Without the silhouette');
  });

  it('is told in kilograms and metres', () => {
    expect(summarise(wall(0.3, 'scatter'), AUTO).cost).toBe('About 6.0 kg of filament.');
    expect(sizeWords(3000, 2250)).toBe('3 × 2.25 m');
    expect(sizeWords(400, 300)).toBe('400 × 300 mm');
  });
});

describe('a picture larger than an ordinary bulb lights well', () => {
  const dim = 'An ordinary bulb looks dim over a picture this big.';
  it('has a note about the bulb, which is no fault of the result', () => {
    const at = (mm: number) => summarise(assembly({}, {}, mm), AUTO);
    expect(at(2000).notes.map((n) => n.title)).not.toContain(dim);
    expect(at(2400).notes.map((n) => n.title)).toContain(dim);
    expect(at(2400).tone).toBe('fit');
  });
});

describe('a picture that is no clear shape', () => {
  const small: SolveReason = { code: 'picture-too-small', scaleNeeded: 1.4 };

  it('is told first to look at what counts as dark, not to grow', () => {
    for (const [match, speckled] of [
      [0.75, true],
      [0.5, false],
    ] as const) {
      const s = summarise(assembly({ iouBeyondCluster: match }, {}, 400, [small]), {
        ...AUTO,
        speckled,
      });
      expect(s.notes[0]?.action?.kind).toBe('show-threshold');
      expect(s.notes[0]?.text).toContain('What counts as dark');
      expect(s.notes.some((n) => n.action?.kind === 'settings')).toBe(false);
    }
  });

  it('is left alone when the shadow comes out well all the same', () => {
    const s = summarise(assembly({ iouBeyondCluster: 0.95 }), { ...AUTO, speckled: true });
    expect(s.notes).toEqual([]);
  });

  it('is said to be dark all over in the heading, and not downloaded', () => {
    const s = summarise(assembly({}, {}, 400, [{ code: 'picture-all-dark' }]), AUTO);
    expect(s.title).toBe('The whole picture is dark');
    expect(s.blocked).toContain('no shape to make');
  });
});

describe('a lamp fitting', () => {
  it('that is wide for the picture is said to be, with a size that suits it', () => {
    const a = assembly({}, {}, 400);
    const at = (r: number) =>
      summarise(
        { ...a, scene: { ...a.scene, lamp: { ...a.scene.lamp, socketRadiusMm: r } } },
        AUTO,
      );
    expect(at(50).notes).toEqual([]);
    expect(at(75).notes[0]).toMatchObject({
      title: 'The lamp fitting is wide for this picture.',
      action: { patch: { boardLongMm: 600 } },
    });
  });
});

describe('summarise', () => {
  it('says the result in plain words, never the solver’s own notes', () => {
    const text = words(summarise(assembly(), AUTO));
    for (const raw of RAW_NOTES) expect(text).not.toContain(raw);
    expect(text).not.toMatch(/≈|star-shaped|penumbra|\btiles?\b|\bbins?\b|\bB\b|\bpieces?\b/);
  });

  it('counts blocks with the right plural', () => {
    expect(summarise(assembly({ pieces: 1 }), AUTO).line).toMatch(/^1 block ·/);
    expect(summarise(assembly(), AUTO).line).toMatch(/^58 blocks ·/);
  });

  it('is a fit when the shadow matches well and nothing needs attention', () => {
    const s = summarise(assembly(), AUTO);
    expect(s.tone).toBe('fit');
    expect(s.title).toBe('The shadow matches 97 % of the picture');
    expect(s.blocked).toBeUndefined();
  });

  it('names the likely cause of a low match and offers a fix', () => {
    const s = summarise(
      assembly({ iouBeyondCluster: (LOW_MATCH + UNUSABLE_MATCH) / 2 }, {}, 400, [
        { code: 'silhouette-overhang', share: 0.27 },
        { code: 'poor-match', severity: 'failed', litShare: 0.6, iou: 0.4 },
      ]),
      AUTO,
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

  it('says "only" of a weak match, with the cause and what it takes, and leaves Download on', () => {
    const weak: SolveReason = { code: 'poor-match', severity: 'weak', litShare: 0.12, iou: 0.8 };
    const fine: SolveReason = { code: 'detail-too-fine', lostShare: 0.2, minWidthMm: 4 };
    const s = (reasons: SolveReason[]) =>
      summarise(assembly({ iouBeyondCluster: 0.8 }, {}, 400, reasons), AUTO);
    expect(s([fine, weak])).toMatchObject({
      tone: 'warn',
      title: 'The shadow matches only 80 % of the picture',
    });
    expect(s([fine, weak]).line).toMatch(/^Parts of the picture are too fine\. 58 blocks/);
    expect(s([fine, weak]).blocked).toBeUndefined();
    // With no other cause the match itself has a note, with a way on.
    expect(s([weak]).notes[0]?.action?.kind).toBe('choose-picture');
  });

  it('blocks Download, with its reason, when the shadow hardly matches (head and heart on 150 mm)', () => {
    const s = summarise(
      assembly({ iouBeyondCluster: 0 }, { infeasibleBins: 3 }, 150, [
        { code: 'silhouette-overhang', share: 0.27 },
      ]),
      AUTO,
    );
    expect(s.title).toBe('The shadow hardly matches the picture');
    expect(s.line).toBe('It matches 0 %. The silhouette sticks out of the picture.');
    expect(s.notes[0]?.action).toEqual({
      kind: 'settings',
      label: 'Make the picture 400 mm',
      patch: { boardLongMm: 400 },
    });
    expect(s.blocked).toBe('The shadow hardly matches the picture yet.');
  });

  it('says a reason whatever the verdict, and its symptom not again', () => {
    const s = summarise(
      assembly({}, { infeasibleBins: 40 }, 400, [
        { code: 'lamp-too-high', heightMm: 200, minHeightMm: 25, maxHeightMm: 90 },
      ]),
      AUTO,
    );
    expect(s.notes.map((n) => n.title)).toEqual(['The light is too high for this picture.']);
    expect(s.blocked).toBeUndefined();
  });

  it('does not judge, or block, a shadow with nothing left to score', () => {
    const s = summarise(
      {
        ...assembly({ iouBeyondCluster: 0 }, {}, 400, [
          { code: 'cluster-covers-picture', visibleShare: 0.004 },
        ]),
        status: 'not-scorable',
      },
      AUTO,
    );
    expect(s.title).toBe('There is hardly any shadow to judge');
    expect(s.blocked).toBeUndefined();
    expect(words(s)).not.toContain('0 %.');
    expect(s.notes[0]?.action?.kind).toBe('remove-silhouette');
  });

  it('says that light between the blocks near the lamp is normal', () => {
    expect(summarise(assembly(), AUTO).line).toMatch(/Light between the blocks .* is normal\.$/);
  });

  it('takes the bigger board from the result, so the same fix twice asks for the same board', () => {
    const small = assembly({}, {}, 200, [{ code: 'picture-too-small', scaleNeeded: 1.5 }]);
    const action = summarise(small, AUTO).notes[0]?.action;
    expect(action).toMatchObject({ kind: 'settings', patch: { boardLongMm: 300 } });
  });

  it('says once that several separate parts are left out', () => {
    const part = (bins: number, uncoveredBins = bins): SolveReport['droppedFeatures'][number] => ({
      run: 2,
      bins,
      uncoveredBins,
      reason: '',
    });
    const { notes } = summarise(
      assembly({}, { droppedFeatures: [part(4), part(12), part(7), part(20, 5)] }),
      AUTO,
    );
    expect(notes.map((n) => n.title)).toEqual([
      '3 separate parts of the picture are left out.',
      'A separate part of the picture is only partly drawn.',
    ]);
    expect(notes[0]?.text).toContain('The widest is about 12° wide');
  });
});

describe('mergeNotes', () => {
  it('keeps one of each, in order', () => {
    const a = { title: 'A.', text: '1' };
    const b = { title: 'A.', text: '2' };
    expect(mergeNotes([a, b, { ...a }, b])).toEqual([a, b]);
  });
});

describe('failureWords', () => {
  const none = { hasSilhouette: false, ownThreshold: false };

  it('names a cause the person can mend, and its fix', () => {
    expect(failureWords('picture-empty', none).fixes).toEqual(['invert-picture']);
    expect(failureWords('picture-empty', { ...none, ownThreshold: true }).fixes).toEqual([
      'auto-threshold',
      'invert-picture',
    ]);
    const silhouette = failureWords('silhouette-empty', { ...none, hasSilhouette: true });
    expect(silhouette.line).toMatch(/^The silhouette has nothing dark/);
    expect(silhouette.fixes).toEqual(['invert-silhouette', 'remove-silhouette']);
    expect(failureWords('scene', none).fixes).toEqual(['default-lamp']);
    expect(failureWords('cluster-size', none).fixes).toEqual(['retry']);
    expect(failureWords('did-not-load', none).line).toContain('did not load');
  });

  it('offers to remove a silhouette that may be the cause of one without a name', () => {
    expect(failureWords(undefined, none).fixes).toEqual(['retry']);
    expect(failureWords(undefined, { ...none, hasSilhouette: true }).fixes).toEqual([
      'remove-silhouette',
      'retry',
    ]);
  });
});

describe('a silhouette whose lamp is held where it draws badly', () => {
  const said = (bins: number, held: Partial<SummaryInputs>) =>
    summarise({ ...assembly({}, { infeasibleBins: bins }), mode: 'mosaic' }, { ...AUTO, ...held })
      .notes[0];

  it('offers the best spot, where much of the outline is out of reach', () => {
    const both = said(100, { autoLamp: false, autoSilhouetteLamp: false });
    expect(both?.title).toBe('Some of the outline is out of reach.');
    expect(both?.action).toMatchObject({ patch: { autoSilhouetteLamp: true } });
    expect(both?.other).toMatchObject({ patch: { autoLamp: true } });
    expect(said(5, { autoLamp: false })?.action).toBeUndefined();
    expect(said(100, {})?.action).toBeUndefined();
  });
});

describe('the size of a silhouette', () => {
  it('is said beside the blocks that form it', () => {
    const { line } = summarise(
      assembly({}, { silhouetteMm: { width: 213.6, height: 130.2 } }),
      AUTO,
    );
    expect(line).toContain('58 blocks · silhouette 214 × 130 mm · about');
  });
});

describe('how soft the edge is', () => {
  const line = (edgeSoftnessMm: number): string =>
    summarise(assembly({ edgeSoftnessMm }), AUTO).line;

  it('is said only where it takes away from the picture', () => {
    expect(line(9)).not.toContain('soft');
    expect(line(24)).toContain("The shadow's edge is soft, about 24 mm wide.");
  });
});
