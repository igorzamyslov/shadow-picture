/**
 * The words a person reads, and the markup rules no feature test covers (the insert generator's
 * src/ui/copy.test.ts and src/rules.test.ts, for Shadow Picture). Every non-test `.ts` and `.tsx`
 * file of the UI (src/ui, src/io, src/App.tsx) is parsed with the TypeScript compiler, and only the
 * text that can reach a screen is checked: string literals, template text and JSX text. Comments,
 * identifiers and imports are never looked at.
 *
 * - RETIRED: words and characters the design does not use: no mode switch ("Simple", "Advanced"),
 *   no glossed estimate ("≈"), none of the solver's own vocabulary ("solver", "penumbra",
 *   "star-shaped", "emitter", "infeasible"), and "Filament" only for printing, never for the bulb.
 * - NOT_WORDS: one noun for what is printed, "blocks". Not "tiles", "pieces", "chips" or "bins",
 *   and not "B" for the silhouette.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');

/** The UI's source files, by path from src/. */
function uiFiles(): Map<string, string> {
  const out = new Map<string, string>();
  const add = (rel: string): void => {
    out.set(rel, readFileSync(join(SRC, rel), 'utf8'));
  };
  for (const dir of ['ui', 'io']) {
    for (const f of readdirSync(join(SRC, dir), { recursive: true, encoding: 'utf8' })) {
      if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith('.d.ts')) add(join(dir, f));
    }
  }
  add('App.tsx');
  return out;
}

const sources = uiFiles();

