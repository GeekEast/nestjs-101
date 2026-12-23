import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const target = 'http://127.0.0.1:3100';
export default defineConfig(({ mode }) => ({
  cacheDir: mode === 'test' ? 'node_modules/.vite-test' : undefined,
  envDir: false,
  plugins: [tailwindcss()],
  server: {
    proxy: {
      '/api/': { target, rewrite: (path) => path.slice(4) },
      '/docs': target,
    },
  },
  build: { sourcemap: false },
}));
