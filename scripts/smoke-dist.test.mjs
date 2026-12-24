// scripts/smoke-dist.test.mjs
// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./smoke-dist.mjs', import.meta.url));
const created = [];

function makeDist(files) {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-dist-'));
  created.push(dir);
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return dir;
}

function run(dir) {
  return spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
}

function goodFiles() {
  return {
    'index.html':
      '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-abc.js"></script><link rel="stylesheet" crossorigin href="./assets/index-abc.css"></head><body><div id="app"></div></body></html>',
    'assets/index-abc.js':
      'new Worker(new URL("solve.worker-w1.js", import.meta.url), { type: "module" }); import("./Viewer3D-x.js");',
    'assets/Viewer3D-x.js': 'export const viewer = 1;',
    'assets/solve.worker-w1.js': 'self.onmessage = () => {};',
    'assets/index-abc.css': "@font-face { src: url(./figtree-f1.woff2) format('woff2'); }",
    'assets/figtree-f1.woff2': 'wOF2',
    'third-party-licenses.txt': [
      'react',
      'react-dom',
      'scheduler',
      'three',
      '@fontsource/bricolage-grotesque',
      '@fontsource/figtree',
    ]
      .map((name) => `\n${name} 1.0.0 — MIT\n`)
      .join(''),
  };
}

afterEach(() => {
  for (const dir of created.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('smoke-dist', () => {
  it('passes a dist with relative assets, a font, a worker and licenses', () => {
    const result = run(makeDist(goodFiles()));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/smoke-dist: OK/);
  });

  it('fails on an absolute asset path in index.html', () => {
    const files = goodFiles();
    files['index.html'] = files['index.html'].replace(
      './assets/index-abc.js',
      '/assets/index-abc.js',
    );
    const result = run(makeDist(files));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/absolute/);
  });

  it('fails on an absolute /assets/ reference inside a script', () => {
    const files = goodFiles();
    files['assets/Viewer3D-x.js'] = 'fetch("/assets/thing.js");';
    const result = run(makeDist(files));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/absolute \/assets\//);
  });

  it('fails on a font that is absolute or missing', () => {
    const absolute = goodFiles();
    absolute['assets/index-abc.css'] = '@font-face { src: url(/assets/figtree-f1.woff2); }';
    expect(run(makeDist(absolute)).stderr).toMatch(/index-abc\.css uses an absolute URL/);
    const missing = goodFiles();
    delete missing['assets/figtree-f1.woff2'];
    expect(run(makeDist(missing)).stderr).toMatch(/figtree-f1\.woff2 .* returned 404/);
  });

  it('fails without a worker or with an unreferenced one', () => {
    const none = goodFiles();
    delete none['assets/solve.worker-w1.js'];
    expect(run(makeDist(none)).stderr).toMatch(/no worker script/);
    const orphan = goodFiles();
    orphan['assets/index-abc.js'] = 'import("./Viewer3D-x.js");';
    expect(run(makeDist(orphan)).stderr).toMatch(/solve\.worker-w1\.js is not referenced/);
  });

  it('fails when a script imports a lazy chunk that is not in dist', () => {
    const files = goodFiles();
    files['assets/index-abc.js'] += ' import("./scene-gone.js");';
    const result = run(makeDist(files));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/scene-gone\.js/);
    expect(result.stderr).toMatch(/imported by assets\/index-abc\.js/);
  });

  it('loads every script, lazy chunks included, with a JavaScript content type', () => {
    const files = goodFiles();
    files['assets/scene-lazy.js'] = 'export const scene = 1;';
    files['assets/index-abc.js'] += ' import("./scene-lazy.js");';
    const result = run(makeDist(files));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('fails when the licenses file misses a package', () => {
    const files = goodFiles();
    // "react-dom" alone must not pass for "react".
    files['third-party-licenses.txt'] = files['third-party-licenses.txt'].replace('\nreact ', '\n');
    const result = run(makeDist(files));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/does not mention react$/m);
  });
});
