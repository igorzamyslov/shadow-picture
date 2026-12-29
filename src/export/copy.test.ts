/**
 * The words in the kit: the rules of `src/ui/copy.test.ts` that apply to text
 * a builder reads, on the text the code really writes (guide and template), for a
 * clean kit and for one with every problem at once. `project.json` is for the app
 * and is not checked.
 */

import { describe, expect, it } from 'vitest';
import { buildKit } from './index';
import {
  enlarged,
  guideWords,
  headAssembly,
  heartHeadMosaic,
  troubledAssembly,
} from './testAssembly';

/** File names and drawing ids are not copy; what is left is what a person reads. */
function readable(name: string, content: string | ArrayBuffer): string {
  if (content instanceof ArrayBuffer) {
    const pdf = new TextDecoder('latin1').decode(content);
    return [...pdf.matchAll(/\(((?:\\.|[^()\\])*)\) (?:Tj|\/Producer)/g)]
      .map((m) => m[1])
      .join('\n');
  }
  const text = name.endsWith('.html')
    ? [
        ...[...content.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]),
        content.replace(/<style>[^]*?<\/style>/g, '').replace(/<[^>]*>/g, '\n'),
      ].join('\n')
    : content;
  return text.replace(/\b[\w-]+\.(?:stl|pdf|json|html)\b/g, '');
}

const FORBIDDEN: readonly RegExp[] = [
  /\b(?:tiles?|tiled|pieces?|chips?|bins?|offcuts?|shards?)\b/i,
  // "Part" is not a name for a block; the bulb does have a glowing part.
  /(?<!glowing )\bparts?\b/i,
  /≈/,
  /\b(?:Simple|Advanced)\b/i,
  /\b(?:solver|penumbra|emitter|infeasible|IoU|star-shaped|gnomon|footprint|mosaic|scatter|cluster)\b/i,
  /\brim\b|\bLz\b|\bp95\b/,
  /bulb'?s? filament/i,
  /\b(?:undefined|null|NaN|Infinity)\b/,
];

describe('the kit’s words', () => {
  // The words do not depend on how finely the blocks are cut.
  for (const [name, assembly, heightMm, holderDiameterMm, meshPitchMm = 4, placing = 'paper'] of [
    ['a scatter kit', headAssembly, 250, 30],
    ['a silhouette kit', heartHeadMosaic, 250, 30],
    ['a kit for a wide fitting', headAssembly, 250, 100],
    ['a kit in batches', () => enlarged(20), 250, 100, 40],
    ['a kit with a base', heartHeadMosaic, 250, 30, 4, 'base'],
    ['a kit with a base round a wide fitting', headAssembly, 250, 100, 4, 'base'],
    ['a kit with stencils', heartHeadMosaic, 250, 30, 4, 'stencil'],
    ['a kit with stencils round a wide fitting', headAssembly, 250, 100, 4, 'stencil'],
    ['a kit that is too big for a base', () => enlarged(20), 250, 30, 40, 'base'],
    // The bed is too low for any block, so that problem is in the text too.
    ['a kit with every problem', troubledAssembly, 5, 30],
  ] as const) {
    it(`${name} says "blocks" and uses none of the retired words`, () => {
      const project = { settings: {}, seed: 1, pictures: { target: 'data:,x' } };
      const files = buildKit(assembly(), {
        project,
        holderDiameterMm,
        placing,
        // Several sections, where there are any.
        bed: placing === 'paper' ? { heightMm } : { widthMm: 150, depthMm: 150, heightMm },
        meshPitchMm,
      });
      const found: string[] = [];
      let checked = 0;
      for (const f of files) {
        if (/\.(?:stl|json)$/.test(f.name)) continue;
        checked++;
        const text = readable(f.name, f.content);
        expect(text.length, f.name).toBeGreaterThan(20);
        for (const line of text.split('\n'))
          for (const rule of FORBIDDEN)
            if (rule.test(line)) found.push(`${f.name}: ${String(rule.exec(line)?.[0])}: ${line}`);
      }
      expect(checked).toBe(2);
      expect(found).toEqual([]);
      expect(guideWords(files)).toMatch(/\bblocks\b/);
    }, 60_000);
  }
});
