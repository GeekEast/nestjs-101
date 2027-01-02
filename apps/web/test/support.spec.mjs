import { test, expect } from '@playwright/test';
import { checkAccount } from './account.mjs';

async function open(page, role = 'receptionist', waitlist = false) {
  const visit = {
    id: 'a1',
    version: 2,
    startsAt: new Date().toISOString(),
    status: 'scheduled',
    patient: { id: 'p1', handle: 'p_river', name: 'River Demo' },
    doctor: { id: 'd1', handle: 'doctor', name: 'Dr Mia Chen' },
    terms: {
      mode: 'in_person',
      cents: 6500,
      serviceName: 'General consultation',
      location: { name: 'Sydney', address: 'Clinic one' },
    },
    arrived: false,
    called: false,
    messages: [],
  };
  const members = [
    {
      id: 'desk',
      name: 'Casey Bell',
      handle: 'desk',
      role: 'admin',
      revision: 1,
      state: 'active',
      protected: false,
      openVisits: 0,
    },
    {
      id: 'reception',
      name: 'Taylor Hall',
      handle: 'desk2',
      role: 'receptionist',
      revision: 1,
      state: 'active',
      protected: false,
      openVisits: 0,
    },
  ];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    expect(req.headers()['x-careflow-portal']).toBe('support');
    const path = new URL(req.url()).pathname;
    const json = (body) => route.fulfill({ json: body });
    if (path === '/api/auth/session')
      return json({
        id: 'desk',
        handle: role === 'admin' ? 'admin' : 'desk',
        name: role === 'admin' ? 'admin (north)' : 'desk (north)',
        clinic: 'north',
        role,
        waitlist,
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      });
    if (path === '/api/support/follow-ups') return json([]);
    if (path === '/api/support/staff') {
      expect(role).toBe('admin');
      return json({ members, changes: [] });
    }
    if (path === '/api/support/staff/reception/access') {
      expect(req.postDataJSON()).toEqual({ action: 'suspend', expectedRevision: 1 });
      members[1].state = 'suspended';
      members[1].revision++;
      return route.fulfill({ status: 204 });
    }
    if (path === '/api/support/staff/invite') {
      const { name, role, requestId } = req.postDataJSON();
      expect(role).toBe('practitioner');
      members.push({
        id: requestId,
        handle: 'new',
        name,
        role,
        revision: 1,
        state: 'invited',
        protected: false,
        openVisits: 0,
      });
      return route.fulfill({ status: 204 });
    }
    if (path === '/api/support/day')
      return json({
        visits: [visit],
        doctors: [visit.doctor],
        openings: [],
        catalogue: { services: [] },
      });
    if (path === '/api/support/patients/search' || path === '/api/support/activity')
      return json([]);
    if (path === '/api/support/visits/a1/cancel') {
      expect(req.postDataJSON()).toEqual({ expectedVersion: 2, reason: 'Patient request' });
      visit.arrived = true;
      return route.fulfill({ status: 409, json: {} });
    }
    if (path === '/api/support/invoices')
      return json([
        {
          ...visit,
          status: 'completed',
          invoice: { cents: 6500, status: 'paid', stripe: false, review: 'Duplicate charge' },
        },
      ]);
    throw Error('Unexpected path ' + path);
  });
  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'Today’s queue' })).toBeVisible();
}
test('Support keeps the clinic and heading in place across workspace layouts', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => document.fonts.ready);
  const nav = page.getByRole('navigation', { name: 'Support navigation' });
  for (const width of [320, 390, 800, 801, 820, 821, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(nav).toHaveCount(1);
    await expect(page.locator('.workspace-clinic')).toHaveText('North clinic');
    await expect(page.locator('.workspace-clinic')).toBeVisible();
    const profile = page.getByRole('button', { name: /support account/ });
    await expect(profile).toBeVisible();
    const target = await profile.boundingBox();
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
    for (const tab of await page.locator('.fu-tabs button, .tabs button, .lookup').all()) {
      const rect = await tab.boundingBox();
      if (rect) expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
    }
    const bar = await nav.boundingBox();
    if (width <= 800) {
      const clinic = await page.locator('.workspace-clinic').boundingBox();
      expect(clinic.y + clinic.height).toBeLessThan(60);
      expect((await nav.locator('svg').first().boundingBox()).y - bar.y).toBeGreaterThanOrEqual(
        8,
      );
    }
    expect(width <= 800 ? bar.y + bar.height : bar.y).toBeCloseTo(width <= 800 ? 844 : 0, 0);
    let top;
    for (const [name, heading] of [
      ['Today', 'Today’s queue'],
      ['Schedule', 'Day book'],
      ['Patients', 'Patients'],
      ['Billing', 'Billing'],
      ['Activity', 'Activity'],
    ]) {
      const tab = nav.getByRole('button', { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-current', 'page');
      const destination = page.getByRole('heading', { level: 1 });
      await expect(destination).toHaveText(heading);
      const title = await destination.boundingBox();
      top ??= title.y;
      expect(title.y, name + ' at ' + width).toBeCloseTo(top, 0);
      expect(title.height).toBeLessThan(54);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (name === 'Today') {
        const queue = await page.locator('.listzone').boundingBox();
        expect(queue.width).toBeGreaterThanOrEqual(width <= 800 ? width - 32 : 380);
      }
    }
  }
});

for (const width of [1366, 390]) {
  test('Support protects a new arrival on stale cancellation at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.locator('.gridrow').filter({ hasText: 'River Demo' }).click();
    await expect(button('Check in')).toBeVisible();
    await button('Cancel visit').click();
    await expect(button('Confirm cancellation')).toBeDisabled();
    await page.getByLabel('Reason').selectOption('Patient request');
    await page.getByRole('checkbox').check();
    await button('Confirm cancellation').click();
    await expect(page.getByText(/record or opening has changed/)).toBeVisible();
    await page.reload();
    await page.locator('.gridrow').filter({ hasText: 'River Demo' }).click();
    await expect(page.getByText(/Checked in. Waiting/)).toBeVisible();
    await expect(button('Cancel visit')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}
for (const role of ['receptionist', 'admin']) {
  test('Support billing controls for ' + role, async ({ page }) => {
    await open(page, role);
    const handle = role === 'admin' ? 'admin' : 'desk';
    await checkAccount(page, {
      portal: 'Support',
      initials: role === 'admin' ? 'A' : 'D',
      name: handle + ' (north)',
      handle,
      role: role === 'admin' ? 'Manager' : 'Reception',
    });
    await page.getByRole('button', { name: 'Billing', exact: true }).click();
    await page.getByRole('button', { name: /River Demo/ }).click();
    await expect(page.getByText(/Duplicate charge/).first()).toBeVisible();
    for (const name of ['Mark reviewed', 'Refund simulated payment'])
      await expect(page.getByRole('button', { name })).toHaveCount(role === 'admin' ? 1 : 0);
  });
}
for (const width of [390, 1280]) {
  test('Manager controls clinic access at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, 'admin');
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.getByRole('button', { name: /Open support account/ }).click();
    await button('Team access').click();
    await expect(page.getByRole('heading', { name: 'Team access' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Support navigation' }).getByRole('button'),
    ).toHaveCount(5);
    await expect(button('Suspend access')).toHaveCount(0);
    await page.getByRole('button', { name: /Taylor Hall/ }).click();
    await button('Suspend access').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await button('Suspend access').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Suspend access' }).click();
    await expect(button('Restore access')).toBeVisible();
    await button('Invite staff').click();
    await page.getByLabel('Staff name').fill('River Example');
    await page.getByLabel('Clinic role').selectOption('practitioner');
    await button('Create invitation').click();
    await page.getByRole('button', { name: /River Example/ }).click();
    await expect(button('Withdraw invitation')).toBeVisible();
    await expect(button('Restore access')).toHaveCount(0);
    await button('Roles').click();
    await expect(page.getByRole('table')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await button('Changes').click();
    await expect(page.getByText('No access changes recorded.')).toBeVisible();
  });
}
test('Reception cannot open team access through the account menu or URL', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /Open support account/ }).click();
  await expect(page.getByRole('button', { name: 'Team access' })).toHaveCount(0);
  await page.goto('/support?clinic=north&view=access');
  await expect(page.getByRole('heading', { name: 'Today’s queue' })).toBeVisible();
});
for (const width of [390, 1440]) {
  test(
    'Waitlist queue keeps manager exceptions separate at ' + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, 'receptionist', true);
      const link = page.getByRole('link', { name: /Payment exceptions/ });
      await expect(link).toHaveCount(0);
      let entries = [
        {
          patient: 'River Demo',
          state: 'waiting',
          id: 'w',
          terms: { serviceName: 'Consultation', mode: 'phone' },
          period: 'any',
          through: '2099-01-07',
        },
      ];
      await page.route('**/api/support/waitlist**', (r) => {
        if (r.request().method() === 'GET')
          return r.fulfill({
            json: {
              waiting: entries.length,
              offered: 0,
              accepted: 1,
              invited: 2,
              expired: 1,
              entries,
            },
          });
        expect(r.request().postDataJSON()).toEqual({ state: 'waiting' });
        entries = [];
        return r.fulfill({ status: 204 });
      });
      await page.getByRole('button', { name: 'Waitlist', exact: true }).click();
      await expect(page.getByText('1 waiting · 0 held')).toBeVisible();
      await page.screenshot({ path: info.outputPath('support-' + width + '.png') });
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await page.getByRole('button', { name: 'Remove request' }).click();
      await expect(page.getByText('0 waiting · 0 held')).toBeVisible();
      await open(page, 'admin', true);
      await page.route('**/api/support/practice**', (r) =>
        r.fulfill({
          json: {
            report: {
              attended: 0,
              booked: 0,
              slots: 0,
              cancelled: 0,
              collected: 0,
              refunded: 0,
              outstanding: 0,
              month: new URL(r.request().url()).searchParams.get('month') ?? '2028-01',
            },
            services: [],
            reviews: [
              {
                visit: 'v',
                date: '2027-11-01',
                patient: 'River Demo',
                reason: 'Refund requested',
                state: 'exception',
                cents: 6500,
              },
            ],
          },
        }),
      );
      await link.click();
      await expect(page.getByRole('heading', { name: 'Payment exceptions (1)' })).toBeVisible();
      await page.getByLabel('Reporting month').fill('2027-12');
      await expect(page.getByText('River Demo · $65.00')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Retry reconciliation' })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: info.outputPath('practice-' + width + '.png'),
        fullPage: true,
      });
    },
  );
}
