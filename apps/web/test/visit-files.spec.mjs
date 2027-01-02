import { test, expect } from '@playwright/test';
for (const width of [390, 1440]) {
  for (const [portal, role] of [
    ['patient', 'patient'],
    ['clinician', 'practitioner'],
    ['support', 'receptionist'],
  ]) {
    test(portal + ' visit file decisions at ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const clinician = portal === 'clinician',
        staff = portal === 'support';
      const btn = (name, root = page) => root.getByRole('button', { name, exact: true });
      const file = {
        id: 'reference',
        format: 'pdf',
        bytes: 445,
        state: 'quarantined',
        visit: 'visit',
        mine: !clinician,
        opened: false,
        revision: 1,
        startsAt: '2027-01-02T00:00:00Z',
        submitted: '2027-01-02T02:00:00Z',
        expires: '2027-01-02T02:15:00Z',
        counterpart: clinician ? 'Alex Lee' : 'Dr Mia Chen',
      };
      let present = clinician,
        downloads = 0,
        writes = 0;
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
            clinicalFiles: true,
            expiresAt: new Date(Date.now() + 900000).toISOString(),
          });
        if (path.endsWith('/continuity/board/search'))
          return reply({
            items: [],
            total: 0,
            unread: 0,
            overdue: 0,
            staff: [],
            medicines: [],
            visits: [{ id: 'visit', name: '02 Jan 2027 · ' + file.counterpart }],
          });
        if (!path.startsWith('/api/clinical-files')) return reply([]);
        expect(staff).toBe(false);
        expect(req.headers()['x-clinic']).toBe('north');
        if (path === '/api/clinical-files') return reply(present ? [file] : []);
        if (req.method() === 'GET') {
          downloads++;
          file.opened = true;
          return route.fulfill({ contentType: 'application/octet-stream', body: 'synthetic' });
        }
        if (path.startsWith('/api/clinical-files/visit/')) {
          expect(req.headers()['content-type']).toContain('multipart/form-data');
          expect(req.postDataBuffer().toString()).toContain('synthetic');
          present = true;
        } else {
          expect(req.postDataJSON()).toEqual({
            revision: file.revision,
            action: clinician ? 'share' : 'withdraw',
          });
          writes++;
          file.state = clinician ? 'shared' : 'withdrawn';
          file.revision++;
        }
        return route.fulfill({ status: 204 });
      });
      await page.goto('/' + portal + '?clinic=north&view=inbox');
      await expect(page.getByText(/0 unread/).first()).toBeVisible();
      if (staff) {
        await expect(btn('Visit files')).toHaveCount(0);
        return;
      }
      await btn('Visit files').click();
      if (!clinician) {
        await page.getByLabel('Completed visit').selectOption('visit');
        const input = page.locator('input[type=file]');
        await input.setInputFiles({
          name: 'example.png',
          mimeType: 'image/png',
          buffer: Buffer.alloc(768 * 1024 + 1),
        });
        await expect(btn('Upload for review')).toBeDisabled();
        await expect(page.getByLabel('Completed visit')).toHaveValue('visit');
        await input.setInputFiles({
          name: 'sample.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('synthetic'),
        });
        await btn('Upload for review').click();
      }
      await expect(page.getByText('Checking file', { exact: true })).toBeVisible();
      await expect(btn('Download')).toHaveCount(0);
      file.state = 'review';
      file.revision++;
      await btn('Refresh files').click();
      await expect(page.getByText('Awaiting review', { exact: true })).toBeVisible();
      if (clinician) {
        await expect(btn('Share with patient')).toBeDisabled();
        const download = page.waitForEvent('download');
        await btn('Download').click();
        expect((await download).suggestedFilename()).toBe('report.pdf');
        await expect(btn('Share with patient')).toBeEnabled();
      } else {
        await expect(btn('Download')).toHaveCount(0);
        await expect(btn('Share with patient')).toHaveCount(0);
        file.state = 'shared';
        file.revision++;
        await btn('Refresh files').click();
        await expect(btn('Download')).toBeVisible();
      }
      const label = clinician ? 'Share with patient' : 'Withdraw';
      await btn(label).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(file.counterpart);
      await btn(label, dialog).click();
      await expect(
        page.getByText(clinician ? 'Shared' : 'Withdrawn', { exact: true }),
      ).toBeVisible();
      expect(writes).toBe(1);
      expect(downloads).toBe(clinician ? 1 : 0);
      if (!clinician) await expect(btn('Download')).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBe(true);
      await btn('Inbox').click();
      await expect(btn('Visit files')).toBeFocused();
    });
  }
}
