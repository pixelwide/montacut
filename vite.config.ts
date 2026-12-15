import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

import aitDevtools from "@apps-in-toss/devtools/unplugin";

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [aitDevtools.vite(), svelte()],
  build: { outDir: `dist/${mode}`, emptyOutDir: true },
}))
