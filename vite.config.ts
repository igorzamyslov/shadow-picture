import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { licensePlugin } from './licenses.config.ts';

// `base: './'` keeps every asset URL relative, so the built app works from any subpath
// (GitHub Pages serves it from /shadow-picture/).
export default defineConfig({
  base: './',
  plugins: [react(), licensePlugin()],
  // The solver's worker is started as a module (src/ui/useSolver.ts).
  worker: { format: 'es' },
  build: {
    sourcemap: true,
    // The 3D view's chunk (three.js, loaded lazily) is just over the default 500 kB warning,
    // which would only repeat that on every build.
    chunkSizeWarningLimit: 650,
  },
  test: {
    // These suites solve real scenes and convolve real grids. The 5 s default
    // trips whenever several heavy files run in parallel, which looks like a
    // correctness failure and is not one.
    testTimeout: 30_000,
    projects: [
      {
        // Plain sums and files: no DOM, and nothing one file leaves behind for the next, so the
        // workers are kept and the start-up is paid once each, not once a file.
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          isolate: false,
          include: ['src/{core,export,worker}/**/*.test.ts', 'scripts/**/*.test.mjs'],
        },
      },
      {
        extends: true,
        test: {
          name: 'app',
          environment: 'happy-dom',
          include: ['src/*.test.tsx', 'src/{io,styles,ui}/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      // Tests, their helpers, and modules that hold only types.
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.testutil.ts',
        'src/export/testAssembly.ts',
        'src/core/types.ts',
      ],
      // A little under what the tests reach. None for the interface: its 3D
      // view needs WebGL, which happy-dom does not have.
      thresholds: {
        'src/core/**': { statements: 94, branches: 81, functions: 97, lines: 96 },
        'src/export/**': { statements: 96, branches: 85, functions: 97, lines: 97 },
        'src/io/**': { statements: 72, branches: 58, functions: 70, lines: 72 },
        'src/worker/**': { statements: 98, branches: 60, functions: 98, lines: 98 },
      },
    },
  },
});
