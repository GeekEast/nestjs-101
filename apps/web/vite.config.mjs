import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const target = 'http://127.0.0.1:3100';
// Mirror the Web image for bookmarks opened on the local dev and preview servers.
function legacyRoutes(server) {
  server.middlewares.use((req, res, next) => {
    const [path] = req.url.split('?', 1);
    const route =
      /^\/app(?:\/(patient|clinician|directory|portraits\/practitioners\.webp))?\/?$/.exec(
        path,
      );
    if (!route) return next();
    const destination = route[1] && route[1] !== 'directory' ? '/' + route[1] : '/';
    res.writeHead(308, {
      'Cache-Control': 'no-store',
      Location: destination + req.url.slice(path.length),
    });
    res.end();
  });
}
export default defineConfig(({ mode }) => ({
  cacheDir: mode === 'test' ? 'node_modules/.vite-test' : undefined,
  envDir: false,
  plugins: [
    tailwindcss(),
    {
      name: 'careflow-legacy-routes',
      configureServer: legacyRoutes,
      configurePreviewServer: legacyRoutes,
    },
  ],
  server: {
    proxy: {
      '/api/': { target, rewrite: (path) => path.slice(4) },
      '/docs': target,
      '^/clinician/availability(?:/|[?]|$)': target,
    },
  },
  build: {
    sourcemap: false,
    rolldownOptions: {
      output: {
        // Keep lazy module names such as livekit-client.esm within the CDN allowlist.
        chunkFileNames: ({ name }) =>
          'assets/' + name.replace(/[^A-Za-z0-9_-]/g, '-') + '-[hash].js',
      },
    },
  },
}));
