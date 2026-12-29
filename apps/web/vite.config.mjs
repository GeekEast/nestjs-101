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
export default defineConfig(({ mode }) => {
  const portal = ['patient', 'clinician', 'support'].includes(mode) ? mode : undefined;
  const prefix = 'assets/' + (portal ? portal + '-' : '');
  return {
    cacheDir: portal
      ? 'node_modules/.vite-' + portal
      : mode === 'test'
        ? 'node_modules/.vite-test'
        : undefined,
    envDir: false,
    plugins: [
      tailwindcss(),
      portal && {
        name: 'careflow-portal',
        transformIndexHtml: {
          order: 'pre',
          handler: (html) => html.replace('/src/main.tsx', '/src/' + portal + '/main.tsx'),
        },
        generateBundle(_, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk') continue;
            for (const file of Object.keys(chunk.modules)) {
              const owner = /\/apps\/web\/src\/(patient|clinician|support)\//.exec(
                file.replaceAll('\\', '/'),
              )?.[1];
              if (owner && owner !== portal)
                this.error(portal + ' includes ' + owner + ' code');
            }
          }
        },
      },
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
      outDir: portal ? portal + '-dist' : 'dist',
      sourcemap: false,
      rolldownOptions: {
        output: {
          entryFileNames: prefix + '[name]-[hash].js',
          assetFileNames: prefix + '[name]-[hash][extname]',
          // Keep lazy module names such as livekit-client.esm within the CDN allowlist.
          chunkFileNames: ({ name }) =>
            prefix + name.replace(/[^A-Za-z0-9_-]/g, '-') + '-[hash].js',
        },
      },
    },
  };
});
