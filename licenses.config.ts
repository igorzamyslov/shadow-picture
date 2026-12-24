/**
 * Writes `dist/third-party-licenses.txt` at build time: the licence text of every library that is
 * bundled into the app, and of the two fonts it serves.
 */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import license from 'rollup-plugin-license';
import { type Plugin } from 'vite';

export const LICENSES_FILE = 'third-party-licenses.txt';

/** The build fails unless the file names all of these. Keep in step with scripts/smoke-dist.mjs. */
const REQUIRED_PACKAGES = [
  'react',
  'react-dom',
  'scheduler',
  'three',
  '@fontsource/bricolage-grotesque',
  '@fontsource/figtree',
];

/**
 * The self-hosted fonts. Their files are plain assets named by src/styles/fonts.css, so the plugin
 * never sees the packages: read their licence (SIL OFL 1.1) from node_modules here.
 */
const FONT_PACKAGES = ['@fontsource/bricolage-grotesque', '@fontsource/figtree'];

interface LicenseEntry {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly text: string;
}

const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

function fontEntry(name: string): LicenseEntry {
  const dir = here(`./node_modules/${name}/`);
  const pkg = JSON.parse(readFileSync(`${dir}package.json`, 'utf8')) as {
    version?: string;
    license?: string;
  };
  const text = existsSync(`${dir}LICENSE`) ? readFileSync(`${dir}LICENSE`, 'utf8') : '';
  if (text.trim() === '') throw new Error(`${name} license text not found in node_modules/${name}`);
  return { name, version: pkg.version ?? '', license: pkg.license ?? 'OFL-1.1', text };
}

const RULE = '='.repeat(72);

function render(entries: readonly LicenseEntry[]): string {
  const sections = [...entries]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((e) => `${RULE}\n${e.name} ${e.version} — ${e.license}\n${RULE}\n\n${e.text.trim()}\n`);
  return `Third-party software in Shadow Picture\n\nThis app bundles the following open-source software. Their licenses follow.\n\n${sections.join('\n')}`;
}

export function licensePlugin(): Plugin {
  // rollup-plugin-license is typed against its own Rollup; the hooks it uses are the same in Vite,
  // so the plugin object is passed through as a Vite plugin.
  const plugin = license({
    thirdParty: {
      includePrivate: false,
      output: {
        file: here(`./dist/${LICENSES_FILE}`),
        template: (dependencies) => {
          const bundled = dependencies.map((d): LicenseEntry => {
            const name = d.name ?? '';
            const text = [d.licenseText, d.noticeText].filter((t) => t).join('\n\n');
            if (text === '') throw new Error(`${name} is bundled but ships no license text`);
            return { name, version: d.version ?? '', license: d.license ?? 'UNKNOWN', text };
          });
          const entries = [
            ...bundled.filter((e) => !FONT_PACKAGES.includes(e.name)),
            ...FONT_PACKAGES.map(fontEntry),
          ];
          const missing = REQUIRED_PACKAGES.filter((n) => !entries.some((e) => e.name === n));
          if (missing.length > 0) {
            throw new Error(`Third-party licenses file is missing: ${missing.join(', ')}`);
          }
          return render(entries);
        },
      },
    },
  }) as unknown as Plugin;
  return { ...plugin, apply: 'build' };
}
