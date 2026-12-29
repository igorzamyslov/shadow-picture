/**
 * The words in the kit: the rules of `src/ui/copy.test.ts` that apply to text
 * a builder reads, on the text the code really writes (guide, template, plate
 * maps, table, PDF), for a clean kit and for one with every problem at once.
 * `assembly.json` and `project.json` are for programs and are not checked.
 */

import { describe, expect, it } from 'vitest';
import { buildKit } from './index';
import { enlarged, headAssembly, heartHeadMosaic, troubledAssembly } from './testAssembly';

/** File names and drawing ids are not copy; what is left is what a person reads. */
function readable(name: string, content: string | ArrayBuffer): string {
  if (content instanceof ArrayBuffer) {
    const pdf = new TextDecoder('latin1').decode(content);
    return [...pdf.matchAll(/\(((?:\\.|[^()\\])*)\) (?:Tj|\/Producer)/g)]
      .map((m) => m[1])
      .join('\n');
  }
  const text = /\.(?:html|svg)$/.test(name)
    ? [
        ...[...content.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]),
        content.replace(/<style>[^]*?<\/style>/g, '').replace(/<[^>]*>/g, '\n'),
      ].join('\n')
    : content;
  return text.replace(/\b[\w-]+\.(?:stl|svg|pdf|csv|json|html|md)\b/g, '');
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
  for (const [name, assembly, heightMm, mounting, meshPitchMm = 4, placing = 'paper'] of [
    ['a scatter kit', headAssembly, 250, 'board'],
    ['a silhouette kit', heartHeadMosaic, 250, 'board'],
    ['a kit for a wall or ceiling', headAssembly, 250, 'surface'],
    ['a kit in batches', () => enlarged(20), 250, 'surface', 40],
    ['a kit with a base', heartHeadMosaic, 250, 'board', 4, 'base'],
    ['a kit with a base for a wall', headAssembly, 250, 'surface', 4, 'base'],
    ['a kit with stencils', heartHeadMosaic, 250, 'board', 4, 'stencil'],
    ['a kit with stencils for a wall', headAssembly, 250, 'surface', 4, 'stencil'],
    ['a kit that is too big for a base', () => enlarged(20), 250, 'board', 40, 'base'],
    // The bed is too low for any block, so that problem is in the text too.
    ['a kit with every problem', troubledAssembly, 5, 'board'],
  ] as const) {
    it(`${name} says "blocks" and uses none of the retired words`, () => {
      const project = { settings: {}, seed: 1, pictures: { target: 'data:,x' } };
      const files = buildKit(assembly(), {
        project,
        mounting,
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
      expect(checked).toBeGreaterThanOrEqual(5);
      expect(found).toEqual([]);
      expect(readable('guide.md', files.find((f) => f.name === 'guide.md')?.content ?? '')).toMatch(
        /\bblocks\b/,
      );
    }, 60_000);
  }
});
