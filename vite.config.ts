/**
 * Vite build configuration.
 *
 * Settings come from the environment file for the chosen mode: `--mode test` reads .env.test,
 * `--mode live` reads .env.live (scripts/deploy.mjs builds this way). Plain `npm run dev`
 * without Firebase settings runs the built-in preview mode (data kept in the browser).
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': import.meta.dirname
    }
  },
  build: {
    // Never publish source maps: they would expose the original source code
    sourcemap: false,
    // The main bundle (React + Firebase) is ~1.3 MB before compression; PDF.js loads separately
    chunkSizeWarningLimit: 1600
  },
  server: {
    // DISABLE_HMR=true turns off hot reload and file watching (useful on slow machines)
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {}
  }
}));
