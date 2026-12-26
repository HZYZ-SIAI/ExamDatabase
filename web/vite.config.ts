import { fileURLToPath, URL } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const webRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const apiTarget = process.env.MISTAKEBOOK_DEV_PROXY ?? 'http://127.0.0.1:3210';

export default defineConfig({
  root: webRoot,
  base: '/',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': path.resolve(webRoot, 'src'),
      '@shared': path.resolve(webRoot, '..', 'shared'),
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: path.resolve(webRoot, 'dist'),
    emptyOutDir: true,
  },
});
