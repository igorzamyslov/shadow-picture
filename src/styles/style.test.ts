/**
 * The design rules the CSS must keep (the insert generator's docs/DESIGN.md §2, ported from its
 * src/style.test.ts and src/rules.test.ts): colours only from tokens, a dark value for every colour
 * token, readable text, the ruled breakpoints, 44 px targets, a status heading that is never
 * cut, one primary button, and a 3D frame never taller than wide. Each check reads the CSS as text.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Read from disk: Vitest does not load CSS, not even `?raw`, without a CSS setting in the config.
const here = join(process.cwd(), 'src', 'styles');
/** With one kind of quote, so that no check depends on how the file is formatted. */
const readCss = (path: string): string => readFileSync(path, 'utf8').replaceAll("'", '"');
const read = (name: string): string => readCss(join(here, name));
const app = read('app.css');
const base = read('base.css');
const kit = read('kit.css');
const tokens = read('tokens.css');

/** Every CSS file under src/, by path. */
const sheets: Record<string, string> = Object.fromEntries(
  readdirSync(join(here, '..'), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.css'))
    .map((f) => [f, readCss(join(here, '..', f))]),
);

const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first rule whose selector list contains `selector`. */
function ruleFor(selector: string, source: string): string {
  for (const [, selectors = '', body = ''] of strip(source).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (
      selectors
        .split(',')
        .map((s) => s.trim())
        .includes(selector)
    )
      return body;
  }
  return '';
}

/** Every `--name: value` in a block. */
function declarations(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, name = '', value = ''] of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
    out.set(name, value.trim());
  return out;
}

