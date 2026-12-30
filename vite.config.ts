import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { readFileSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'fs';

const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };
const PYODIDE_FILES = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];
const VENDOR_PYODIDE_FILES = resolve(import.meta.dirname, 'vendor/pyodide');

function copyPyodide() {
  let outDir = resolve(import.meta.dirname, 'dist');
  return {
    name: 'copy-pyodide',
    configResolved(config: { build: { outDir: string } }) { outDir = resolve(config.build.outDir); },
    closeBundle() {
      const target = resolve(outDir, 'pyodide');
      mkdirSync(target, { recursive: true });
      for (const file of PYODIDE_FILES) copyFileSync(resolve(import.meta.dirname, 'node_modules/pyodide', file), resolve(target, file));
      if (existsSync(VENDOR_PYODIDE_FILES)) {
        for (const file of readdirSync(VENDOR_PYODIDE_FILES)) copyFileSync(resolve(VENDOR_PYODIDE_FILES, file), resolve(target, file));
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), copyPyodide()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidepanel: resolve(import.meta.dirname, 'sidepanel.html'),
        sandbox: resolve(import.meta.dirname, 'sandbox.html'),
        background: resolve(import.meta.dirname, 'src/background/index.ts'),
        content: resolve(import.meta.dirname, 'src/content/index.ts'),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === 'background') return 'background.js';
          if (chunkInfo.name === 'content') return 'content.js';
          return 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
      },
    },
  },
});
