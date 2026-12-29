import { test, expect } from '@playwright/test';
import { preview } from 'vite';
import { manifest } from '../../../scripts/platform/web-assets.mjs';

for (const portal of ['patient', 'clinician', 'support']) {
  test(
    'the standalone ' + portal + ' bundle restores only its own session',
    async ({ page }) => {
      const files = manifest('apps/web/' + portal + '-dist');
      expect(files.every((file) => file.key.startsWith('assets/' + portal + '-'))).toBe(true);
      const server = await preview({
        root: 'apps/web',
        mode: portal,
        preview: { port: 0, host: '127.0.0.1' },
      });
      try {
        const requests = [];
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('**/api/auth/session', (route) => {
          requests.push(route.request().headers()['x-careflow-portal']);
          return route.fulfill({ status: 401, json: {} });
        });
        await page.goto(server.resolvedUrls.local[0] + portal + '?clinic=south');
        await expect(page.getByLabel(new RegExp(portal + ' username', 'i'))).toBeVisible();
        await page.reload();
        await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
        expect(requests).toEqual([portal, portal]);
        expect(errors).toEqual([]);
      } finally {
        await server.close();
      }
    },
  );
}
