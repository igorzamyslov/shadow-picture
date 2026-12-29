/**
 * A kit's `project.json`: the pictures as they were given, how each is read, and the settings with
 * its cut, so that opening it gives the same kit again. `version` goes up when a file of the
 * new kind would be misread by an app that knows only the old one.
 */

import { type KitProject } from '../export/index';
import { PlainError } from '../io/plainError';
import { fromBefore, readSettings } from './persist';
import { THRESHOLD } from './fieldRules';
import { type Picture } from './picture';
import { type Look } from './prepare';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { isZip, readZipEntry } from './unzip';

export const PROJECT_FILE = 'project.json';
export const PROJECT_APP = 'shadow-picture';
export const PROJECT_VERSION = 2;
/** What an app that knows only version 1 opens rightly: it knows no size or lamp's place for a silhouette. */
const PLAIN_VERSION = 1;

interface PictureEntry extends Look {
  readonly name: string;
}

export interface ProjectFile extends KitProject {
  readonly app: typeof PROJECT_APP;
  readonly version: number;
  readonly settings: Settings;
  /** How each picture is read. */
  readonly looks: { readonly target: PictureEntry; readonly silhouette?: PictureEntry };
}

/** One picture out of a project file, still to be decoded. */
export interface StoredPicture {
  readonly name: string;
  /** A data URL. */
  readonly source: string;
  readonly look: Look;
}

export interface OpenedProject {
  /** With the printer the kit was made for. */
  readonly settings: Settings;
  readonly picture: StoredPicture;
  readonly silhouette: StoredPicture | null;
  /** Made when the app asked for more: its blocks are not worked out quite the same way now. */
  readonly older: boolean;
}

const NOT_A_KIT =
  "That file isn't a kit from this app. Open the zip you downloaded, or the project.json in it.";
const NO_PROJECT =
  'That zip has no project.json in it, so its picture and settings are not there to open.';
const DAMAGED = 'That kit is damaged and cannot be opened. Try the zip you first downloaded.';
const NEWER =
  'That kit was made by a newer version of this app. Reload this page to get it, then open the kit again.';

export function makeProject(
  settings: Settings,
  picture: Picture,
  silhouette: Picture | null,
): ProjectFile {
  const entry = ({ name, look }: Picture): PictureEntry => ({ name, ...look });
  return {
    app: PROJECT_APP,
    version:
      settings.silhouetteMaxMm === DEFAULT_SETTINGS.silhouetteMaxMm && settings.autoSilhouetteLamp
        ? PLAIN_VERSION
        : PROJECT_VERSION,
    settings,
    seed: settings.seed,
    pictures: {
      target: picture.source,
      ...(silhouette ? { silhouette: silhouette.source } : {}),
    },
    looks: {
      target: entry(picture),
      ...(silhouette ? { silhouette: entry(silhouette) } : {}),
    },
  };
}

type Json = Readonly<Record<string, unknown>>;
const objectOf = (v: unknown): Json | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : null;

/** Only a picture written into the file itself: never an address to fetch. */
const PICTURE_DATA = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,/;

function storedPicture(source: unknown, look: unknown): StoredPicture | null {
  if (typeof source !== 'string' || !PICTURE_DATA.test(source)) return null;
  const l = objectOf(look) ?? {};
  const { threshold, invert, keepMargins, name } = l;
  const ok =
    typeof threshold === 'number' &&
    Number.isInteger(threshold) &&
    threshold >= THRESHOLD.min &&
    threshold <= THRESHOLD.max;
  return {
    name: typeof name === 'string' && name.trim() !== '' ? name : 'Picture from a kit',
    source,
    look: {
      threshold: ok ? threshold : 'auto',
      invert: invert === true,
      keepMargins: keepMargins === true,
    },
  };
}

/** What a project file says. Throws a sentence for the person when it is not one. */
export function parseProject(text: string): OpenedProject {
  let file: Json | null;
  try {
    file = objectOf(JSON.parse(text));
  } catch {
    throw new PlainError(NOT_A_KIT);
  }
  if (file?.['app'] !== PROJECT_APP) throw new PlainError(NOT_A_KIT);
  const version = file['version'];
  if (typeof version !== 'number') throw new PlainError(NOT_A_KIT);
  if (version > PROJECT_VERSION) throw new PlainError(NEWER);
  const pictures = objectOf(file['pictures']);
  const looks = objectOf(file['looks']);
  const settings = objectOf(file['settings']);
  const picture = storedPicture(pictures?.['target'], looks?.['target']);
  if (!picture || !settings) throw new PlainError(DAMAGED);
  const other = pictures?.['silhouette'];
  const silhouette = other === undefined ? null : storedPicture(other, looks?.['silhouette']);
  if (other !== undefined && !silhouette) throw new PlainError(DAMAGED);
  return { settings: readSettings(settings), picture, silhouette, older: fromBefore(settings) };
}

/** Open a kit's zip, or the `project.json` out of one. */
export async function readProjectFile(file: Blob): Promise<OpenedProject> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isZip(bytes)) return parseProject(new TextDecoder().decode(bytes));
  let entry: Uint8Array | null;
  try {
    entry = await readZipEntry(
      bytes,
      // Not the shadow copies a Mac adds when it packs a folder.
      (path) => /(?:^|\/)project\.json$/.test(path) && !path.startsWith('__MACOSX/'),
    );
  } catch {
    throw new PlainError(DAMAGED);
  }
  if (!entry) throw new PlainError(NO_PROJECT);
  return parseProject(new TextDecoder().decode(entry));
}

/** By its name: a kit's zip, or the project.json in it. */
export const isKitFile = ({ name }: File): boolean => /\.(?:zip|json)$/i.test(name);

/** The kit in a drop, if there is one. */
export function kitFrom(transfer: DataTransfer | null): File | null {
  return Array.from(transfer?.files ?? []).find(isKitFile) ?? null;
}
