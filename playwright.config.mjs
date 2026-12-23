import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'apps/web/test',
  testMatch: '**/*.spec.mjs',
  outputDir: 'dist/ui-results',
  snapshotPathTemplate: '{testDir}/visual/{arg}{ext}',
  use: {
    baseURL: 'http://127.0.0.1:5196',
    viewport: { width: 1366, height: 920 },
    reducedMotion: 'reduce',
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command:
        'pnpm --filter @careflow/web dev --mode test --port 5196 --strictPort --bypass-lock',
      url: 'http://127.0.0.1:5196/design.html',
    },
    {
      command:
        'pnpm --filter @careflow/ui exec vite preview --outDir dist/storybook --host 127.0.0.1 --port 6196 --strictPort',
      url: 'http://127.0.0.1:6196/index.json',
    },
  ],
});