/** WCAG contrast of two "#rrggbb" colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const n = Number.parseInt(hex.replace('#', ''), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe('tokens.css', () => {
  const stripped = strip(tokens);
  const at = stripped.indexOf(':root[data-theme="dark"]');
  const light = declarations(stripped.slice(0, at));
  const dark = new Map([...light, ...declarations(stripped.slice(at))]);
  const resolve = (scheme: Map<string, string>, name: string): string => {
    let value = scheme.get(name) ?? '';
    for (let depth = 0; depth < 5; depth++) {
      const next = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
      if (!next) break;
      value = scheme.get(next) ?? '';
    }
    return value;
  };

  it('puts dark behind [data-theme="dark"], not behind a media query', () => {
    expect(stripped).not.toContain('prefers-color-scheme');
    expect(at).toBeGreaterThan(0);
  });

  it('gives every colour token a dark value or says why not', () => {
    const names = (css: string): string[] =>
      [...css.matchAll(/(--[\w-]+):\s*(?:#|rgb)/g)].map((m) => m[1] ?? '');
    const darkNames = new Set(names(stripped.slice(at)));
    // Same in both: paper is white whatever the screen, the outlines are drawn over a lit or dark
    // board alike, and the scene's things (board, frame, blocks, bulb) are physical colours.
    const shared = (n: string): boolean =>
      n === '--paper-white' || n.startsWith('--outline-') || n.startsWith('--scene-');
    expect(names(stripped.slice(0, at)).filter((n) => !darkNames.has(n) && !shared(n))).toEqual([]);
  });

  it('keeps text at 4.5:1 and edges at 3:1, in light and dark', () => {
    for (const scheme of [light, dark]) {
      for (const ground of ['--page', '--sheet']) {
        expect(contrast(resolve(scheme, '--ink'), resolve(scheme, ground))).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(
          contrast(resolve(scheme, '--muted'), resolve(scheme, ground)),
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(resolve(scheme, '--focus'), resolve(scheme, ground)),
        ).toBeGreaterThanOrEqual(3);
        expect(contrast(resolve(scheme, '--edge'), resolve(scheme, ground))).toBeGreaterThanOrEqual(
          3,
        );
      }
      for (const [ink, ground] of [
        ['--danger-ink', '--danger-bg'],
        ['--warn-ink', '--warn-bg'],
        ['--warn-ink-strong', '--warn-bg'],
        ['--info-ink', '--info-bg'],
        ['--changed-ink', '--changed-bg'],
        ['--ok', '--fit-bg'],
        ['--changed-ink', '--sheet'],
        // An example's corner: the picture its blocks form.
        ['--scene-block', '--scene-board-lit'],
      ] as const) {
        expect(
          contrast(resolve(scheme, ink), resolve(scheme, ground)),
          `${ink} on ${ground}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('colour', () => {
  it('writes no raw hex colour in any CSS but tokens.css', () => {
    const found: string[] = [];
    for (const [path, css] of Object.entries(sheets)) {
      if (path.endsWith('/tokens.css')) continue;
      for (const m of strip(css).matchAll(/#[0-9a-fA-F]{3,8}\b/g)) found.push(`${path}: ${m[0]}`);
    }
    expect(Object.keys(sheets).length).toBeGreaterThan(3);
    expect(found).toEqual([]);
  });

  it('generates no text character in CSS to stand for an icon', () => {
    const found: string[] = [];
    for (const [path, css] of Object.entries(sheets)) {
      for (const m of css.matchAll(/(?<![\w-])content:\s*([^;}]+)/g)) {
        const value = (m[1] ?? '').trim();
        if (value !== '""' && value !== 'none' && !value.startsWith('attr('))
          found.push(`${path}: ${value}`);
      }
    }
    expect(found).toEqual([]);
  });
});

describe('breakpoints', () => {
  it('are 760 (phone), 600 (a dialog is the whole screen) and 1600 (the page block’s edge)', () => {
    const RULED = new Set([
      '(width < 760px)',
      '(width < 600px)',
      '(width > 1600px)',
      '(prefers-reduced-motion: reduce)',
    ]);
    const found = new Set<string>();
    for (const source of Object.values(sheets)) {
      for (const m of strip(source).matchAll(/@media\s+([^{]+)\{/g)) found.add((m[1] ?? '').trim());
    }
    expect(found.has('(width < 760px)')).toBe(true);
    expect([...found].filter((q) => !RULED.has(q))).toEqual([]);
  });
});

describe('touch targets', () => {
  it('gives every control a 44 px target (--control-h)', () => {
    expect(declarations(tokens).get('--control-h')).toBe('44px');
    expect(ruleFor('.k-btn', kit)).toMatch(/height:\s*var\(--control-h\)/);
    expect(ruleFor('.k-iconbtn', kit)).toMatch(/width:\s*var\(--control-h\)/);
    expect(ruleFor('.k-seg__item', kit)).toMatch(/height:\s*var\(--control-h\)/);
    expect(ruleFor('.k-chip', kit)).toMatch(/height:\s*var\(--control-h\)/);
    expect(ruleFor('.link', app)).toMatch(/min-height:\s*var\(--control-h\)/);
    expect(ruleFor('.example', app)).toMatch(/min-height:\s*var\(--control-h\)/);
    expect(ruleFor('.example-pick', app)).toMatch(/(?<!-)width:\s*var\(--control-h\)/);
    expect(ruleFor('.example-pick', app)).toMatch(/(?<!-)height:\s*var\(--control-h\)/);
    expect(ruleFor('input[type="range"]', base)).toMatch(/min-height:\s*var\(--control-h\)/);
    expect(ruleFor('.k-field__box', kit)).toMatch(/height:\s*var\(--field-h-compact\)/);
    expect(declarations(tokens).get('--field-h-compact')).toBe('44px');
  });

  it('sets no target below 44 px with a literal height', () => {
    const found: string[] = [];
    for (const [path, css] of Object.entries(sheets)) {
      for (const [, selectors = '', body = ''] of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        // A target itself, not a part drawn inside one (a chip's swatch, a tile's picture).
        const target = selectors
          .split(',')
          .some((sel) =>
            /(?:button|\.k-btn[\w-]*|\.k-chip|\.k-seg__item|\.link|\.k-iconbtn|\.example(?:-pick)?)(?:\[[^\]]*\]|:[\w-]+)*\s*$/.test(
              sel.trim(),
            ),
          );
        if (!target) continue;
        for (const m of body.matchAll(/(?:^|[;\s])(?:min-)?height:\s*(\d+)px/g)) {
          if (Number(m[1]) < 44) found.push(`${path}: ${selectors.trim()} ${m[1] ?? ''}px`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});

describe('layout', () => {
  it('wraps the status heading: it is longest when something is wrong', () => {
    for (const [, selectors = '', body = ''] of strip(kit).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (selectors.includes('.k-status__title')) expect(body).not.toMatch(/nowrap|ellipsis/);
    }
    const heading = readFileSync(join(here, '..', 'ui', 'kit', 'StatusHeading.tsx'), 'utf8');
    expect(/<h1[^>]*>/.exec(heading)?.[0]).not.toContain('ellipsis');
  });

  it('fills a small phone with the dialog, whose button stays put while the body scrolls', () => {
    const css = strip(kit);
    const small = css.slice(css.indexOf('@media (width < 600px)'));
    expect(ruleFor('.k-dialog', small)).toMatch(/height:\s*100dvh/);
    expect(ruleFor('.k-dialog', small)).toMatch(/border-radius:\s*0/);
    expect(ruleFor('.k-dialog__body', small)).toMatch(/overflow:\s*auto/);
    expect(ruleFor('.k-dialog__foot', css)).toMatch(/flex:\s*none/);
  });

  it('keeps one primary button: the header’s, a dialog’s own, or the first visit’s', () => {
    const src = join(here, '..');
    const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
      .filter((f) =>
        /variant=(?:"primary"|\{[^}]*'primary')/.test(readFileSync(join(src, f), 'utf8')),
      )
      .sort();
    expect(found).toEqual(['ui/EmptyState.tsx', 'ui/Header.tsx', 'ui/KitDialog.tsx']);
  });

  it('keeps the view in sight above the phone’s open sheet', () => {
    const height = declarations(tokens).get('--sheet-open') ?? '';
    expect(Number(/min\((\d+)dvh/.exec(height)?.[1])).toBeLessThanOrEqual(55);
    expect(ruleFor('.k-sheet[data-open="true"]', kit)).toMatch(/height:\s*var\(--sheet-open\)/);
    expect(ruleFor('.k-sheet__handle', kit)).toMatch(/min-height:\s*var\(--control-h\)/);
  });

  it('tells the flat view’s two marks apart by more than hue', () => {
    expect(ruleFor('.legend__swatch[data-mark="spill"]', app)).toContain('gradient');
    expect(ruleFor('.legend__swatch[data-mark="leak"]', app)).not.toContain('gradient');
    const of = (name: string): string => declarations(tokens).get(name) ?? '';
    for (const mark of ['--scene-flat-leak', '--scene-flat-spill']) {
      expect(contrast(of(mark), of('--scene-flat-shadow'))).toBeGreaterThanOrEqual(3);
    }
  });

  it('never draws the 3D frame taller than wide', () => {
    expect(ruleFor('.ws-stage', app)).toMatch(/container-type:\s*inline-size/);
    expect(ruleFor('.frame', app)).toMatch(/max-height:\s*min\(100cqw/);
  });

  it('fills the viewport and never scrolls the page on desktop', () => {
    expect(ruleFor('.ws', app)).toMatch(/height:\s*100dvh/);
    expect(ruleFor('.ws', app)).toMatch(/overflow:\s*clip/);
  });

  it('sizes from tokens: no literal size in the rules the review named', () => {
    expect(ruleFor('.pic__thumb img', app)).toMatch(/height:\s*var\(--thumb-h\)/);
    expect(ruleFor('.frame', app)).toMatch(/min-height:\s*var\(--frame-min-h\)/);
    expect(ruleFor('.empty__drop', app)).toMatch(/min-height:\s*var\(--drop-min-h\)/);
  });

  it('shows where the keyboard is: a 3 px ring', () => {
    expect(ruleFor(':focus-visible', base)).toMatch(/outline:\s*3px solid var\(--focus\)/);
  });
});
