import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: true,
  },
  test: {
    environment: 'happy-dom',
    // These suites solve real scenes and convolve real grids. The 5 s default
    // trips whenever several heavy files run in parallel, which looks like a
    // correctness failure and is not one.
    testTimeout: 30_000,
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/core/**/*.ts', 'src/export/**/*.ts', 'src/io/**/*.ts'],
    },
  },
});
