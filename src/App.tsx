/**
 * Wiring: picture → board-sized mask → worker solve → 3D view and readout.
 *
 * The board takes its aspect from the picture. Masks are built on the main
 * thread at the solver's own pitch so the worker does no resampling of its
 * own, and solves are debounced so a burst of edits costs one solve.
 *
 * Layout is the insert generator's workspace: a header with the one Download,
 * the rail (the picture and the few controls; a sheet on a phone) and the
 * stage (status, the 3D or the flat view, notes). A first visit, with no
 * picture yet, shows its own stage. The pictures and the settings are one
 * value with one history, so Undo covers all of them alike.
 */

import { type JSX, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { type Vec2 } from './core/types';
import { Controls } from './ui/Controls';
import { EmptyState } from './ui/EmptyState';
import { PRINTER_FIELD_IDS, thresholdId } from './ui/fieldRules';
import { FlatLegend, FlatView } from './ui/FlatView';
import { Header } from './ui/Header';
import { useHistory } from './ui/history';
import { hasNativeUndo, historyKeyOf } from './ui/historyKeys';
import { KitDialog } from './ui/KitDialog';
import { Button } from './ui/kit/Button';
import { Notice, type NoticeChoice } from './ui/kit/Notice';
import { Sheet } from './ui/kit/Sheet';
import { focusStatus } from './ui/kit/statusFocus';
import { type StatusTone } from './ui/kit/StatusHeading';
import { lampOf } from './ui/lampRules';
import { pageNotes } from './ui/pageNotes';
import { loadSettings, saveSettings } from './ui/persist';
import { type Look, prepare, speckled, turned } from './ui/prepare';
import { Readout } from './ui/Readout';
import { type NoteAction } from './ui/reasonNotes';
import {
  DEFAULT_PRINTER,
  DEFAULT_SETTINGS,
  type Design,
  type Printer,
  type Settings,
  changeSettings,
  designOf,
  madeOn,
  printerOf,
  resetKeys,
  usableBed,
} from './ui/settings';
import { type OutlineChip, Stage, type StageView, ViewControls } from './ui/Stage';
import { StageNotes } from './ui/StageNotes';
import { type FailureFix, bigPrint, failureWords, printRows, summarise } from './ui/summary';
import { useTheme } from './ui/theme';
import { useLate, useSeconds } from './ui/timing';
import { useFileDrop } from './ui/useFileDrop';
import { type FileKind, useFilePickers } from './ui/useFilePickers';
import { useKitBuild } from './ui/useKitBuild';
import { PHONE_QUERY, useMediaQuery } from './ui/useMediaQuery';
import { usePictureFiles } from './ui/usePictureFiles';
import { useSolveInputs } from './ui/useSolveInputs';
import { useSolver } from './ui/useSolver';
import { Viewer3D } from './ui/viewerChunk';
import { ViewerBoundary } from './ui/ViewerBoundary';
import { INPUTS_OF, type Work, firstWork, samePicture } from './ui/work';

/**
 * A solve for the same picture shorter than this changes nothing on screen but the result: no
 * "working" flash. A new picture says it is being worked on at once: the old heading would be wrong.
 */
const QUIET_SOLVE_MS = 700;

/** Note buttons that take the person somewhere: the note stays, and the focus is theirs. */
const LEADING: ReadonlySet<NoteAction['kind']> = new Set([
  'show-printer',
  'show-threshold',
  'choose-picture',
]);

const FILE_KINDS: readonly FileKind[] = ['picture', 'silhouette', 'kit'];

const BLANK_WORDS: Readonly<
  Record<'picture' | 'silhouette', { readonly title: string; readonly line: string }>
> = {
  picture: {
    title: 'This picture is one plain colour',
    line: 'There is no shape in it for a shadow to draw. Choose one with a dark shape on a light ground.',
  },
  silhouette: {
    title: 'This silhouette is one plain colour',
    line: 'There is no shape in it for the blocks to form. Choose another one, or go on without it.',
  },
};

/** A touch screen turns and zooms with fingers, not a wheel. */
function coarsePointer(): boolean {
  return globalThis.matchMedia('(pointer: coarse)').matches;
}

export function App(): JSX.Element {
  const history = useHistory(firstWork);
  const { change, undo, redo, canUndo, canRedo } = history;
  const work = history.present;
  const { picture, silhouette, design } = work;
  const [printer, setPrinter] = useState<Printer>(() => printerOf(loadSettings()));
  const settings = useMemo(() => madeOn(design, printer), [design, printer]);
  const [chosenView, setChosenView] = useState<StageView>('on');
  /** Why there is no 3D view, once that is known. */
  const [no3d, setNo3d] = useState<'webgl' | 'chunk' | null>(null);
  const [showTarget, setShowTarget] = useState(false);
  const [showSilhouette, setShowSilhouette] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  /** What "Reset all" left behind: while it stands, the reset can be undone in its place. */
  const [resetWork, setResetWork] = useState<Work | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [hiddenNotes, setHiddenNotes] = useState<ReadonlySet<string>>(new Set());
  const showAllNotes = useCallback((): void => {
    setHiddenNotes(new Set());
  }, []);
  const [resetCount, setResetCount] = useState(0);
  const theme = useTheme();
  const [coarse] = useState(coarsePointer);
  const phone = useMediaQuery(PHONE_QUERY);
  const stageRef = useRef<HTMLElement | null>(null);
  const solver = useSolver();
  const { request } = solver;
  const lastAssembly = solver.result?.assembly ?? null;
  const read = usePictureFiles(change, showAllNotes);
  const { fileErrors, setFileError, loadPicture, loadSilhouette, removeSilhouette } = read;
  const { loadExample, forget } = read;

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const { preparedPicture, pictureView, silhouetteView, scene, target, outlines, ...inputs } =
    useSolveInputs(work, settings, solver, { showTarget, showSilhouette });
  const { lampProblem, blank, options } = inputs;

  const patch = useCallback(
    (p: Partial<Design>, key?: string): void => {
      change((w) => {
        const was = madeOn(w.design, printer);
        // Switching to manual starts from where the solver last put the lamp.
        const lamp =
          p.autoLamp === false && was.autoLamp && lastAssembly
            ? {
                lampX: Math.round(lastAssembly.scene.lamp.x),
                lampY: Math.round(lastAssembly.scene.lamp.y),
              }
            : {};
        const next = changeSettings(was, { ...p, ...lamp });
        const same = (Object.keys(next) as (keyof Settings)[]).every((k) => next[k] === was[k]);
        return same ? w : { ...w, design: designOf(next) };
      }, key);
    },
    [change, lastAssembly, printer],
  );
  /** A field's own change: nudging one slider or number is one step back, not twenty. */
  const patchField = useCallback(
    (p: Partial<Design>): void => {
      const numbers = Object.values(p).every((v) => typeof v === 'number');
      patch(p, numbers ? Object.keys(p).join() : undefined);
    },
    [patch],
  );

  const placeLamp = useCallback(
    (p: Vec2): void => {
      patch({ lampX: Math.round(p.x), lampY: Math.round(p.y) });
    },
    [patch],
  );

  const files = useFilePickers((kind, file) => {
    if (kind === 'picture') loadPicture(file);
    else if (kind === 'silhouette') loadSilhouette(file);
    else read.openKit(file);
  });

  const stepBack = useCallback(
    (step: () => void): void => {
      // A file still being read must not land on top of what was gone back to.
      forget();
      step();
    },
    [forget],
  );

  // One listener for the whole page. A text field keeps its own undo, and behind an open dialog
  // nothing changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const key = historyKeyOf(e);
      if (key === null || e.defaultPrevented || hasNativeUndo(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (key === 'undo' ? canUndo : canRedo) stepBack(key === 'undo' ? undo : redo);
    };
    document.addEventListener('keydown', onKey);
    return (): void => {
      document.removeEventListener('keydown', onKey);
    };
  }, [undo, redo, canUndo, canRedo, stepBack]);

  // A new error is over the view: the stage goes back to where it can be seen.
  useEffect(() => {
    if (Object.keys(fileErrors).length > 0) stageRef.current?.scrollTo({ top: 0 });
  }, [fileErrors]);

  // The first picture replaces the whole stage, and the button that chose it: the keyboard moves
  // to the heading that says what is happening. Redo in the header stays put and keeps it.
  const hasPicture = picture !== null;
  useEffect(() => {
    if (hasPicture && !document.activeElement?.closest('.hd-history')) focusStatus();
  }, [hasPicture]);

  const dragging = useFileDrop(read);

  // Export only what the user is looking at *and* asked for: the result of the
  // current inputs (same request object), with nothing newer in flight and no
  // failure since. Anything else would ship a stale kit.
  const current =
    solver.result?.options === options && !solver.busy && solver.failure === null
      ? solver.result.assembly
      : null;
  const kit = useKitBuild(current, work, settings);

  const shownOptions = solver.result?.options;
  const elapsedMs = solver.result?.elapsedMs ?? null;
  const shownInputs = shownOptions ? INPUTS_OF.get(shownOptions) : undefined;
  /** The shown result's plates and pages. */
  const shownKit = kit.counted?.for === lastAssembly ? kit.counted.kit : null;
  const shownPicture = shownInputs?.picture ?? null;
  const specks = useMemo(
    () =>
      shownPicture !== null &&
      speckled(prepare(shownPicture.tone, shownPicture.auto, shownPicture.look).mask),
    [shownPicture],
  );
  const summaryInputs = useMemo(
    () => ({
      elapsedMs,
      autoLamp: shownOptions?.autoLamp ?? true,
      ownThreshold: (shownInputs?.picture?.look.threshold ?? 'auto') !== 'auto',
      pieces: shownOptions?.pieces ?? DEFAULT_SETTINGS.pieces,
      clusterPosition: shownOptions?.clusterPosition ?? DEFAULT_SETTINGS.clusterPosition,
      speckled: specks,
      plates: shownKit?.plates ?? null,
      limit: shownOptions?.maxPieceMm,
    }),
    [elapsedMs, shownOptions, shownInputs, specks, shownKit],
  );
  const summary = useMemo(
    () => (lastAssembly ? summarise(lastAssembly, summaryInputs) : null),
    [lastAssembly, summaryInputs],
  );

  // A failure is this request's or nothing: while a new one waits, the old one is history.
  const failure =
    solver.failure?.options === options && !solver.busy
      ? failureWords(solver.failure.code, {
          hasSilhouette: silhouette !== null,
          ownThreshold: picture !== null && picture.look.threshold !== 'auto',
        })
      : null;

  const downloadBlocked = ((): string | undefined => {
    if (!picture) return 'Choose a picture first.';
    if (blank) return `The ${blank} is one plain colour, so there is no shape to make.`;
    if (lampProblem) return 'The lamp needs a change first.';
    if (failure) return "The blocks couldn't be worked out.";
    if (!current) return 'Wait until the blocks are worked out.';
    if (current.pieces.length === 0) return 'There are no blocks to print.';
    if (current === lastAssembly && summary?.blocked !== undefined) return summary.blocked;
    return undefined;
  })();

  // --- the status heading --------------------------------------------------
  const pending = options !== null && failure === null && (solver.busy || shownOptions !== options);
  const slow = useLate(pending, QUIET_SOLVE_MS);
  const seconds = useSeconds(pending);
  // The shown result is for another picture or silhouette: its heading would be about the old one.
  const otherPicture = !samePicture(shownInputs?.picture ?? null, picture);
  const otherInputs = otherPicture || !samePicture(shownInputs?.silhouette ?? null, silhouette);
  const newPicture = pending && otherInputs;
  // A silhouette that failed leaves the blocks of the picture in view; another picture's go.
  const shown = (failure || blank) && otherPicture ? null : solver.result;

  // The person has looked at how the picture is read: the app's guess no longer needs saying.
  const lookAt = (
    which: 'picture' | 'silhouette',
    next: (look: Look) => Look,
    key?: string,
  ): void => {
    change((w) => {
      const was = w[which];
      return was ? { ...w, [which]: { ...was, look: next(was.look), guessedInvert: false } } : w;
    }, key);
  };
  /** Nudging what counts as dark is one step back; a tick of a box is a step of its own. */
  const setLook = (which: 'picture' | 'silhouette', look: Look): void => {
    const was = work[which]?.look.threshold;
    const nudged = typeof look.threshold === 'number' && look.threshold !== was;
    lookAt(which, () => look, nudged ? `${which}-threshold` : undefined);
  };
  const invert = (which: 'picture' | 'silhouette', to: boolean): void => {
    lookAt(which, (look) => turned(look, to));
  };

  const autoThreshold = (): void => {
    lookAt('picture', (look) => ({ ...look, threshold: 'auto' }));
  };
  const shuffle = (): void => {
    patch({ seed: settings.seed + 1 });
  };

  const fixes: Record<FailureFix, NoticeChoice> = {
    retry: {
      label: 'Retry',
      onClick: (): void => {
        if (options) request(options);
      },
    },
    'invert-picture': {
      label: 'Invert the picture',
      onClick: (): void => {
        invert('picture', !picture?.look.invert);
      },
    },
    'invert-silhouette': {
      label: 'Invert the silhouette',
      onClick: (): void => {
        invert('silhouette', !silhouette?.look.invert);
      },
    },
    'remove-silhouette': { label: 'Remove the silhouette', onClick: removeSilhouette },
    'auto-threshold': { label: 'Choose what is dark for me', onClick: autoThreshold },
    'default-lamp': {
      label: 'Use the usual lamp',
      onClick: (): void => {
        patch(lampOf(DEFAULT_SETTINGS));
      },
    },
    'default-cluster': {
      label: 'Use the usual size',
      onClick: (): void => {
        patch({ clusterPosition: DEFAULT_SETTINGS.clusterPosition });
      },
    },
    'default-printer': {
      label: 'Use the usual printer size',
      onClick: (): void => {
        setPrinter({ ...DEFAULT_PRINTER, paper: printer.paper });
      },
    },
  };

  let tone: StatusTone;
  let title: string;
  let line: string | undefined;
  /** Said before the line, in bold: what a large job takes. */
  let cost: string | undefined;
  /** What the heading asks for, beside it. */
  let choices: readonly NoticeChoice[] = [];
  if (blank) {
    tone = 'error';
    ({ title, line } = BLANK_WORDS[blank]);
    choices = [
      {
        label: `Choose another ${blank}`,
        leads: true,
        onClick: (): void => {
          files.choose(blank);
        },
      },
      ...(blank === 'silhouette' ? [fixes['remove-silhouette']] : []),
    ];
  } else if (lampProblem) {
    tone = 'warn';
    title = 'The lamp needs a change first';
    line = lampProblem.text;
    choices = [
      {
        label: lampProblem.fix.label,
        onClick: (): void => {
          patch(lampProblem.fix.patch);
        },
      },
    ];
  } else if (failure) {
    tone = 'error';
    title = failure.title;
    line = failure.line;
    choices = failure.fixes.map((f) => fixes[f]);
  } else if (!summary || newPicture || (slow && pending)) {
    tone = 'info';
    title = summary && !newPicture ? 'Updating the blocks…' : 'Working out the blocks…';
    line =
      summary && !newPicture
        ? 'The view shows the last result until the new one is ready.'
        : `It takes a few seconds${seconds > 0 ? ` · ${String(seconds)} s` : ''}`;
  } else {
    tone = summary.tone;
    title = summary.title;
    ({ line, cost } = summary);
  }

  const shownDownload = kit.downloaded?.for === current ? kit.downloaded : null;

  const announce = ((): string => {
    if (tone === 'info' || tone === 'error') return '';
    if (lampProblem) return `${title}. ${lampProblem.text}`;
    return shownDownload !== null ? `${title}. Kit downloaded.` : title;
  })();

  const runNote = (action: NoteAction): void => {
    switch (action.kind) {
      case 'settings':
        patch(action.patch);
        break;
      case 'shuffle':
        shuffle();
        break;
      case 'auto-threshold':
        autoThreshold();
        break;
      case 'remove-silhouette':
        removeSilhouette();
        break;
      case 'show-printer':
        // On screen first, so that there is a field to go to.
        flushSync(() => {
          setSheetOpen(true);
          setMoreOpen(true);
        });
        document.getElementById(PRINTER_FIELD_IDS[action.field])?.focus();
        break;
      case 'show-threshold':
        flushSync(() => {
          setSheetOpen(true);
        });
        document.getElementById(thresholdId('picture'))?.focus();
        break;
      case 'choose-picture':
        files.choose('picture');
        break;
    }
  };
  const noteChoice = (action: NoteAction): NoticeChoice => ({
    label: action.label,
    leads: LEADING.has(action.kind),
    onClick: (): void => {
      runNote(action);
    },
  });

  const hideNote = (key: string) => (): void => {
    setHiddenNotes((was) => new Set([...was, key]));
  };
  /** Every note that holds; the ones hidden are left out where they are drawn. */
  const allNotes = pageNotes(
    {
      downloadedFile: shownDownload?.file ?? null,
      kitPrinter: read.kitPrinter,
      printer,
      picture,
      preparedPicture,
      blank: blank !== null,
      no3d,
      summary: blank || failure || lampProblem || newPicture ? null : summary,
      settings,
      heightMatters: picture !== null && !blank && !lampProblem,
      reasons: lastAssembly?.reasons ?? [],
    },
    {
      hide: hideNote,
      choice: noteChoice,
      forgetDownloaded: kit.forgetDownloaded,
      usePrinter: setPrinter,
      keepAsGiven: (): void => {
        invert('picture', false);
      },
      followSize: (): void => {
        patch({ autoHeight: true });
      },
    },
  );
  const notes = allNotes.filter((n) => !hiddenNotes.has(n.key));
  const silhouetteChip: OutlineChip[] =
    silhouette !== null
      ? [
          {
            label: 'Silhouette outline',
            pressed: showSilhouette,
            swatch: '--outline-silhouette',
            onToggle: (): void => {
              setShowSilhouette(!showSilhouette);
            },
          },
        ]
      : [];

  const view: StageView = no3d === null ? chosenView : 'flat';
  const flat = view === 'flat';
  const placeWords = settings.autoLamp
    ? ''
    : `${coarse ? 'Tap' : 'Click'} the picture to place the lamp. `;

  // Where the next step is, whatever the rail is scrolled to: an error in it can be far off screen.
  const banner = FILE_KINDS.map((kind) => {
    const text = fileErrors[kind];
    if (text === undefined) return null;
    const goOn = (): void => {
      setFileError(kind, null);
      focusStatus();
    };
    const chooseAnother = {
      label: kind === 'kit' ? 'Open another kit' : `Choose another ${kind}`,
      onClick: (): void => {
        files.choose(kind);
      },
    };
    return (
      <Notice
        key={kind}
        tone="error"
        title={`The ${kind} couldn't be opened.`}
        choices={[
          chooseAnother,
          {
            label: kind === 'silhouette' && !silhouette ? 'Go on without one' : 'Keep what is here',
            onClick: goOn,
          },
        ]}
      >
        {text}
      </Notice>
    );
  });

  const stage = picture ? (
    <Stage
      tone={tone}
      title={title}
      line={
        cost === undefined ? (
          line
        ) : (
          <>
            <strong className="k-status__cost">{cost}</strong> {line}
          </>
        )
      }
      announce={announce}
      alert={tone === 'error' ? `${title}. ${line}` : ''}
      action={choices.map((c) => (
        <Button
          key={c.label}
          variant="secondary"
          icon={c.label === fixes.retry.label ? 'refresh' : undefined}
          onClick={(): void => {
            c.onClick();
            if (c.leads) return;
            // The button goes with the problem: the heading says what came of it.
            focusStatus();
          }}
        >
          {c.label}
        </Button>
      ))}
      view={view}
      onView={setChosenView}
      no3d={no3d === null ? undefined : 'The 3D view is not available here.'}
      banner={banner}
      notes={
        <StageNotes
          notes={notes}
          hidden={allNotes.length - notes.length}
          onShowHidden={showAllNotes}
        />
      }
      viewer={
        <>
          {no3d === null && (
            // Kept while the flat view is shown, so that coming back is instant and as it was left.
            <div className="viewer-hold" data-hidden={flat ? 'true' : undefined}>
              <ViewerBoundary
                onFail={(): void => {
                  setNo3d('chunk');
                }}
              >
                <Suspense fallback={<div className="viewer" />}>
                  <Viewer3D
                    scene={scene}
                    assembly={shown?.assembly ?? null}
                    litBoard={shown?.litBoard ?? null}
                    lampOn={chosenView !== 'off'}
                    outlines={outlines}
                    onBoardClick={settings.autoLamp ? null : placeLamp}
                    scheme={theme.scheme}
                    resetCount={resetCount}
                    onFail={(): void => {
                      setNo3d('webgl');
                    }}
                  />
                </Suspense>
              </ViewerBoundary>
            </div>
          )}
          {flat && (
            <FlatView
              scene={scene}
              assembly={shown?.assembly ?? null}
              picture={shown?.options.target ?? target}
              onBoardClick={settings.autoLamp ? null : placeLamp}
            />
          )}
        </>
      }
      pill={(!lastAssembly || newPicture) && pending ? 'Working out the blocks…' : null}
      caption={
        placeWords +
        (flat
          ? "The shadow straight on, with the picture's outline."
          : coarse
            ? 'Drag sideways to turn, pinch to zoom.'
            : 'Drag to turn, scroll to zoom.')
      }
      controls={
        flat ? (
          <FlatLegend />
        ) : (
          <ViewControls
            outlines={[
              {
                label: 'Picture outline',
                pressed: showTarget,
                swatch: '--outline-picture',
                onToggle: (): void => {
                  setShowTarget(!showTarget);
                },
              },
              ...silhouetteChip,
            ]}
            onResetView={(): void => {
              setResetCount(resetCount + 1);
            }}
          />
        )
      }
    />
  ) : (
    <EmptyState
      onChoose={(): void => {
        files.choose('picture');
      }}
      onExample={loadExample}
      onKit={(): void => {
        files.choose('kit');
      }}
      error={fileErrors.picture ?? fileErrors.kit ?? null}
    />
  );

  const controls = (
    <Controls
      settings={settings}
      scene={scene}
      onChange={patchField}
      onPrinter={(p): void => {
        setPrinter({ ...printer, ...p });
      }}
      picture={pictureView}
      silhouette={silhouetteView}
      onPicture={loadPicture}
      onSilhouette={loadSilhouette}
      onClearSilhouette={removeSilhouette}
      onPictureReject={(text): void => {
        setFileError('picture', text);
      }}
      onSilhouetteReject={(text): void => {
        setFileError('silhouette', text);
      }}
      onExample={loadExample}
      onChoose={files.choose}
      onShuffle={shuffle}
      onLookPicture={(look): void => {
        setLook('picture', look);
      }}
      onLookSilhouette={(look): void => {
        setLook('silhouette', look);
      }}
      onInvertPicture={(to): void => {
        invert('picture', to);
      }}
      onInvertSilhouette={(to): void => {
        invert('silhouette', to);
      }}
      phone={phone}
      theme={theme.choice}
      onTheme={theme.setChoice}
      onReset={(): void => {
        const reset = { ...work, design: designOf(resetKeys(settings)) };
        change(() => reset);
        setResetWork(reset);
      }}
      onGauge={(): void => {
        void kit.downloadGauge();
      }}
      gaugeSaving={kit.gaugeSaving}
      gaugeError={kit.gaugeError}
      moreOpen={moreOpen}
      onMoreOpen={setMoreOpen}
      justReset={resetWork === work}
      onUndoReset={undo}
      details={
        summary && shown ? (
          <Readout
            summary={summary}
            print={shownKit ? printRows(shownKit) : []}
            stale={pending || failure !== null || lampProblem !== undefined}
          />
        ) : null
      }
    />
  );

  return (
    <div className="ws" data-sheet={phone && picture ? 'true' : undefined}>
      <div className="ws-header">
        <Header
          pictureName={picture?.name ?? null}
          downloadBlocked={downloadBlocked}
          showDownload={picture !== null}
          downloading={kit.saving}
          onDownload={kit.openDownload}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={(): void => {
            stepBack(undo);
          }}
          onRedo={(): void => {
            stepBack(redo);
          }}
        />
      </div>
      <div className="ws-body">
        {!(phone && picture) && (
          <aside className="ws-rail" aria-label="Picture and settings">
            {controls}
          </aside>
        )}
        <main ref={stageRef} className="ws-stage">
          {stage}
        </main>
        {phone && picture && (
          <Sheet
            label="Picture and settings"
            title="Picture, size and blocks"
            open={sheetOpen}
            onOpen={(open): void => {
              setSheetOpen(open);
              // The view is what the sliders are moved for: not scrolled away under the sheet.
              if (open) stageRef.current?.scrollTo({ top: 0 });
            }}
          >
            {controls}
          </Sheet>
        )}
      </div>
      {kit.kitFor !== null && kit.kitFor === current && (
        <KitDialog
          summary={kit.kitSummary}
          big={
            kit.kitSummary &&
            bigPrint(
              kit.kitFor,
              kit.kitSummary.plates,
              usableBed(settings),
              kit.kitSummary.filamentGrams,
            )
          }
          onSmaller={(fix): void => {
            kit.closeDownload();
            runNote(fix);
            focusStatus();
          }}
          saving={kit.saving}
          error={kit.downloadError}
          onDownload={(): void => {
            // Without its summary the part that makes the kit never arrived: ask for it again.
            if (kit.kitSummary) void kit.download();
            else kit.openDownload();
          }}
          onClose={(): void => {
            kit.closeDownload();
          }}
        />
      )}
      {files.inputs}
      {dragging !== null && (
        <div className="dropzone" aria-hidden="true">
          <span className="k-pill">
            {dragging === 'kit' ? 'Drop to open the kit' : `Drop to use it as the ${dragging}`}
          </span>
        </div>
      )}
    </div>
  );
}
