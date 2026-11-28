import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(import.meta.dirname, '../public/sdk'),
    emptyOutDir: false,
    lib: { entry: resolve(import.meta.dirname, 'src/index.ts'), name: 'PerxonaOperator', formats: ['iife'], fileName: () => 'operator.js' },
    minify: true,
    sourcemap: true,
  },
});
