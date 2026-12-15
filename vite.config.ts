import { defineConfig } from 'vite';
// Relative base so the build works from any static host path (e.g. GitHub Pages /repo/).
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    // Audio worklets must be real files (Safari may refuse data: URLs for addModule).
    assetsInlineLimit: (file: string) => (file.endsWith('.worklet.js') ? false : undefined),
  },
});
