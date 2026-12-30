import { test, expect } from '@playwright/test';
for (const width of [390, 1440]) {
  for (const [portal, role] of [
    ['patient', 'patient'],
    ['clinician', 'practitioner'],
    ['support', 'receptionist'],
  ]) {
    test(portal + ' continuity at ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const patient = portal === 'patient',
        staff = portal === 'support';
      const item = {
        id: 'item',
        kind: staff ? 'reception' : 'message',
        revision: 1,
        state: 'open',
        title: 'Visit timing',
        visit: 'visit',
        patient: 'Casey',
        doctor: 'Dr Field',
        unread: true,
        updated: '2026-11-03T00:00Z',
      };
      const entries = [
        {
          author: 'Casey',
          at: item.updated,
          action: 'message',
          revision: 1,
          body: 'Can we meet by video?',
        },
      ];
      const writes = [];
      await page.route('**/api/**', async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        const reply = (json) => route.fulfill({ json });
        if (path === '/api/auth/session')
          return reply({
            role,
            clinic: 'north',
            id: 'self',
            handle: 'example',
            name: 'Casey',
            expiresAt: new Date(Date.now() + 900000).toISOString(),
          });
        const base = staff ? '/api/support/continuity' : '/api/continuity';
        if (path.startsWith(base)) {
          expect(req.headers()['x-clinic']).toBe('north');
          expect(req.headers()['x-careflow-portal']).toBe(portal);
          if (req.method() === 'POST') {
            const command = req.postDataJSON();
            writes.push(command);
            item.unread = false;
            item.revision++;
            entries.push({
              author: 'Casey',
              action: 'reply',
              at: item.updated,
              revision: 2,
              body: command.body,
            });
            return route.fulfill({ status: 204 });
          }
          if (path === base)
            return reply({
              items: [item],
              staff: [],
              medicines: [],
              visits: staff ? [] : [{ id: 'visit', name: 'Test visit' }],
            });
          return reply(entries);
        }
        return reply([]);
      });
      await page.goto('/' + portal + '?clinic=north&view=inbox');
      await page.getByRole('button', { name: /Visit timing/ }).click();
      await expect(page.getByText('Can we meet by video?')).toBeVisible();
      await page.getByLabel('Your reply').fill('Tuesday works');
      await page.getByRole('button', { name: 'Reply', exact: true }).click();
      await expect(page.getByText('Tuesday works')).toBeVisible();
      expect(writes).toEqual([{ action: 'reply', revision: 1, body: 'Tuesday works' }]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.getByRole('button', { name: 'Inbox', exact: true }).click();
      if (staff) {
        await expect(page.getByRole('button', { name: 'New' })).toHaveCount(0);
        return;
      }
      await page.getByRole('button', { name: 'New', exact: true }).click();
      await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('document');
      await page.locator('input[type=file]').setInputFiles({
        name: 'test.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Synthetic report'),
      });
      await expect(page.getByLabel('Report text')).toHaveValue('Synthetic report');
      if (patient) await expect(page.getByRole('option', { name: 'Task' })).toHaveCount(0);
    });
  }
}
