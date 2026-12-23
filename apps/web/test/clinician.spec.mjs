import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const path = '/clinician?clinic=north';
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function mock(page, options = {}) {
  await page.clock.setFixedTime(new Date(options.now ?? '2028-01-02T22:00:00Z'));
  const writes = [];
  let rows = options.rows ?? [];
  let role = options.role ?? 'practitioner';
  await page.route('**/api/**', async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    expect(req.headers()['x-clinic']).toBe('north');
    const send = (json, status = 200) => r.fulfill({ json, status });
    if (url.pathname === '/api/auth/session') {
      if (req.method() === 'POST') {
        role = 'practitioner';
        return send({}, 201);
      }
      if (role === 'guest') return send({}, 401);
      return send({
        id: 'doctor',
        handle: 'doctor',
        name: 'Dr Mia Chen',
        role,
        clinic: 'north',
        expiresAt: new Date(
          Date.parse(options.now ?? '2028-01-02T22:00:00Z') + 900000,
        ).toISOString(),
      });
    }
    expect(url.pathname.startsWith('/api/clinician/availability')).toBe(true);
    if (req.method() === 'GET') return send(rows);
    writes.push([req.method(), url.pathname, req.postDataJSON()]);
    if (options.failure === 'lost') return r.abort();
    if (options.failure === 'conflict') return send({}, 409);
    if (req.method() === 'POST') {
      rows = [{ id: 'slot', startsAt: req.postDataJSON().startsAt, patientName: null }];
      return send({ count: 6 }, 201);
    }
    rows = [];
    return r.fulfill({ status: 204 });
  });
  await page.goto(path);
  return writes;
}
test('clinician signs in, publishes Sydney time, withdraws and changes weeks', async ({
  page,
}) => {
  const writes = await mock(page, { role: 'guest' });
  await expect(button(page, 'Create account')).toHaveCount(0);
  await page.getByLabel('Clinician username').fill('doctor');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-only');
  await button(page, 'Sign in').click();
  await button(page, 'Add availability').click();
  await button(page, 'Publish 6 slots').click();
  await expect(page.getByText('Availability published.')).toBeVisible();
  expect(writes[0]).toEqual([
    'POST',
    '/api/clinician/availability',
    { startsAt: '2028-01-03T22:00:00Z', endsAt: '2028-01-04T01:00:00Z' },
  ]);
  const withdraw = page.getByRole('button', { name: /9:00 am .*Withdraw/ });
  await withdraw.click();
  await button(page, 'Keep available').click();
  expect(writes.length).toBe(1);
  await withdraw.press('Enter');
  await button(page, 'Withdraw time').click();
  await expect(page.getByText('Time withdrawn.')).toBeVisible();
  expect(writes[1].slice(0, 2)).toEqual(['DELETE', '/api/clinician/availability/slot']);
  await button(page, 'Next week').click();
  await expect(page.getByText(/Mon,? 10 Jan/).first()).toBeVisible();
  await button(page, 'Today').click();
  await expect(page.getByText(/Mon,? 3 Jan/).first()).toBeVisible();
});
test('booked times show only the name and never offer withdrawal, overlaps are blocked', async ({
  page,
}, info) => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    startsAt: new Date(Date.parse('2028-01-03T22:00:00Z') + i * 1800000).toISOString(),
    patientName: i === 1 ? 'River Demo' : null,
  }));
  await mock(page, { rows });
  await expect(page.locator('.reserved').getByText('River Demo')).toBeVisible();
  await expect(page.getByRole('button', { name: /9:30 am .*Withdraw/ })).toHaveCount(0);
  await button(page, 'Add availability').click();
  await expect(button(page, 'Publish 6 slots')).toBeDisabled();
  await expect(page.getByText(/range overlaps/)).toBeVisible();
  for (const width of [1366, 375]) {
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: info.outputPath('week-' + width + '.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes[0].target])).toEqual([]);
});
for (const failure of ['conflict', 'lost'])
  test('refresh without replay on ' + failure, async ({ page }) => {
    const writes = await mock(page, { failure });
    await button(page, 'Add availability').click();
    await button(page, 'Publish 6 slots').click();
    await expect(
      page.getByText(failure === 'lost' ? /Could not confirm/ : /No slots were published/),
    ).toBeVisible();
    await button(page, 'Refresh').click();
    expect(writes.length).toBe(1);
  });
test('patient session cannot enter clinician workspace', async ({ page }) => {
  await mock(page, { role: 'patient' });
  await expect(page.getByText(/use a clinician account/)).toBeVisible();
  await expect(button(page, 'Add availability')).toHaveCount(0);
});
test('Sydney spring gap and autumn fold use real UTC options', async ({ page }) => {
  for (const [now, count] of [
    ['2028-09-29T23:00:00Z', 46],
    ['2028-03-31T22:00:00Z', 50],
  ]) {
    await page.unrouteAll();
    await mock(page, { now });
    await button(page, 'Add availability').click();
    const options = page.getByLabel('Start time').locator('option');
    await expect(options).toHaveCount(count);
    await expect(options.filter({ hasText: /^2:00 am/ })).toHaveCount(count === 46 ? 0 : 2);
  }
});

test('mobile prioritises the next patient and preserves an unpublished range', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const writes = await mock(page, {
    rows: [{ id: 'late', startsAt: '2028-01-06T22:00:00Z', patientName: 'River Demo' }],
  });
  const next = page.getByRole('region', { name: 'Next patient' });
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(next).toContainText('River Demo');
  await expect(page.locator('.empty-day:visible')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('next-patient.png') });
  await button(page, 'Show empty days').click();
  await expect(page.locator('.empty-day:visible')).toHaveCount(6);
  const add = button(page, 'Add availability');
  await add.press('Enter');
  await expect(page.getByLabel('Date', { exact: true })).toBeFocused();
  const start = page.getByLabel('Start time');
  await start.selectOption({ index: 20 });
  const value = await start.inputValue();
  await button(page, 'Refresh').click();
  await expect(start).toHaveValue(value);
  const loaded = page.waitForResponse((r) => r.url().includes('/api/clinician/availability'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await loaded;
  await expect(start).toHaveValue(value);
  await button(page, 'Close availability form').click();
  await expect(add).toBeFocused();
  expect(writes).toEqual([]);
});

test('a new overlapping slot blocks a restored draft', async ({ page }) => {
  const writes = await mock(page);
  await button(page, 'Add availability').click();
  await expect(button(page, 'Publish 6 slots')).toBeEnabled();
  await page.route('**/api/clinician/availability?*', (r) =>
    r.fulfill({ json: [{ id: 'new', startsAt: '2028-01-03T22:00:00Z', patientName: null }] }),
  );
  await button(page, 'Refresh').click();
  await expect(button(page, 'Publish 6 slots')).toBeDisabled();
  await expect(page.getByText(/range overlaps/)).toBeVisible();
  expect(writes).toEqual([]);
});
