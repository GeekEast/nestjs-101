import { defineConfig } from 'vite';

const target = 'http://127.0.0.1:3100';
export default defineConfig({
  envDir: false,
  server: {
    proxy: {
      '/api/': { target, rewrite: (path) => path.slice(4) },
      '/docs': target,
    },
  },
  build: { sourcemap: false },
});
