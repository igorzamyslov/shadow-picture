/**
 * Files into the work: a picture, a silhouette, a kit, an example. Each choice lands as one step of
 * the history, and one that cannot be read leaves the work alone and says why.
 */

import { useCallback, useRef, useState } from 'react';
import { fileFromDataUrl, readPictureFile } from '../io/imageLoader';
import { plainWords } from '../io/plainError';
import { type Example, outlineImage } from './examples';
import { type HistoryState } from './history';
import { type Picture, examplePicture, makePicture } from './picture';
import { type StoredPicture, readProjectFile } from './project';
import { type Design, OWN_SILHOUETTE, type Printer, designOf, printerOf } from './settings';
import { type FileKind } from './useFilePickers';
import { preloadViewer } from './viewerChunk';
import { type Work } from './work';

/** What a file that could not be read is said to be, and what a person may do about it. */
const UNREADABLE = "That picture couldn't be read. Try another file, or save it as a PNG first.";
const UNREADABLE_KIT =
  "Something in that kit couldn't be read. Try the zip you first downloaded, not a changed copy.";

async function readPicture(file: File): Promise<Picture> {
  return makePicture(file.name || 'Pasted picture', await readPictureFile(file));
}

/** A picture out of a kit, by the same way in as a file, so that it gives the same pixels. */
async function storedPicture({ name, source, look }: StoredPicture): Promise<Picture> {
  return makePicture(name, await readPictureFile(fileFromDataUrl(source, name)), look);
}

/** A place for the lamp was found or chosen in the picture before: the next has its own best one. */
const anyLampPlace = (design: Design): Design =>
  design.autoLamp ? design : { ...design, autoLamp: true };

/** The same for another silhouette. How large it may be is said of the space for it, and stays. */
const anyPlaceInSilhouette = (design: Design): Design =>
  design.autoSilhouetteLamp ? design : { ...design, autoSilhouetteLamp: true };

export interface KitOrigin {
  readonly printer: Printer;
  /** See `OpenedProject.older`. */
  readonly older: boolean;
  readonly with: Picture;
}

export interface PictureFiles {
  /** Files that could not be read. Each stands until another is chosen, or the person goes on without. */
  readonly fileErrors: Partial<Record<FileKind, string>>;
  readonly setFileError: (kind: FileKind, text: string | null) => void;
  /** The printer the open kit was made for, and the picture it came with. */
  readonly kitPrinter: KitOrigin | null;
  readonly loadPicture: (file: File) => void;
  readonly loadSilhouette: (file: File) => void;
  readonly removeSilhouette: () => void;
  readonly loadExample: (example: Example) => void;
  readonly openKit: (file: File) => void;
  /** What is still being read will not land. */
  readonly forget: () => void;
}

/** `onNewPicture` must keep its identity: the page's own listeners hang on what is made with it. */
export function usePictureFiles(
  change: HistoryState<Work>['change'],
  onNewPicture: () => void,
): PictureFiles {
  const [fileErrors, setFileErrors] = useState<Partial<Record<FileKind, string>>>({});
  const [kitPrinter, setKitPrinter] = useState<KitOrigin | null>(null);
  /**
   * Reading a file takes as long as the file is big, so a small one dropped second can be ready
   * first. Each choice takes a number, and only the newest may land.
   */
  const pictureChoice = useRef(0);
  const silhouetteChoice = useRef(0);

  const setFileError = useCallback((kind: FileKind, text: string | null): void => {
    setFileErrors(({ [kind]: _was, ...rest }) =>
      text === null ? rest : { ...rest, [kind]: text },
    );
  }, []);

  const loadPicture = useCallback(
    (file: File): void => {
      const choice = ++pictureChoice.current;
      setFileError('picture', null);
      setFileError('kit', null);
      preloadViewer();
      readPicture(file).then(
        (p) => {
          if (choice !== pictureChoice.current) return;
          change((w) => ({ ...w, picture: p, design: anyLampPlace(w.design) }));
          onNewPicture();
        },
        (e: unknown) => {
          const text = plainWords(e, UNREADABLE);
          if (choice === pictureChoice.current) setFileError('picture', text);
        },
      );
    },
    [change, onNewPicture, setFileError],
  );

  const loadSilhouette = (file: File): void => {
    const choice = ++silhouetteChoice.current;
    setFileError('silhouette', null);
    readPicture(file).then(
      (p) => {
        if (choice === silhouetteChoice.current)
          change((w) => ({
            ...w,
            silhouette: p,
            design: anyPlaceInSilhouette(w.design),
          }));
      },
      (e: unknown) => {
        const text = plainWords(e, UNREADABLE);
        if (choice === silhouetteChoice.current) setFileError('silhouette', text);
      },
    );
  };

  const removeSilhouette = (): void => {
    silhouetteChoice.current++;
    setFileError('silhouette', null);
    change((w) =>
      w.silhouette ? { ...w, silhouette: null, design: { ...w.design, ...OWN_SILHOUETTE } } : w,
    );
  };

  const loadExample = ({ picture, silhouette }: Example): void => {
    pictureChoice.current++;
    silhouetteChoice.current++;
    preloadViewer();
    setFileErrors({});
    onNewPicture();
    const opened = {
      picture: examplePicture(picture.name, outlineImage(picture.outline)),
      silhouette:
        silhouette === undefined
          ? null
          : examplePicture(silhouette.name, outlineImage(silhouette.outline)),
    };
    change((w) => ({ ...opened, design: { ...anyLampPlace(w.design), ...OWN_SILHOUETTE } }));
  };

  /**
   * A kit replaces the pictures and the design together, as one step that Undo takes back. Not the
   * printer: it may have been made for somebody else's. A note offers that one.
   */
  const openKit = useCallback(
    (file: File): void => {
      const choice = ++pictureChoice.current;
      silhouetteChoice.current++;
      setFileErrors({});
      preloadViewer();
      const open = async (): Promise<{
        readonly work: Work;
        readonly madeFor: Printer;
        readonly older: boolean;
      }> => {
        const kit = await readProjectFile(file);
        const [main, other] = await Promise.all([
          storedPicture(kit.picture),
          kit.silhouette ? storedPicture(kit.silhouette) : null,
        ]);
        return {
          work: { picture: main, silhouette: other, design: designOf(kit.settings) },
          madeFor: printerOf(kit.settings),
          older: kit.older,
        };
      };
      open().then(
        (opened) => {
          if (choice !== pictureChoice.current) return;
          change(() => opened.work);
          const { picture: main } = opened.work;
          setKitPrinter(main && { printer: opened.madeFor, older: opened.older, with: main });
          onNewPicture();
        },
        (e: unknown) => {
          const text = plainWords(e, UNREADABLE_KIT);
          if (choice === pictureChoice.current) setFileError('kit', text);
        },
      );
    },
    [change, onNewPicture, setFileError],
  );

  const forget = useCallback((): void => {
    pictureChoice.current++;
    silhouetteChoice.current++;
    setFileErrors({});
  }, []);

  return {
    fileErrors,
    setFileError,
    kitPrinter,
    loadPicture,
    loadSilhouette,
    removeSilhouette,
    loadExample,
    openKit,
    forget,
  };
}
