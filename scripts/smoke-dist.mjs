#!/usr/bin/env node
// scripts/smoke-dist.mjs — build smoke test.
//
//   node scripts/smoke-dist.mjs [distDir]
//
// Serves dist/ from the deploy subpath, the way GitHub Pages does (/shadow-picture/), and checks
// that index.html only uses relative asset URLs that load, that every url() in the CSS (the fonts)
// is relative and loads, that the solver's worker exists and is referenced by name, that every
// script (lazy chunks included) loads and every chunk a script imports exists, that no file points
// at an absolute /assets/ path, and that the third-party licenses file is complete.
//
// Limits: no browser runs the page. This proves the files are there and wired relatively; it does
// not prove that the worker or the 3D view runs.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, posix, relative, resolve, sep } from 'node:path';
import process from 'node:process';

const BASE = '/shadow-picture/';
// Keep in step with REQUIRED_PACKAGES in licenses.config.ts (this plain Node script cannot import
// that TypeScript module).
const REQUIRED_LICENSES = [
  'react',
  'react-dom',
  'scheduler',
  'three',
  '@fontsource/bricolage-grotesque',
  '@fontsource/figtree',
];
// A relative static or dynamic import of a script: from"./x.js", import("./x.js"), import "./x.js".
const IMPORT_PATH = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+\.js)["']/g;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const root = resolve(process.argv[2] ?? 'dist');
const problems = [];

async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listFiles(path)));
    } else {
      out.push(relative(root, path).split(sep).join('/'));
    }
  }
  return out;
}

function startServer() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith(BASE)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
    const file = resolve(root, rel);
    if (!file.startsWith(`${root}${sep}`)) {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => resolveServer(server));
  });
}

async function check() {
  let files;
  try {
    files = await listFiles(root);
  } catch {
    problems.push(`${root} does not exist or is not readable`);
    return;
  }
  if (!files.includes('index.html')) {
    problems.push('index.html is missing');
    return;
  }
  const server = await startServer();
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const page = new URL(`http://127.0.0.1:${port}${BASE}`);
  try {
    const html = await readFile(join(root, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    if (refs.length === 0) {
      problems.push('index.html references no assets');
    }
    for (const ref of refs) {
      if (/^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(ref)) {
        problems.push(`index.html uses an absolute URL: ${ref}`);
        continue;
      }
      const res = await fetch(new URL(ref, page));
      if (res.status !== 200) {
        problems.push(`${ref} (from index.html) returned ${res.status} under ${BASE}`);
      }
    }

    const texts = new Map();
    for (const f of files.filter((name) => /\.(?:js|css|html)$/.test(name))) {
      texts.set(f, await readFile(join(root, f), 'utf8'));
    }
    for (const [name, text] of texts) {
      if (/["'(`]\/assets\//.test(text)) {
        problems.push(`${name} contains an absolute /assets/ reference`);
      }
    }

    // The fonts: every url() resolves against its own style sheet.
    for (const [name, text] of [...texts].filter(([file]) => file.endsWith('.css'))) {
      for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        const ref = m[1];
        if (ref.startsWith('data:')) continue;
        if (/^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(ref)) {
          problems.push(`${name} uses an absolute URL: ${ref}`);
          continue;
        }
        const res = await fetch(new URL(ref, new URL(name, page)));
        if (res.status !== 200) {
          problems.push(`${ref} (from ${name}) returned ${res.status} under ${BASE}`);
        }
      }
    }

    const scripts = [...texts].filter(([name]) => name.endsWith('.js'));
    const base = (path) => path.split('/').at(-1) ?? path;
    const workers = files.filter((f) => f.endsWith('.js') && /worker/i.test(base(f)));
    if (workers.length === 0) {
      problems.push('no worker script in dist (src/worker/solve.worker.ts)');
    }
    for (const f of workers) {
      const name = base(f);
      if (!scripts.some(([other, text]) => other !== f && text.includes(name))) {
        problems.push(`${name} is not referenced by any script`);
      }
    }

    // Lazy chunks (the 3D view, the build kit): every script must load as JavaScript,
    // and every chunk one script imports by relative path must exist in dist.
    for (const [name] of scripts) {
      const res = await fetch(new URL(name, page));
      const type = res.headers.get('content-type') ?? '';
      if (res.status !== 200) {
        problems.push(`${name} returned ${res.status} under ${BASE}`);
      } else if (!/javascript/.test(type)) {
        problems.push(`${name} is not served as JavaScript (${type})`);
      }
    }
    for (const [name, text] of scripts) {
      const dir = posix.dirname(name);
      for (const m of text.matchAll(IMPORT_PATH)) {
        const target = posix.normalize(posix.join(dir, m[1]));
        if (!files.includes(target)) {
          problems.push(`${target} is missing (imported by ${name})`);
        }
      }
    }

    if (!files.includes('third-party-licenses.txt')) {
      problems.push('third-party-licenses.txt is missing');
    } else {
      const licenses = await readFile(join(root, 'third-party-licenses.txt'), 'utf8');
      for (const name of REQUIRED_LICENSES) {
        if (!licenses.includes(`\n${name} `)) {
          problems.push(`third-party-licenses.txt does not mention ${name}`);
        }
      }
    }
  } finally {
    server.close();
  }
}

await check();
if (problems.length > 0) {
  process.stderr.write(`smoke-dist: FAILED\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`smoke-dist: OK (${root} served from ${BASE})\n`);
