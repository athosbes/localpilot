import { defineConfig, build, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';

function extensionBundlePlugin(): Plugin {
  return {
    name: 'extension-bundle-plugin',
    async closeBundle() {
      // 1. Build content.js as an isolated IIFE bundle (no import statements)
      await build({
        configFile: false,
        plugins: [],
        build: {
          outDir: resolve(import.meta.dirname, 'dist'),
          emptyOutDir: false,
          lib: {
            entry: resolve(import.meta.dirname, 'src/content/content.ts'),
            name: 'LocalPilotContent',
            formats: ['iife'],
            fileName: () => 'content.js'
          }
        }
      });

      // 2. Build background.js as an isolated IIFE bundle
      await build({
        configFile: false,
        plugins: [],
        build: {
          outDir: resolve(import.meta.dirname, 'dist'),
          emptyOutDir: false,
          lib: {
            entry: resolve(import.meta.dirname, 'src/background/background.ts'),
            name: 'LocalPilotBackground',
            formats: ['iife'],
            fileName: () => 'background.js'
          }
        }
      });

      // 3. Ensure manifest.json is in dist
      const manifestSrc = resolve(import.meta.dirname, 'manifest.json');
      const manifestDest = resolve(import.meta.dirname, 'dist/manifest.json');
      copyFileSync(manifestSrc, manifestDest);

      // 4. Ensure dist/models directory exists
      const modelsDir = resolve(import.meta.dirname, 'dist/models');
      if (!existsSync(modelsDir)) {
        mkdirSync(modelsDir, { recursive: true });
      }
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), extensionBundlePlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(import.meta.dirname, 'src/popup/popup.html'),
        options: resolve(import.meta.dirname, 'src/options/options.html'),
        offscreen: resolve(import.meta.dirname, 'src/offscreen/offscreen.html')
      },
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]'
      }
    }
  }
});
