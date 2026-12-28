/**
 * The kit: counted in the background, counted again for the Download dialog, and made and saved.
 * The exporters come on their own, the first time any of these needs them.
 */

import { useEffect, useRef, useState } from 'react';
import { meshPitchFor } from '../core/scale';
import { type Assembly, type Scene } from '../core/types';
import type * as Exporters from '../export/index';
import { type BuildKitOptions, type KitSummary } from '../export/index';
import { downloadBlob } from '../io/imageLoader';
import { PlainError, plainWords } from '../io/plainError';
import { baseName, zip } from '../io/zip';
import { type KitError } from './KitDialog';
import { makeProject } from './project';
import { type Printer, type Settings } from './settings';
import { type Work } from './work';

/** The plates and pages are counted once the person rests: it takes up to a fifth of a second. */
const COUNT_AFTER_MS = 400;
/** Long enough for "Preparing…" to be on screen before the kit takes the main thread. */
const PAINT_MS = 30;

/** What the kit is printed on, for the summary and the files alike. */
function printOptions(
  assembly: Assembly,
  s: Printer & Pick<Settings, 'mounting' | 'fittingMm'>,
): BuildKitOptions {
  return {
    // A large picture needs no finer mesh than its own detail, and its files would be huge.
    meshPitchMm: meshPitchFor(assembly.scene),
    bed: { widthMm: s.bedWidthMm, depthMm: s.bedDepthMm, heightMm: s.bedHeightMm },
    paper: s.paper,
    mounting: s.mounting,
    ...(s.mounting === 'surface' ? { holderDiameterMm: s.fittingMm } : {}),
  };
}

function kitOptions(
  assembly: Assembly,
  { picture, silhouette }: Work,
  settings: Settings,
): BuildKitOptions {
  return {
    ...printOptions(assembly, settings),
    ...(picture ? { project: makeProject(settings, picture, silhouette) } : {}),
  };
}

const NOT_COUNTED =
  'Something went wrong while counting the blocks. Shuffle them, then download again.';
const NO_GAUGE = 'Something went wrong while making the gauge. Try again.';
const NOT_MADE = 'Something went wrong while making the files. Shuffle the blocks, then try again.';

/** The exporters come on their own, and may not: the connection dropped, or the app was updated. */
class DidNotLoad extends PlainError {}
async function loadExport(): Promise<typeof Exporters> {
  try {
    return await import('../export/index');
  } catch (e) {
    console.error(e);
    throw new DidNotLoad(
      'A part of this page did not load. Check your connection and try again. If that does not help, reload the page. Your settings are kept, but you will have to choose the picture again.',
    );
  }
}
const kitError = (e: unknown, otherwise: string): KitError => ({
  text: plainWords(e, otherwise),
  reload: e instanceof DidNotLoad,
});

export interface KitBuild {
  /** The plates and pages of a result, for the details. */
  readonly counted: { readonly for: Assembly; readonly kit: KitSummary } | null;
  /** The result the Download dialog is about, while it is open. */
  readonly kitFor: Assembly | null;
  readonly kitSummary: KitSummary | null;
  readonly downloadError: KitError | null;
  readonly saving: boolean;
  /** The kit last saved, and for which result: the notice says so until the result changes. */
  readonly downloaded: { readonly file: string; readonly for: Assembly } | null;
  readonly openDownload: () => void;
  readonly closeDownload: () => void;
  readonly download: () => Promise<void>;
  readonly forgetDownloaded: () => void;
  /** Save the lamp gauge by itself, for the light this scene has. */
  readonly downloadGauge: (scene: Scene) => Promise<void>;
  readonly gaugeSaving: boolean;
  readonly gaugeError: string | null;
}

