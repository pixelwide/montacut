import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultOutDir =
  process.env.MONTACUT_U06_DIST ||
  '/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06/dist-spike';

export default defineConfig({
  root: __dirname,
  base: './',
  plugins: [svelte()],
  build: {
    outDir: defaultOutDir,
    emptyOutDir: true,
    sourcemap: false,
  },
});
