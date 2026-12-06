import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { ytDownloaderApiPlugin } from './server/devApiMiddleware';

export default defineConfig({
  plugins: [
    react(),
    ytDownloaderApiPlugin()
  ],
  css: {
    postcss: {
      plugins: [
        tailwindcss(),
        autoprefixer(),
      ],
    },
  },
  base: './',
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/bin/**', '**/electron/dist/**', '**/.venv/**', '**/release/**', '**/src-tauri/**']
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
