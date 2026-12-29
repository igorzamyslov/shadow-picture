/** The notes under the view: every one that holds, whether the person has hidden it or not. */

import { type SolveReason } from '../core/types';
import { smallSize } from '../io/imageLoader';
import { type NoticeChoice } from './kit/Notice';
import { type Picture } from './picture';
import { type Prepared } from './prepare';
import { type NoteAction } from './reasonNotes';
import { type Printer, type Settings, betterHeight, sameBed } from './settings';
import { type StageNote } from './StageNotes';
import { type Summary, noteKey } from './summary';
import { type KitOrigin } from './usePictureFiles';
import { lengthWords } from './words';

/** "220 × 220 × 250 mm". */
const bedWords = ({ bedWidthMm, bedDepthMm, bedHeightMm }: Printer): string =>
  `${String(bedWidthMm)} × ${String(bedDepthMm)} × ${String(bedHeightMm)} mm`;

export interface NoteFacts {
  /** The zip just saved, while the blocks in it are the ones shown. */
  readonly downloadedFile: string | null;
  readonly kitPrinter: KitOrigin | null;
  readonly printer: Printer;
  readonly picture: Picture | null;
  readonly preparedPicture: Prepared | null;
  readonly blank: boolean;
  /** Why there is no 3D view, once that is known. */
  readonly no3d: 'webgl' | 'chunk' | null;
  /** The result's own notes, when it is what the page is about. */
  readonly summary: Summary | null;
  readonly settings: Settings;
  /** There is something for the light to stand over, and nothing worse wrong with the lamp. */
  readonly heightMatters: boolean;
  readonly reasons: readonly SolveReason[];
}

export interface NoteActs {
  readonly hide: (key: string) => () => void;
  readonly choice: (action: NoteAction) => NoticeChoice;
  readonly forgetDownloaded: () => void;
  readonly usePrinter: (printer: Printer) => void;
  /** Not inverted after all. */
  readonly keepAsGiven: () => void;
  /** The light's height goes with the size again. */
  readonly followSize: () => void;
}

export function pageNotes(
  {
    downloadedFile,
    kitPrinter,
    printer,
    picture,
    preparedPicture,
    blank,
    no3d,
    summary,
    settings,
    heightMatters,
    reasons,
  }: NoteFacts,
  act: NoteActs,
): StageNote[] {
  const allNotes: StageNote[] = [];
  if (downloadedFile !== null) {
    allNotes.push({
      key: 'downloaded',
      tone: 'info',
      title: 'Kit downloaded.',
      text: `${downloadedFile} has the blocks to print, what puts them in their places, the lamp gauge and a guide. Start with guide.html.`,
      onHide: (): void => {
        act.forgetDownloaded();
      },
    });
  }
  if (
    kitPrinter !== null &&
    picture?.tone === kitPrinter.with.tone &&
    !sameBed(kitPrinter.printer, printer)
  ) {
    const key = `kit-printer ${bedWords(kitPrinter.printer)} ${bedWords(printer)}`;
    allNotes.push({
      key,
      tone: 'info',
      title: `This kit was made for a ${bedWords(kitPrinter.printer)} printer.`,
      text: `The blocks shown are for yours, ${bedWords(printer)}, so they may differ from the ones in the kit.`,
      choices: [
        {
          label: 'Use that printer',
          onClick: (): void => {
            act.usePrinter(kitPrinter.printer);
          },
        },
      ],
      onHide: act.hide(key),
    });
  }
  if (kitPrinter?.older === true && picture?.tone === kitPrinter.with.tone) {
    allNotes.push({
      key: 'older-kit',
      tone: 'info',
      title: 'This kit is from an older version of the app.',
      text: 'The blocks were worked out again, so they may differ from the ones in the kit. If you have begun to print it, go on with its own files. Otherwise download this one and use only that.',
      onHide: act.hide('older-kit'),
    });
  }
  if (picture?.guessedInvert) {
    allNotes.push({
      key: 'inverted',
      tone: 'info',
      title: 'Light on dark?',
      text: 'This picture looks like a light shape on a dark ground, so it was inverted.',
      choices: [
        {
          label: 'Keep it as it was',
          onClick: (): void => {
            act.keepAsGiven();
          },
        },
      ],
      onHide: act.hide('inverted'),
    });
  }
  // A shape cut out of a large page can itself be small.
  const smallShape = preparedPicture?.trimmed ? smallSize(preparedPicture.mask) : null;
  const small = picture?.small ?? smallShape;
  if (small && !blank) {
    allNotes.push({
      key: 'small',
      tone: 'info',
      title: 'This picture is very small.',
      text: `${picture?.small ? 'It' : 'Its shape'} is ${String(small.width)} × ${String(small.height)} pixels, so the shadow's outline has steps. A bigger copy of it gives a smoother one.`,
      onHide: act.hide('small'),
    });
  }
  if (no3d !== null) {
    allNotes.push({
      key: 'no-3d',
      tone: 'info',
      title: 'The shadow is shown flat.',
      text:
        no3d === 'webgl'
          ? 'This browser cannot draw the 3D view. Everything else works, the download too.'
          : 'The 3D view did not load. Everything else works. To try it again, reload the page; download the kit first, and you can open it afterwards.',
      onHide: act.hide('no-3d'),
    });
  }
  if (summary) {
    for (const n of summary.notes) {
      const key = noteKey(n);
      allNotes.push({
        key,
        tone: n.info ? 'info' : 'warn',
        title: n.title,
        text: n.text,
        choices: [n.action, n.other].filter((a) => a !== undefined).map(act.choice),
        onHide: act.hide(key),
      });
    }
  }
  // A height the person set is theirs, and a larger picture may have left it far behind. When the
  // result already says what the height does wrong, that note has the better advice.
  const better = betterHeight(settings);
  const heightKey = `height ${String(settings.boardLongMm)} ${String(settings.lampHeightMm)}`;
  const heightSaid = reasons.some(
    (r) => r.code === 'printer-too-low' || r.code === 'lamp-too-high' || r.code === 'lamp-too-low',
  );
  if (better !== null && heightMatters && !heightSaid) {
    const low = settings.lampHeightMm < better;
    allNotes.push({
      key: heightKey,
      tone: 'info',
      title: low ? 'Your light is low for this size.' : 'Your light is high for this size.',
      text: `It is ${lengthWords(settings.lampHeightMm)} from the surface; about ${lengthWords(better)} suits a picture of ${lengthWords(settings.boardLongMm)}.${
        low
          ? ' A low light needs more blocks, farther from the bulb.'
          : ' A high light needs taller blocks and more filament.'
      }`,
      choices: [
        {
          label: `Use ${lengthWords(better)}`,
          onClick: (): void => {
            act.followSize();
          },
        },
      ],
      onHide: act.hide(heightKey),
    });
  }
  return allNotes;
}
