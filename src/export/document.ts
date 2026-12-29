/**
 * A small document, written once and rendered twice: as a page that prints and
 * stands alone (`.html`), and as Markdown. The guide and the gauge's own sheet
 * are both made of these parts.
 */

import { escapeXml } from './svg';

export type Tone = 'info' | 'warning';

export type Part =
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: 'note'; readonly tone: Tone; readonly text: string }
  | {
      readonly kind: 'table';
      readonly head: readonly string[];
      readonly rows: readonly (readonly string[])[];
      /** Columns holding text rather than figures; the rest align right. */
      readonly words: readonly number[];
    }
  /** A drawing: HTML only. Markdown names the file that shows the same. */
  | {
      readonly kind: 'figure';
      readonly svg: string;
      readonly caption: string;
      readonly md: string;
    };

/** Collects parts in order, so that the text reads down the page in the code too. */
export interface Writer {
  readonly parts: Part[];
  readonly heading: (level: 1 | 2 | 3, text: string) => void;
  readonly paragraph: (text: string) => void;
  readonly bullets: (items: readonly string[], ordered?: boolean) => void;
  readonly note: (tone: Tone, text: string) => void;
}

export function writer(): Writer {
  const parts: Part[] = [];
  return {
    parts,
    heading: (level, text): void => {
      parts.push({ kind: 'heading', level, text });
    },
    paragraph: (text): void => {
      parts.push({ kind: 'paragraph', text });
    },
    bullets: (items, ordered = false): void => {
      parts.push({ kind: 'list', ordered, items });
    },
    note: (tone, text): void => {
      parts.push({ kind: 'note', tone, text });
    },
  };
}

export function renderMarkdown(parts: readonly Part[]): string {
  const out: string[] = [];
  for (const p of parts) {
    switch (p.kind) {
      case 'heading':
        out.push(`${'#'.repeat(p.level)} ${p.text}`);
        break;
      case 'paragraph':
        out.push(p.text);
        break;
      case 'note':
        out.push(`> ${p.text}`);
        break;
      case 'list':
        out.push(p.items.map((t, i) => `${p.ordered ? `${String(i + 1)}.` : '-'} ${t}`).join('\n'));
        break;
      case 'table':
        out.push(
          [
            `| ${p.head.join(' | ')} |`,
            `|${p.head.map((_, i) => (p.words.includes(i) ? '---' : '---:')).join('|')}|`,
            ...p.rows.map((r) => `| ${r.join(' | ')} |`),
          ].join('\n'),
        );
        break;
      case 'figure':
        if (p.md !== '') out.push(p.md);
        break;
    }
  }
  return out.join('\n\n') + '\n';
}

/** The only inline markup the guide uses: `**strong**`, `` `file` `` and an escaped star. */
function inlineHtml(text: string): string {
  return escapeXml(text)
    .replace(/&apos;/g, '’')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\\\*/g, '*');
}

/**
 * The app's palette and type scale (src/styles/tokens.css), light only: this
 * page is for paper. Fonts fall back to the system's, since the file must work
 * without a network.
 */
const STYLE = `
:root{color-scheme:light;--page:#f4f3ef;--sheet:#fff;--rule:#e4e1d9;--ink:#1d1f1c;--muted:#5f625c;--fill:#efede7;--info-bg:#e6eefc;--info-ink:#1b3d7a;--warn-bg:#fce6cf;--warn-ink:#7a3a08;--display:"Bricolage Grotesque","Avenir Next","Segoe UI",system-ui,sans-serif;--ui:"Figtree",system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:400 16px/1.5 var(--ui)}
main{max-width:800px;margin:24px auto;padding:32px 40px;background:var(--sheet);border-radius:16px}
h1,h2,h3{font-family:var(--display);line-height:1.2;break-after:avoid}
h1{font-size:28px;margin:0 0 12px}
h2{font-size:20px;margin:32px 0 10px;padding-top:16px;border-top:1px solid var(--rule)}
h3{font-size:17px;margin:20px 0 6px}
p{margin:0 0 10px}
ul,ol{margin:0 0 12px;padding-left:22px}
li{margin:0 0 6px;break-inside:avoid}
code{font:14px ui-monospace,"SF Mono",Menlo,Consolas,monospace;background:var(--fill);border-radius:6px;padding:1px 5px}
.note{margin:0 0 10px;padding:10px 14px;border-radius:12px;break-inside:avoid}
.note.info{background:var(--info-bg);color:var(--info-ink)}
.note.warning{background:var(--warn-bg);color:var(--warn-ink)}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;margin:0 0 14px;font-size:14px;font-variant-numeric:tabular-nums}
thead{display:table-header-group}
th,td{padding:6px 8px;border-bottom:1px solid var(--rule);text-align:right;vertical-align:top}
th{color:var(--muted);font-weight:600}
.word{text-align:left}
tr{break-inside:avoid}
figure{margin:0 0 14px;break-inside:avoid}
figure svg{display:block;width:100%}
figcaption{color:var(--muted);font-size:13px;margin-top:6px}
@media (max-width:640px){main{margin:0;padding:20px 16px;border-radius:0}}
@page{margin:15mm}
@media print{body{background:none;font-size:11pt}main{max-width:none;margin:0;padding:0}.note{border:1px solid currentColor}.scroll{overflow:visible}}
@page sheet{margin:10mm 13mm}
@media print{.one-page{page:sheet;font-size:9.5pt;line-height:1.32}.one-page h1{font-size:18pt;margin-bottom:6px}.one-page li{margin-bottom:3px}.one-page p{margin-bottom:6px}.one-page figure{margin-bottom:8px}.one-page figure svg{max-width:100mm;margin:0 auto}.one-page figcaption{font-size:8.5pt;margin-top:2px;text-align:center}.one-page code{font-size:9pt}}
`.trim();

export function renderHtml(parts: readonly Part[], title: string, look?: 'one-page'): string {
  const cell = (tag: 'td' | 'th', words: readonly number[], text: string, i: number): string =>
    `<${tag}${tag === 'th' ? ' scope="col"' : ''}${words.includes(i) ? ' class="word"' : ''}>${inlineHtml(text)}</${tag}>`;
  const body = parts.map((p): string => {
    switch (p.kind) {
      case 'heading':
        return `<h${String(p.level)}>${inlineHtml(p.text)}</h${String(p.level)}>`;
      case 'paragraph':
        return `<p>${inlineHtml(p.text)}</p>`;
      case 'note':
        return `<p class="note ${p.tone}">${inlineHtml(p.text)}</p>`;
      case 'list': {
        const tag = p.ordered ? 'ol' : 'ul';
        return `<${tag}>\n${p.items.map((t) => `<li>${inlineHtml(t)}</li>`).join('\n')}\n</${tag}>`;
      }
      case 'table':
        return [
          '<div class="scroll"><table>',
          `<thead><tr>${p.head.map((t, i) => cell('th', p.words, t, i)).join('')}</tr></thead>`,
          '<tbody>',
          ...p.rows.map((r) => `<tr>${r.map((t, i) => cell('td', p.words, t, i)).join('')}</tr>`),
          '</tbody></table></div>',
        ].join('\n');
      case 'figure':
        return `<figure>${p.svg}<figcaption>${inlineHtml(p.caption)}</figcaption></figure>`;
    }
  });
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeXml(title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    look ? `<main class="${look}">` : '<main>',
    ...body,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