function parse(path: string, source: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/** Every piece of text in a file that can reach a screen, with its line. */
function texts(path: string, source: string): { text: string; line: number }[] {
  const file = parse(path, source);
  const out: { text: string; line: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
      out.push({ text: node.text, line: line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/** Keys, class lists, tokens and paths: one lowercase token, or only hyphenated/dotted ones. */
function isNotCopy(text: string): boolean {
  const t = text.trim();
  if (t === '') return true;
  if (/^[a-z][\w.:/#@$-]*$/.test(t)) return true;
  if (/^--[\w-]+$/.test(t)) return true;
  return t.split(/\s+/).every((tok) => /^[a-z][\w.:/#@$]*[-_.:\d][\w.:/#@$-]*$/.test(tok));
}

const RETIRED: readonly { readonly name: string; readonly test: (t: string) => boolean }[] = [
  { name: 'Simple', test: (t) => /\bSimple\b/.test(t) },
  { name: 'Advanced', test: (t) => /\bAdvanced\b/i.test(t) },
  { name: 'a mode switch', test: (t) => /\b(?:simple|advanced) mode\b/i.test(t) },
  { name: '≈ (estimates say "about")', test: (t) => t.includes('≈') },
  { name: 'the solver', test: (t) => /\bsolver\b/i.test(t) },
  { name: 'penumbra', test: (t) => /\bpenumbra/i.test(t) },
  { name: 'star-shaped', test: (t) => /star-shaped/i.test(t) },
  { name: 'emitter', test: (t) => /\bemitter/i.test(t) },
  { name: 'infeasible', test: (t) => /\binfeasible/i.test(t) },
  {
    name: 'filament for the bulb',
    test: (t) => /\bFilament (?:width|height)\b/i.test(t) || /bulb'?s? filament/i.test(t),
  },
];

const NOT_WORDS = /\b(?:tiles?|tiled|pieces?|chips?|bins?|offcuts?|B)\b/;

function notWordIn(text: string): string | null {
  return NOT_WORDS.exec(text)?.[0] ?? null;
}

describe('copy', () => {
  it('scans the UI’s strings', () => {
    expect(sources.size).toBeGreaterThan(15);
    const all = [...sources].flatMap(([p, s]) => texts(p, s));
    expect(all.length).toBeGreaterThan(200);
    expect(all.some((t) => t.text.includes('Shuffle the blocks'))).toBe(true);
    // Comments are not read.
    expect(
      texts('x.ts', "// Advanced mode ≈ 3 tiles\nconst a = 'Blocks';").map((t) => t.text),
    ).toEqual(['Blocks']);
    expect(notWordIn('54 tiles (shards)')).toBe('tiles');
    expect(notWordIn('B covered 76 %')).toBe('B');
    expect(notWordIn('Shuffle the blocks')).toBeNull();
    expect(isNotCopy('k-field__box field-box')).toBe(true);
    expect(isNotCopy('Use a bin')).toBe(false);
  });

  it('uses no retired words and one noun, "blocks", for what is printed', () => {
    const found: string[] = [];
    for (const [path, source] of sources) {
      for (const { text, line } of texts(path, source)) {
        if (isNotCopy(text)) continue;
        for (const word of RETIRED) {
          if (word.test(text))
            found.push(
              `${path}:${String(line)} ${word.name}: ${JSON.stringify(text.slice(0, 80))}`,
            );
        }
        const not = notWordIn(text);
        if (not !== null)
          found.push(`${path}:${String(line)} "${not}": ${JSON.stringify(text.slice(0, 80))}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('never shows the solver’s own notes', () => {
    // The report's notes are diagnostics: no UI file reads them.
    const reading = [...sources]
      .filter(([, s]) =>
        /report\.notes|solverNotes/.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')),
      )
      .map(([p]) => p);
    expect(reading).toEqual([]);
  });
});

describe('the words the kit’s guide quotes', () => {
  it.each([
    'More options',
    'Measure your lamp',
    'Left spot',
    'Middle spot',
    'Right spot',
    'Glow from',
    'Glow to',
    'Use these',
    'Height of the light',
    'Where the lamp goes',
    'Where I put it',
    'Across',
    'Up',
  ])('are on the page as they are: %s', (label) => {
    const controls = ['ui/Controls.tsx', 'ui/MeasureLamp.tsx', 'ui/measureRules.ts'].flatMap((f) =>
      texts(f, sources.get(f) ?? ''),
    );
    expect(controls.some((t) => t.text.trim() === label)).toBe(true);
  });
});

describe('markup rules', () => {
  /** Every JSX element named `tag`, with its file and line. */
  function elements(
    tag: string,
  ): { path: string; node: ts.JsxOpeningLikeElement; file: ts.SourceFile }[] {
    const out: { path: string; node: ts.JsxOpeningLikeElement; file: ts.SourceFile }[] = [];
    for (const [path, source] of sources) {
      if (!path.endsWith('.tsx')) continue;
      const file = parse(path, source);
      const visit = (node: ts.Node): void => {
        if (
          (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
          node.tagName.getText(file) === tag
        ) {
          out.push({ path, node, file });
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    return out;
  }
  const attr = (node: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined =>
    node.attributes.properties.find(
      (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name,
    );

  it('has one h1 per screen: the status heading, or the first visit’s own, and a dialog’s over it', () => {
    const files = elements('h1')
      .map((e) => e.path)
      .sort();
    expect(files).toEqual(['ui/EmptyState.tsx', 'ui/KitDialog.tsx', 'ui/kit/StatusHeading.tsx']);
    // A modal dialog hides the page behind it, so its own title is the only heading then.
    expect(sources.get('ui/KitDialog.tsx')).toMatch(/<Dialog\s+labelledBy=\{titleId\}/);
    // App draws one of the two screens, never both.
    const app = sources.get('App.tsx') ?? '';
    expect(app).toMatch(/const stage = picture \? \(\s*<Stage[\s\S]*\) : \(\s*<EmptyState/);
  });

  it('puts no `disabled` attribute on a control: a blocked action stays focusable and says why', () => {
    const found: string[] = [];
    for (const tag of ['button', 'input', 'select', 'textarea', 'fieldset']) {
      for (const { path, node, file } of elements(tag)) {
        if (attr(node, 'disabled')) {
          found.push(
            `${path}:${String(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1)} <${tag} disabled>`,
          );
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('draws no checkbox outside the kit’s CheckRow (Fields.tsx)', () => {
    const boxes = elements('input')
      .filter(({ node }) => {
        const type = attr(node, 'type')?.initializer;
        return type !== undefined && ts.isStringLiteral(type) && type.text === 'checkbox';
      })
      .map((e) => e.path);
    expect(boxes).toEqual(['ui/Fields.tsx']);
  });

  it('gives every number box the decimal keyboard and no browser spinner', () => {
    const numbers = elements('input').filter(({ node }) => {
      const type = attr(node, 'type')?.initializer;
      return type !== undefined && ts.isStringLiteral(type) && type.text === 'number';
    });
    expect(numbers.map((e) => e.path)).toEqual([]);
    const decimal = elements('input').filter(({ node }) => {
      const mode = attr(node, 'inputMode')?.initializer;
      return mode !== undefined && ts.isStringLiteral(mode) && mode.text === 'decimal';
    });
    expect(decimal.length).toBeGreaterThanOrEqual(2);
  });

  it('writes no raw colour in the UI’s code: the 3D view and the browser chrome read the tokens', () => {
    const found: string[] = [];
    for (const [path, source] of sources) {
      for (const { text, line } of texts(path, source)) {
        if (/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/.test(text))
          found.push(`${path}:${String(line)} ${text}`);
      }
      for (const m of source.matchAll(/\b0x[0-9a-fA-F]{6}\b/g)) found.push(`${path}: ${m[0]}`);
    }
    expect(found).toEqual([]);
  });
});
