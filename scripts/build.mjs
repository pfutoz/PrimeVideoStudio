import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const distDir = resolve(rootDir, 'dist');

async function runBuild() {
  if (existsSync(distDir)) {
    rmSync(distDir, { recursive: true, force: true });
  }
  mkdirSync(distDir, { recursive: true });

  console.log('[1/3] Building Side Panel UI & Background Service Worker...');
  await build({
    root: rootDir,
    base: './',
    configFile: false,
    publicDir: false,
    plugins: [react(), tailwindcss()],
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      rollupOptions: {
        input: {
          sidepanel: resolve(rootDir, 'sidepanel.html'),
          background: resolve(rootDir, 'src/background/index.ts'),
        },
        output: {
          entryFileNames: (chunkInfo) => {
            if (chunkInfo.name === 'background') return 'background.js';
            return 'assets/[name]-[hash].js';
          },
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]',
        },
      },
    },
  });

  console.log('[2/3] Building Content Script (IIFE bundle)...');
  await build({
    root: rootDir,
    configFile: false,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      lib: {
        entry: resolve(rootDir, 'src/content/index.ts'),
        name: 'PrimeVideoStudioContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          extend: true,
        },
      },
    },
  });

  console.log('[3/3] Copying manifest.json and icons...');
  cpSync(resolve(rootDir, 'public/manifest.json'), resolve(distDir, 'manifest.json'));
  const iconsSrc = resolve(rootDir, 'public/icons');
  if (existsSync(iconsSrc)) {
    cpSync(iconsSrc, resolve(distDir, 'icons'), { recursive: true });
  }

  console.log('Build completed successfully -> dist/');
}

runBuild().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