/** `current` is the result of what the page holds now, or null while there is none. */
export function useKitBuild(current: Assembly | null, work: Work, settings: Settings): KitBuild {
  const { picture } = work;
  const { bedWidthMm, bedDepthMm, bedHeightMm, paper, mounting, fittingMm } = settings;
  const [kitFor, setKitFor] = useState<KitBuild['kitFor']>(null);
  const [kitSummary, setKitSummary] = useState<KitBuild['kitSummary']>(null);
  const [counted, setCounted] = useState<KitBuild['counted']>(null);
  const [saving, setSaving] = useState(false);
  const [downloadError, setDownloadError] = useState<KitBuild['downloadError']>(null);
  const [downloaded, setDownloaded] = useState<KitBuild['downloaded']>(null);
  const [gaugeSaving, setGaugeSaving] = useState(false);
  const [gaugeError, setGaugeError] = useState<string | null>(null);
  /** The Download dialog's count: only the one asked for last may land in it. */
  const countChoice = useRef(0);

  // Counted in the background for the details, so that a big job shows before anyone asks for it.
  const countable = current !== null && current.pieces.length > 0 ? current : null;
  useEffect(() => {
    if (!countable) return undefined;
    let wanted = true;
    const t = setTimeout(() => {
      const count = async (): Promise<void> => {
        const kit = await loadExport();
        if (!wanted) return;
        const print = printOptions(countable, {
          bedWidthMm,
          bedDepthMm,
          bedHeightMm,
          paper,
          mounting,
          fittingMm,
        });
        setCounted({ for: countable, kit: kit.summariseKit(countable, print) });
      };
      // The Download dialog asks again, and says so if it fails.
      count().catch(console.error);
    }, COUNT_AFTER_MS);
    return (): void => {
      wanted = false;
      clearTimeout(t);
    };
  }, [countable, bedWidthMm, bedDepthMm, bedHeightMm, paper, mounting, fittingMm]);

  const openDownload = (): void => {
    if (!current) return;
    const choice = ++countChoice.current;
    setKitFor(current);
    setKitSummary(null);
    setDownloadError(null);
    const count = async (): Promise<KitSummary> => {
      const kit = await loadExport();
      return kit.summariseKit(current, kitOptions(current, work, settings));
    };
    count().then(
      (counted) => {
        if (choice === countChoice.current) setKitSummary(counted);
      },
      (e: unknown) => {
        const error = kitError(e, NOT_COUNTED);
        if (choice === countChoice.current) setDownloadError(error);
      },
    );
  };

  const download = async (): Promise<void> => {
    if (!current || !picture) return;
    setSaving(true);
    setDownloadError(null);
    setDownloaded(null);
    try {
      const kit = await loadExport();
      await new Promise((resolve) => setTimeout(resolve, PAINT_MS));
      const base = `${baseName(picture.name)}-shadow-kit`;
      const archive = zip(
        kit
          .buildKit(current, kitOptions(current, work, settings))
          .map((f) => ({ name: `${base}/${f.name}`, data: f.content })),
      );
      downloadBlob(new Blob([archive], { type: 'application/zip' }), `${base}.zip`);
      setDownloaded({ file: `${base}.zip`, for: current });
      setKitFor(null);
    } catch (e) {
      setDownloadError(kitError(e, NOT_MADE));
    } finally {
      setSaving(false);
    }
  };

  const downloadGauge = async (scene: Scene): Promise<void> => {
    setGaugeSaving(true);
    setGaugeError(null);
    try {
      const kit = await loadExport();
      const bed = { width: bedWidthMm, depth: bedDepthMm, height: bedHeightMm };
      const files = kit.gaugeKit(scene, mounting, fittingMm, bed);
      const archive = zip(files.map((f) => ({ name: `lamp-gauge/${f.name}`, data: f.content })));
      downloadBlob(new Blob([archive], { type: 'application/zip' }), 'lamp-gauge.zip');
    } catch (e) {
      setGaugeError(plainWords(e, NO_GAUGE));
    } finally {
      setGaugeSaving(false);
    }
  };

  return {
    downloadGauge,
    gaugeSaving,
    gaugeError,
    counted,
    kitFor,
    kitSummary,
    downloadError,
    saving,
    downloaded,
    openDownload,
    closeDownload: (): void => {
      setKitFor(null);
    },
    download,
    forgetDownloaded: (): void => {
      setDownloaded(null);
    },
  };
}
