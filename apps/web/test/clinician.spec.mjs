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
    if (new URL(req.url()).pathname !== '/api/auth/session')
      expect(req.headers()['x-clinic']).toBe('north');
    else if (req.method() === 'POST') expect(req.headers()['x-clinic']).toBeUndefined();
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
    if (url.pathname === '/api/care-catalogue')
      return options.hybrid
        ? send({
            organization: { id: 'north' },
            services: [
              {
                id: 'general',
                name: 'General consultation',
                feeCents: 8000,
                durationMinutes: 30,
                options: [
                  { mode: 'video', id: 'v' },
                  { mode: 'phone', id: 'p' },
                  ...['Harbour', 'Park'].map((name) => ({
                    mode: 'in_person',
                    id: name,
                    location: { name },
                  })),
                ],
              },
            ],
          })
        : send({}, 404);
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
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => [v.id, v.nodes[0].target])).toEqual([]);
  }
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

test('week aligns matching Sydney times and keeps both autumn openings distinct', async ({
  page,
}, info) => {
  const rows = [
    ['2028-03-26T22:00:00Z', 'Jordan Bell'],
    ['2028-03-27T22:00:00Z', null],
    ['2028-03-28T23:00:00Z', 'River Demo'],
    ['2028-03-29T00:30:00Z', null],
    ['2028-03-30T02:00:00Z', 'Jamie Lee'],
    ['2028-03-30T22:30:00Z', null],
    ['2028-04-01T15:00:00Z', null],
    ['2028-04-01T16:00:00Z', null],
    ['2028-04-01T23:00:00Z', null],
  ].map(([startsAt, patientName], i) => ({ id: String(i), startsAt, patientName }));
  const writes = await mock(page, { now: '2028-03-26T21:00:00Z', rows });
  const slots = page.locator('.time-tile');
  await expect(slots).toHaveCount(rows.length);
  const top = async (i) => (await slots.nth(i).boundingBox()).y;
  expect(await top(0)).toBe(await top(1));
  expect(await top(0)).toBe(await top(8));
  expect(await top(6)).toBeLessThan(await top(7));
  await slots.nth(7).click();
  await expect(page.getByRole('dialog')).toContainText('2:00 am AEST');
  await button(page, 'Keep available').click();
  await page.screenshot({ path: info.outputPath('aligned.png'), fullPage: true });
  await page.getByRole('button', { name: /Week of Mon,? 3 Apr/ }).click();
  await expect(page).toHaveURL(/week=2028-04-03/);
  expect(writes).toEqual([]);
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
  await page.getByRole('button', { name: /^Mon,? 3 Jan$/ }).click();
  await expect(page.locator('.empty-day:visible')).toHaveCount(1);
  await expect(page.locator('#next-booking')).toBeHidden();
  await next.getByRole('link').click();
  await expect(page.locator('#next-booking')).toBeInViewport();
  await button(page, 'Show empty days').click();
  await expect(page.locator('.empty-day:visible')).toHaveCount(6);
  await button(page, 'Wed 5 Jan').click();
  const add = button(page, 'Add availability');
  await add.press('Enter');
  await expect(page.getByLabel('Date', { exact: true })).toBeFocused();
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2028-01-05');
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

// Start before React handles the click. A retrying locator can miss a one-frame blank.
async function watchWeek(control, monday) {
  await control.evaluate((button, start) => {
    const label = new Intl.DateTimeFormat('en-AU', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    const dates = Array.from({ length: 7 }, (_, i) =>
      label.format(Date.parse(start) + i * 86400000),
    );
    const board = document.querySelector('.week-board');
    const grid = board.querySelector('.week-days');
    const strip = board.querySelector('.day-strip');
    const top = button.getBoundingClientRect().top;
    button.addEventListener(
      'click',
      () => {
        const trace = (window.weekTrace = { samples: 0, failures: [] });
        function sample() {
          const visible = (el) =>
            el?.offsetHeight > 0 &&
            el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
          const days = grid?.querySelectorAll('h3');
          const mobile = matchMedia('(max-width: 1050px)').matches;
          const calendar =
            visible(board) &&
            grid?.isConnected &&
            days.length === 7 &&
            dates.every(
              (date, i) =>
                days[i].textContent === date &&
                (mobile
                  ? visible(strip?.children[i]) &&
                    strip.children[i].querySelector('strong').textContent ===
                      date.match(/\d+/)[0]
                  : visible(days[i])),
            ) &&
            (mobile || visible(grid.querySelector('.time-axis')));
          if (
            !calendar ||
            button.getBoundingClientRect().top !== top ||
            document.querySelector('.time-tile, .next-patient, .withdraw-action')
          ) {
            trace.failures.push(trace.samples);
          }
          trace.samples++;
          if (window.weekTrace === trace) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      },
      { once: true, capture: true },
    );
  }, monday);
}

for (const width of [390, 1440]) {
  test(`calendar survives every frame of week and month changes at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const writes = await mock(page, {
      now: '2028-01-23T22:00:00Z',
      rows: [
        { id: 'visit', startsAt: '2028-01-24T22:00:00Z', patientName: 'River Demo' },
        { id: 'slot', startsAt: '2028-01-24T22:30:00Z', patientName: null },
      ],
    });
    await expect(page.getByRole('link', { name: /Next patient/ })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const [direction, monday] of [
      ['Next week', '2028-01-31'],
      ['Next week', '2028-02-07'],
      ['Previous week', '2028-01-31'],
    ]) {
      const gate = Promise.withResolvers();
      const route = async (r) => {
        await gate.promise;
        await r.fulfill({ json: [] });
      };
      const endpoint = '**/api/clinician/availability?*';
      await page.route(endpoint, route);
      try {
        const control = button(page, direction);
        await watchWeek(control, monday);
        await control.click();
        await expect(page.getByText('Loading schedule')).toBeAttached();
        await page.waitForFunction(() => window.weekTrace.samples >= 5);
        await expect(
          page.getByText(/River Demo|No times published|No slots|0 available/),
        ).toHaveCount(0);
        await expect(button(page, 'Add availability')).toBeDisabled();
        if (monday === '2028-02-07') {
          await page.screenshot({ path: info.outputPath('loading-week.png') });
        }
        gate.resolve();
        await expect(page.getByText('No times published this week.')).toBeVisible();
        if (monday === '2028-02-07') {
          await page.screenshot({ path: info.outputPath('empty-week.png') });
        }
        const failures = await page.evaluate(async () => {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const trace = window.weekTrace;
          delete window.weekTrace;
          return trace.failures;
        });
        expect(failures).toEqual([]);
      } finally {
        gate.resolve();
        await page.unroute(endpoint, route);
      }
    }
    expect(writes).toEqual([]);
  });
}

test('returning via the month picker cannot restore a late response for a different week', async ({
  page,
}) => {
  const writes = await mock(page, {
    rows: [{ id: 'first', startsAt: '2028-01-03T22:00:00Z', patientName: 'River Demo' }],
  });
  const first = page.getByRole('link', { name: /Next patient/ });
  await expect(first).toBeVisible();
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  await page.route('**/api/clinician/availability?from=2028-01-10', async (r) => {
    started.resolve();
    await gate.promise;
    await r.fulfill({
      json: [{ id: 'late', startsAt: '2028-01-10T22:00:00Z', patientName: 'Late Example' }],
    });
  });
  try {
    const grid = page.locator('.week-days');
    await button(page, 'Next week').click();
    await started.promise;
    await expect(grid.getByRole('heading').first()).toHaveText(/Mon,? 10 Jan/);
    await expect(first).toHaveCount(0);
    await page.getByRole('button', { name: /Week of Mon,? 3 Jan/ }).click();
    await expect(first).toContainText('River Demo');
    gate.resolve();
    await page.unrouteAll({ behavior: 'wait' });
    await expect(grid.getByRole('heading').first()).toHaveText(/Mon,? 3 Jan/);
    await expect(page.getByText(/Late Example/)).toHaveCount(0);
  } finally {
    gate.resolve();
  }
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

test('offers one practice alongside remote modes on a shared range', async ({ page }) => {
  const writes = await mock(page, { hybrid: true });
  await button(page, 'Add availability').click();
  await button(page, 'Video').click();
  await button(page, 'Phone').click();
  await expect(button(page, 'Publish 6 slots')).toBeDisabled();
  await button(page, 'Video').click();
  await button(page, 'Harbour').click();
  await button(page, 'Park').click();
  await expect(button(page, 'Harbour')).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Publish 6 slots').click();
  await expect(page.getByText('Availability published.')).toBeVisible();
  expect(writes[0][2].optionIds).toEqual(['v', 'Park']);
});
test('Waitlist holds never offer withdrawal or count as available', async ({ page }, info) => {
  const rows = [{ id: 'a', startsAt: '2028-01-02T23:00:00Z', held: true, patientName: null }];
  await mock(page, { rows });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByText('Waitlist hold').first()).toBeVisible();
    await expect(page.locator('.week-legend')).toContainText('0 available');
    await expect(page.locator('.week-legend')).toContainText('1 on hold');
    await expect(page.getByRole('button', { name: /Withdraw/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({ path: info.outputPath('held-' + width + '.png'), fullPage: true });
  }
});
