/** What the app says about the printed ways to place the blocks: the Download dialog's rows and notice. */

import { type KitSummary, type NoPlacing } from '../export/index';
import { count } from './words';

/** What the kit has for it; nothing for the paper template, which has its own row. */
export function placingRows({ placing }: Pick<KitSummary, 'placing'>): [string, string][] {
  const { way, sections } = placing;
  if (way === 'base')
    return [
      [
        'Base',
        sections === 1
          ? 'In one, with the blocks on it'
          : `${count(sections, 'section')}, with the blocks on them`,
      ],
    ];
  if (way === 'stencil')
    return [['Stencils', `${String(sections)}, to set the blocks with (counted in the plates)`]];
  return [];
}

export const noPlacingTitle = (asked: 'base' | 'stencil'): string =>
  asked === 'base'
    ? 'No base this time: you place the blocks by paper.'
    : 'No stencils this time: you place the blocks by paper.';

export function noPlacingText(no: NoPlacing): string {
  switch (no.why) {
    case 'block-too-big':
      return `Block ${String(no.block)} fills the bed, with no room for what holds it. More blocks, or a bed of ${String(no.bedMm)} mm, would do it.`;
    case 'too-many-sections':
      return `It would take ${String(no.sections)} on this printer. Past ${String(no.most)}, small errors add up from one to the next. A smaller picture or a bigger bed would do it.`;
    case 'gap-too-narrow':
      return `Some blocks are only ${no.gapMm.toFixed(1)} mm apart, and a stencil needs ${no.leastMm.toFixed(1)} mm between them. Choose a wider gap, or the base.`;
  }
}
