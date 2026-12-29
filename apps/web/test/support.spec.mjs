import { test, expect } from '@playwright/test';
import { checkAccount } from './account.mjs';

async function open(page, role = 'receptionist') {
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
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      });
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
