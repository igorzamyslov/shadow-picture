/** What is being made, and whose result a result is. */

import { type SolveOptions } from '../core/solve';
import { loadSettings } from './persist';
import { type Picture } from './picture';
import { type Design, designOf } from './settings';

/** What is being made: everything Undo takes back and opening a kit replaces. Not the printer. */
export interface Work {
  readonly picture: Picture | null;
  readonly silhouette: Picture | null;
  readonly design: Design;
}

/** The pictures each request was made from, so a result can say whose it is. */
export const INPUTS_OF = new WeakMap<SolveOptions, Pick<Work, 'picture' | 'silhouette'>>();

/** The same picture the same way round; only how much of it counts as dark may differ. */
export const samePicture = (a: Picture | null, b: Picture | null): boolean =>
  a?.tone === b?.tone && a?.look.invert === b?.look.invert;

export const firstWork = (): Work => ({
  picture: null,
  silhouette: null,
  design: designOf(loadSettings()),
});
