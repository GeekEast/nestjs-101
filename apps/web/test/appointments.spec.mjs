import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const patient = {
  id: 'person',
  role: 'patient',
  clinic: 'north',
  name: 'River Demo',
  handle: 'p_river',
};
const doctors = ['Dr Lee', 'Dr Hill'].map((name, i) => ({
  name,
  id: 'doc' + i,
  clinic: 'north',
  role: 'practitioner',
  specialty: 'General practice',
  qualification: 'Demo GP',
}));
const times = doctors.map((d, i) => ({
  id: 'time' + i,
  doctorId: d.id,
  clinic: 'north',
  startsAt: '2099-01-01T00:00:00.000Z',
}));
const portal = '/patient?clinic=north';
const booking = portal + '&view=appointments';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const first = (page) => page.getByRole('button', { name: /11:00 am .*Dr Lee/i });
const later = { ...times[0], id: 'later', startsAt: '2099-01-02T03:00:00.000Z' };
const movePath = '/api/appointments/visit/reschedule';

async function mock(page, mode = 'normal', team = doctors, openings = times) {
  const writes = [];
  let appointments = [];
  let slots = openings;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const reply = (json, status = 200) => route.fulfill({ json, status });
    if (new URL(req.url()).pathname !== '/api/auth/session')
      expect(req.headers()['x-clinic']).toBe('north');
    else if (req.method() === 'POST') expect(req.headers()['x-clinic']).toBeUndefined();
    if (url.pathname === '/api/auth/session')
      return reply({ ...patient, expiresAt: new Date(Date.now() + 900000).toISOString() });
    if (url.pathname === '/api/care-catalogue')
      return mode === 'hybrid'
        ? reply({
            organization: { id: 'north' },
            services: [
              {
                id: 'general',
                name: 'General consultation',
                durationMinutes: 30,
                feeCents: 8000,
                options: [
                  { mode: 'video', id: 'video', quote: 'v' },
                  { mode: 'phone', id: 'phone', quote: 'p' },
                  ...['Harbour', 'Park'].map((name) => ({
                    id: name,
                    quote: 'quote-' + name,
                    mode: 'in_person',
                    location: { name, address: name + ' Street' },
                  })),
                ],
              },
            ],
          })
        : reply({}, 404);
    if (url.pathname === '/api/practices')
      return reply([
        {
          optionId: 'Harbour',
          latitude: -33.86,
          longitude: 151.21,
          locality: 'Sydney NSW 2000',
          nextAt: null,
          lastVisit: null,
        },
        {
          optionId: 'Park',
          latitude: -33.796,
          longitude: 151.184,
          locality: 'Chatswood NSW 2067',
          nextAt: times[0].startsAt,
          lastVisit: '2023-05-01T05:00:00Z',
        },
      ]);
    if (url.pathname === '/api/follow-ups') return reply([]);
    if (url.pathname === '/api/visits') return reply([]);
    if (url.pathname === '/api/practitioners') return reply(team);
    if (url.pathname === '/api/slots') {
      if (mode === 'hybrid' && url.searchParams.get('optionId') !== 'Park') return reply([]);
      const id = url.searchParams.get('doctorId');
      return reply(
        slots.filter(
          (s) => (!id || s.doctorId === id) && !appointments.some((v) => v.slotId === s.id),
        ),
      );
    }
    if (req.method() === 'GET') {
      expect(url.pathname).toBe('/api/appointments');
      expect(url.searchParams.get('status')).toBe('scheduled');
      return reply(appointments);
    }
    writes.push(url.pathname);
    expect(req.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    if (url.pathname === movePath) expect(req.headers()['if-match']).toBe('"visit:1"');
    if (url.pathname.endsWith('/cancel'))
      expect(req.headers()['if-match']).toBe('"visit:' + appointments[0].version + '"');
    if (url.pathname === movePath) {
      expect(req.method()).toBe('POST');
      expect(req.postDataJSON()).toEqual({ slotId: later.id, expectedVersion: 1 });
      if (mode === 'move-conflict') {
        slots = times;
        return reply({ code: 'occupied' }, 409);
      }
      appointments[0] = {
        ...appointments[0],
        slotId: later.id,
        startsAt: later.startsAt,
        version: 2,
      };
      if (mode === 'move-lost') return route.abort();
      return reply(appointments[0], 201);
    }
    if (url.pathname === '/api/appointments/visit/cancel') {
      const previous = appointments[0];
      appointments = [];
      return reply({ ...previous, status: 'cancelled' }, 201);
    }
    expect(url.pathname).toBe('/api/appointments');
    expect(req.postDataJSON()).toEqual({
      slotId: 'time0',
      patientId: 'person',
      ...(mode === 'hybrid' ? { optionId: 'Park', quote: 'quote-Park' } : {}),
    });
    if (mode === 'conflict') {
      slots = times.slice(1);
      return reply({}, 409);
    }
    appointments = [
      {
        ...times[0],
        ...(mode === 'hybrid'
          ? {
              terms: {
                optionId: 'Park',
                mode: 'in_person',
                serviceName: 'General consultation',
                cents: 8000,
                location: { name: 'Park', address: 'Park Street' },
              },
            }
          : {}),
        id: 'visit',
        slotId: 'time0',
        patientId: patient.id,
        status: 'scheduled',
        version: 1,
      },
    ];
    if (mode === 'lost') return route.abort();
    return reply(appointments[0], 201);
  });
  return writes;
}
async function confirm(page) {
  await first(page).click();
  await button(page, 'Review booking').click();
  await button(page, 'Confirm booking').click();
}

async function reviewChange(page) {
  await button(page, 'Reschedule').click();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.locator('.opening-times button')).toHaveCount(1);
  await expect(page.locator('.opening-times button')).toContainText('Dr Lee');
  await expect(button(page, 'Refresh')).toHaveCSS('white-space', 'nowrap');
  await page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ }).click();
  await button(page, 'Review change').press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('time').first()).toHaveAttribute('datetime', times[0].startsAt);
  await expect(dialog.locator('time').last()).toHaveAttribute('datetime', later.startsAt);
}

test('refresh keeps openings in place but rechecks the selection before booking', async ({
  page,
}) => {
  const writes = await mock(page);
  await page.goto(booking);
  await first(page).click();
  const gate = Promise.withResolvers();
  await page.route('**/api/slots?*', async (route) => {
    await gate.promise;
    return route.fulfill({ json: [] });
  });
  try {
    await button(page, 'Refresh').click();
    await expect(first(page)).toBeVisible();
    await expect(first(page)).toBeDisabled();
    await expect(button(page, 'Review booking')).toBeDisabled();
    gate.resolve();
    await expect(page.getByText('No available times', { exact: true })).toBeVisible();
    await expect(first(page)).toHaveCount(0);
    await expect(button(page, 'Review booking')).toBeDisabled();
    expect(writes).toEqual([]);
  } finally {
    gate.resolve();
  }
});

test('mobile patient reviews both times, keeps the original or moves it once', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const writes = await mock(page, 'normal', doctors, [...times, later]);
  await page.goto(booking);
  await confirm(page);
  await button(page, 'View my visits').click();
  await reviewChange(page);
  await page.screenshot({ path: info.outputPath('reschedule-review.png') });
  await page.keyboard.press('Escape');
  await expect(button(page, 'Review change')).toBeFocused();
  await button(page, 'Keep current time').click();
  await expect(page.locator('.scheduled-visit time')).toHaveAttribute(
    'datetime',
    times[0].startsAt,
  );
  expect(writes).toEqual(['/api/appointments']);
  await reviewChange(page);
  await button(page, 'Confirm reschedule').click();
  await expect(page.getByText('Appointment rescheduled.')).toBeVisible();
  await page.reload();
  await expect(page.locator('.scheduled-visit time')).toHaveAttribute(
    'datetime',
    later.startsAt,
  );
  await page.getByRole('link', { name: 'Book another visit' }).click();
  await expect(first(page)).toBeEnabled();
  expect(writes).toEqual(['/api/appointments', movePath]);
});

for (const mode of ['move-lost', 'move-conflict']) {
  test(mode + ' reconciles the schedule without cancel or replay', async ({ page }) => {
    const writes = await mock(page, mode, doctors, [...times, later]);
    await page.goto(booking);
    await confirm(page);
    await button(page, 'View my visits').click();
    await reviewChange(page);
    await button(page, 'Confirm reschedule').click();
    await expect(
      page.getByText(mode === 'move-lost' ? /Appointment rescheduled/ : /new time has changed/),
    ).toBeVisible();
    if (mode === 'move-lost') await button(page, 'View my visits').click();
    await expect(page.locator('.scheduled-visit time')).toHaveAttribute(
      'datetime',
      mode === 'move-lost' ? later.startsAt : times[0].startsAt,
    );
    expect(writes).toEqual(['/api/appointments', movePath]);
  });
}

test('no alternatives keeps the current visit and a refresh detects an edit in another tab', async ({
  page,
}, info) => {
  const writes = await mock(page);
  await page.goto(booking);
  await confirm(page);
  await button(page, 'View my visits').click();
  await button(page, 'Reschedule').click();
  await expect(page.getByText(/Your appointment is still booked/)).toBeVisible();
  await expect(button(page, 'Cancel appointment')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('reschedule-empty.png'), fullPage: true });
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  await page.route('**/api/appointments?*', (route) =>
    route.fulfill({
      json: [
        {
          ...later,
          id: 'visit',
          slotId: later.id,
          version: 2,
          patientId: patient.id,
          status: 'scheduled',
        },
      ],
    }),
  );
  await button(page, 'Refresh').click();
  await expect(page.getByText(/Check the latest time/)).toBeVisible();
  await expect(page.locator('.scheduled-visit time')).toHaveAttribute(
    'datetime',
    later.startsAt,
  );
  await expect(button(page, 'Reschedule')).toBeEnabled();
  expect(writes).toEqual(['/api/appointments']);
});

test('patient books, restores a scheduled visit and releases the time on mobile', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const writes = await mock(page);
  await page.goto(portal);
  await expect(page.getByRole('heading', { name: 'Book a visit' })).toBeVisible();
  await first(page).waitFor();
  await page.screenshot({ path: info.outputPath('appointments.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  await first(page).press('Space');
  await button(page, 'Review booking').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Dr Lee');
  await page.keyboard.press('Escape');
  expect(writes).toEqual([]);
  await button(page, 'Review booking').click();
  await button(page, 'Confirm booking').click();
  await expect(page.getByText('Appointment booked.')).toBeVisible();
  await expect(page.locator('.visit-receipt')).toContainText('Dr Lee');
  await page.screenshot({ path: info.outputPath('booking-confirmed.png') });
  await button(page, 'View my visits').click();
  await expect(button(page, 'Reschedule')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('heading', { name: 'Next appointment' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Book another visit' })).toBeVisible();
  await expect(page.locator('.scheduled-visit')).toContainText('General practice');
  await page.screenshot({ path: info.outputPath('patient-booked.png') });
  await page.getByRole('link', { name: 'Book another visit' }).click();
  await expect(page.getByRole('button', { name: /already booked/ })).toBeDisabled();
  await page.getByRole('link', { name: 'My visits' }).click();
  await page.reload();
  await button(page, 'Cancel appointment').click();
  await button(page, 'Keep appointment').click();
  await button(page, 'Cancel appointment').click();
  await button(page, 'Yes, cancel appointment').click();
  await expect(page.getByText('No scheduled appointments.')).toBeVisible();
  await page.getByRole('link', { name: 'Book another visit' }).click();
  await expect(first(page)).toBeEnabled();
  expect(writes).toEqual(['/api/appointments', '/api/appointments/visit/cancel']);
});
test('a competing booking invalidates the selection and reloads filtered availability', async ({
  page,
}) => {
  const writes = await mock(page, 'conflict');
  await page.goto(booking);
  await first(page).click();
  await button(page, 'By clinician').click();
  await page.locator('.doctor-row').filter({ hasText: 'Dr Hill' }).click();
  await expect(page.locator('.chosen-clinician')).toContainText('Dr Hill');
  await expect(first(page)).toHaveCount(0);
  await expect(button(page, 'Review booking')).toHaveCount(0);
  await button(page, 'Change clinician').click();
  await page.locator('.doctor-row').filter({ hasText: 'Dr Lee' }).click();
  await confirm(page);
  await expect(page.getByText(/no longer available/)).toBeVisible();
  await expect(page.getByText('No available times')).toBeVisible();
  expect(writes).toHaveLength(1);
});

test('clinician cards keep keyboard focus and earliest selection identifies the actual slot', async ({
  page,
}, info) => {
  const team = ['Dr Mia Chen', 'Dr Arjun Patel', 'Dr Isla Bennett'].map((name, i) => ({
    ...doctors[0],
    name,
    id: 'doc' + i,
    handle: ['doctor', 'second', 'third'][i],
    qualification: 'MBBS, FRACGP',
    languages: ['English', ['Mandarin', 'Hindi', 'French'][i]],
  }));
  const slots = [1, 2, 0].map((i, index) => ({
    ...times[0],
    id: 'time' + i,
    doctorId: 'doc' + i,
    startsAt: new Date(Date.parse(times[0].startsAt) + index * 1800000).toISOString(),
  }));
  const writes = await mock(page, 'normal', team, slots);
  await page.goto(booking);
  await button(page, 'By clinician').click();
  await expect(page.locator('.doctor-row')).toHaveCount(3);
  await expect(
    page.locator('.doctor-row').filter({ hasText: 'Dr Isla Bennett' }),
  ).toContainText('French');
  const portraits = page.locator('.clinician-options .clinician-avatar img');
  await expect(portraits).toHaveCount(3);
  for (const portrait of await portraits.all())
    await portrait.evaluate((image) => image.decode());
  // Keep the portrait on a whole pixel independently of platform font metrics above it.
  const portrait = page
    .locator('.doctor-row')
    .filter({ hasText: 'Dr Arjun Patel' })
    .locator('.clinician-avatar');
  await portrait.evaluate((el) =>
    Object.assign(el.style, { position: 'fixed', top: '0px', left: '0px', zIndex: '30' }),
  );
  await expect(portrait).toHaveScreenshot('next-clinician.png', { maxDiffPixelRatio: 0.01 });
  await portrait.evaluate((el) => el.removeAttribute('style'));
  await page.screenshot({ path: info.outputPath('clinicians.png'), fullPage: true });
  await button(page, 'By time').click();
  await page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ }).click();
  await expect(
    page.getByRole('button', { name: /11:00 am .*Dr Arjun Patel/i }),
  ).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Review booking').click();
  await expect(page.getByRole('dialog')).toContainText('Dr Arjun Patel');
  await button(page, 'Change selection').click();
  await expect(button(page, 'Review booking')).toBeFocused();
  await button(page, 'By clinician').click();
  for (const { name } of team) {
    const row = page.locator('.doctor-row').filter({ hasText: name });
    await expect(row).toBeEnabled();
    await row.press('Enter');
    await expect(page.locator('.opening-times button')).toHaveCount(1);
    await expect(page.locator('.opening-times button')).toContainText(name);
    await expect(button(page, 'Review booking')).toHaveCount(0);
    await button(page, 'Change clinician').press('Enter');
  }
  await button(page, 'By time').click();
  await expect(page.locator('.opening-times button')).toHaveCount(3);
  await page.setViewportSize({ width: 375, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: info.outputPath('clinicians-mobile.png'), fullPage: true });
  expect(writes).toHaveLength(0);
});
test('a returning patient can compare openings without moving the booked visit', async ({
  page,
}, info) => {
  const team = ['Dr Mia Chen', 'Dr Arjun Patel', 'Dr Isla Bennett'].map((name, i) => ({
    ...doctors[0],
    name,
    id: 'doc' + i,
    handle: ['doctor', 'second', 'third'][i],
    qualification: 'MBBS, FRACGP',
    languages: ['English', ['Mandarin', 'Hindi', 'French'][i]],
  }));
  const openings = team.map((d, i) => ({
    ...later,
    id: 'free' + i,
    doctorId: d.id,
    startsAt: new Date(Date.parse(later.startsAt) + i * 1800000).toISOString(),
  }));
  const writes = await mock(page, 'normal', team, openings);
  await page.route('**/api/appointments?*', (route) =>
    route.fulfill({
      json: [
        {
          ...times[0],
          id: 'visit',
          slotId: 'time0',
          version: 1,
          patientId: patient.id,
          status: 'scheduled',
        },
      ],
    }),
  );
  await page.goto(portal);
  const next = page.getByRole('region', { name: 'Next appointment' });
  await expect(next).toContainText('Dr Mia Chen');

  await page.locator('.scheduled-visit img').evaluate((image) => image.decode());
  for (const width of [1366, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: info.outputPath('returning-' + width + '.png'),
      fullPage: true,
    });
  }
  await page.getByRole('link', { name: 'Book another visit' }).click();
  await button(page, 'By clinician').click();
  await expect(page.locator('.doctor-opening time')).toHaveCount(3);
  await page.locator('.doctor-row').filter({ hasText: 'Dr Arjun Patel' }).click();
  await expect(page.locator('.opening-times button')).toHaveCount(1);
  await page.getByRole('link', { name: 'My visits' }).click();
  await expect(next).toContainText('Dr Mia Chen');
  expect(writes).toEqual([]);
});
test('lost booking response refreshes the patient schedule without repeating the POST', async ({
  page,
}) => {
  const writes = await mock(page, 'lost');
  await page.goto(booking);
  await confirm(page);
  await expect(page.getByText(/Appointment booked/)).toBeVisible();
  await button(page, 'View my visits').click();
  await expect(button(page, 'Cancel appointment')).toBeVisible();
  expect(writes).toHaveLength(1);
});
test('reject another patient’s appointment and recover from a failed read', async ({
  page,
}) => {
  await mock(page);
  await page.route(
    '**/api/appointments?*',
    (route) =>
      route.fulfill({ json: [{ ...times[0], patientId: 'other', status: 'scheduled' }] }),
    { times: 1 },
  );
  await page.goto(booking);
  await expect(page.getByRole('alert')).toContainText('could not load');
  await expect(button(page, 'Cancel appointment')).toHaveCount(0);
  await button(page, 'Try again').click();
  await expect(first(page)).toBeEnabled();
});

test('later openings use the next offset and clear the previous selection', async ({
  page,
}) => {
  await mock(page);
  const offsets = [];
  await page.route('**/api/slots?*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
    offsets.push(offset);
    return route.fulfill({
      json: Array.from({ length: 25 - offset }, (_, i) => ({
        ...times[0],
        id: 'opening' + (offset + i),
        startsAt: new Date(
          Date.parse(times[0].startsAt) + (offset + i) * 1800000,
        ).toISOString(),
      })),
    });
  });
  await page.goto(booking);
  await first(page).click();
  await button(page, 'Later times').click();
  await expect(page.locator('.opening-times button')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ })).toBeEnabled();
  await button(page, 'Earlier times').click();
  await expect(page.locator('.opening-times button')).toHaveCount(24);
  expect(offsets).toEqual([0, 24, 0]);
});

test('expired session at confirmation returns to sign-in without replay', async ({ page }) => {
  await mock(page);
  await page.goto(booking);
  await first(page).waitFor();
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 401, json: {} }));
  let attempts = 0;
  await page.route('**/api/appointments', (route) => {
    attempts++;
    return route.fulfill({ status: 401, json: {} });
  });
  await confirm(page);
  await expect(button(page, 'Sign in')).toBeVisible();
  await expect(page.getByText(/your session has ended/i)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'My appointments' })).toHaveCount(0);
  expect(attempts).toBe(1);
});

test('mobile selection stays in reach, refreshes and restores the same review', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const slots = Array.from({ length: 15 }, (_, i) => ({
    ...times[0],
    id: 'time' + i,
    startsAt: new Date(Date.parse(times[0].startsAt) + i * 1800000).toISOString(),
  }));
  const writes = await mock(page, 'normal', doctors, slots);
  await page.goto(portal);
  await page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ }).press('Enter');
  const review = button(page, 'Review booking');
  await expect(review).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Tab');
  await expect(review).toBeFocused();
  await page.screenshot({ path: info.outputPath('booking-dock.png') });
  await review.press('Enter');
  await revisit(page);
  await expect(page.getByRole('dialog')).toContainText('Dr Lee');
  await page.keyboard.press('Escape');
  await expect(review).toBeFocused();
  await page.route('**/api/slots?*', (r) => r.fulfill({ json: slots.slice(1) }));
  await revisit(page);
  await expect(page.getByText(/selected time is no longer available/i)).toBeVisible();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ })).toBeEnabled();
  expect(writes).toEqual([]);
});

async function revisit(page) {
  const loaded = page.waitForResponse((r) => r.url().includes('/api/slots?'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await loaded;
}

test('a verified change of patient discards an open review', async ({ page }) => {
  const writes = await mock(page);
  await page.goto(portal);
  await first(page).click();
  await button(page, 'Review booking').click();
  await page.route('**/api/auth/session', (r) =>
    r.fulfill({
      json: {
        ...patient,
        id: 'other',
        name: 'Another patient',
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      },
    }),
  );
  await revisit(page);
  await expect(button(page, 'Open patient account for AP')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ })).toBeEnabled();
  await button(page, 'Open patient account for AP').click();
  await expect(page.getByRole('dialog').getByText('Another patient')).toBeVisible();
  expect(writes).toEqual([]);
});

test('recheck after a lost move only reads and does not claim a later edit', async ({
  page,
}) => {
  const writes = await mock(page, 'move-lost', doctors, [...times, later]);
  await page.goto(portal);
  await confirm(page);
  await button(page, 'View my visits').click();
  await reviewChange(page);
  await revisit(page);
  await expect(page.getByRole('dialog')).toContainText('Current time');
  await page.route('**/api/appointments?*', (r) =>
    r.fulfill({
      json: [
        {
          ...later,
          id: 'visit',
          slotId: later.id,
          patientId: patient.id,
          status: 'scheduled',
          version: 3,
        },
      ],
    }),
  );
  await page.route('**/api/appointments?*', (r) => r.abort(), { times: 1 });
  await button(page, 'Confirm reschedule').click();
  await button(page, 'Check again').click();
  await expect(page.getByText(/could not confirm/i)).toBeVisible();
  await expect(page.getByText('Appointment rescheduled.')).toHaveCount(0);
  await expect(page.locator('.scheduled-visit time')).toHaveAttribute(
    'datetime',
    later.startsAt,
  );
  expect(writes).toEqual(['/api/appointments', movePath]);
});

test('the last slot and its review stay visible at narrow widths', async ({ page }) => {
  const slots = Array.from({ length: 18 }, (_, i) => ({
    ...times[0],
    id: 'time' + i,
    startsAt: new Date(Date.parse(times[0].startsAt) + i * 1800000).toISOString(),
  }));
  await mock(page, 'normal', doctors, slots);
  await page.goto(portal);
  const last = page.locator('.opening-times button').last();
  for (const width of [320, 390, 1366]) {
    await page.setViewportSize({ width, height: 640 });
    await last.click();
    const review = button(page, 'Review booking');
    await expect(review).toBeInViewport({ ratio: 1 });
    await expect(last).toBeInViewport({ ratio: 1 });
    if (width < 801)
      expect((await last.boundingBox()).y + (await last.boundingBox()).height).toBeLessThan(
        (await review.boundingBox()).y,
      );
    await page.keyboard.press('Tab');
    await expect(review).toBeFocused();
    await last.click();
  }
});

test('an unsuccessful session recheck hides and discards the booking review', async ({
  page,
}) => {
  await mock(page);
  await page.goto(portal);
  await first(page).click();
  await button(page, 'Review booking').click();
  let resume;
  const waiting = new Promise((resolve) => {
    resume = resolve;
  });
  await page.route(
    '**/api/auth/session',
    async (r) => {
      await waiting;
      await r.fulfill({ status: 503, json: {} });
    },
    { times: 1 },
  );
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Checking your session')).toBeAttached();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/River Demo/)).toHaveCount(0);
  resume();
  await button(page, 'Try again').click();
  await expect(page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ })).toBeEnabled();
});

test('review and book the selected practice at the quoted fee on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mock(page, 'hybrid');
  await page.goto(booking);
  await expect(page.getByRole('radio', { name: 'Video' })).toBeChecked();
  await page.getByRole('radio', { name: 'In person' }).click();
  await button(page, 'Find a practice').click();
  await page.getByLabel('Suburb, postcode or practice').fill('2067');
  await button(page, 'Chatswood, NSW 2067').click();
  await page.getByLabel('Distance', { exact: true }).selectOption('5');
  await expect(page.locator('.practice-result')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toContainText('0.1 km');
  await page.locator('.practice-result').click();
  await page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ }).click();
  await button(page, 'Review booking').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Park Street');
  await expect(dialog).toContainText('$80.00 AUD');
  await button(page, 'Confirm booking').click();
  await expect(page.locator('.visit-receipt')).toContainText('Park Street');
  await button(page, 'View my visits').click();
  await expect(page.locator('.scheduled-visit')).toContainText('Park Street');
  await button(page, 'Reschedule').click();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByText('No available times')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    375,
  );
});

for (const width of [390, 1280]) {
  test(`visit type stays anchored while times refresh at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mock(page, 'hybrid');
    const slots = Array.from({ length: 18 }, (_, i) => ({
      ...times[0],
      id: 'slot' + i,
      startsAt: new Date(Date.parse(times[0].startsAt) + i * 1800000).toISOString(),
    }));
    await page.route('**/api/slots?*', (route) => route.fulfill({ json: slots }));
    await page.goto(booking);
    const modes = page.getByRole('radiogroup', { name: 'Consultation type' });
    const position = () =>
      modes.evaluate((el) => [el.getBoundingClientRect().top, window.scrollY]);
    await expect(
      page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ }),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => window.scrollTo(0, 150));
    const start = await position();
    expect(start[1]).toBe(150);
    for (const name of ['In person', 'Video']) {
      let release;
      const waiting = new Promise((resolve) => {
        release = resolve;
      });
      await page.route(
        '**/api/slots?*',
        async (route) => {
          await waiting;
          await route.fallback();
        },
        { times: 1 },
      );
      const request = page.waitForRequest('**/api/slots?*');
      const mode = modes.getByRole('radio', { name });
      await mode.click();
      await request;
      try {
        expect(await position()).toEqual(start);
        for (const target of [
          page.locator('button.first-opening'),
          page.locator('.opening-times button').first(),
        ]) {
          expect(
            await target.evaluate((el) => {
              el.focus({ preventScroll: true });
              return document.activeElement === el;
            }),
          ).toBe(false);
        }
      } finally {
        release();
      }
      await expect(mode).toBeChecked();
      await expect(
        page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ }),
      ).toBeEnabled();
      expect(await position()).toEqual(start);
    }
  });
}

test('device location is optional and sorting, distance and today filters stay local', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.860123, longitude: 151.210123 });
  const requests = [];
  page.on('request', (req) => requests.push(req.url() + (req.postData() ?? '')));
  await mock(page, 'hybrid');
  await page.goto(booking);
  await page.getByRole('radio', { name: 'In person' }).click();
  await button(page, 'Find a practice').click();
  const rows = page.locator('.practice-result');
  await expect(rows.first()).toContainText('Park');
  await expect(button(page, 'Use my current location')).toBeEnabled();
  await button(page, 'Use my current location').click();
  await expect(rows.first()).toContainText('Harbour');
  await expect(rows.first()).toContainText('No available times');
  await page.getByLabel('Sort by').selectOption('earliest');
  await expect(rows.first()).toContainText('Park');
  await page.getByLabel('Distance', { exact: true }).selectOption('10');
  await expect(rows).toHaveCount(2);
  await button(page, 'Available today').click();
  await expect(page.getByText('No matching practices')).toBeVisible();
  await button(page, 'Show all practices').click();
  await button(page, 'Last visited · Park').click();
  await expect(page.locator('.practice-choice')).toContainText('Park');
  expect(requests.join(' ')).not.toMatch(/33.860123|151.210123/);
});

test('location denial leaves keyboard suburb search and practice name search usable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: (_, error) => error() },
    });
  });
  await mock(page, 'hybrid');
  await page.goto(booking);
  await page.getByRole('radio', { name: 'In person' }).click();
  await button(page, 'Find a practice').click();
  const field = page.getByLabel('Suburb, postcode or practice');
  await expect(page.getByText(/Location unavailable/)).toHaveCount(0);
  await button(page, 'Use my current location').click();
  await expect(page.getByText(/Location unavailable/)).toBeVisible();
  await field.fill('chatswood');
  await button(page, 'Chatswood, NSW 2067').press('Enter');
  await button(page, 'Change').click();
  await field.fill('harbour');
  await expect(page.locator('.practice-result')).toHaveCount(1);
  await expect(page.locator('.practice-result')).toContainText('Harbour');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Find a practice')).toBeFocused();
});

test('old API still allows selecting a practice without guessing availability', async ({
  page,
}) => {
  await mock(page, 'hybrid');
  await page.route('**/api/practices?*', (r) => r.fulfill({ status: 404, json: {} }));
  await page.goto(booking);
  await page.getByRole('radio', { name: 'In person' }).click();
  await button(page, 'Find a practice').click();
  await expect(page.getByText(/Distances and live times are unavailable/)).toBeVisible();
  await page.locator('.practice-result').filter({ hasText: 'Park' }).click();
  await expect(page.getByRole('button', { name: /^Select earliest(?: · .+)?$/ })).toBeEnabled();
});
test('clinician search clears the prior choice and filters the Sydney week', async ({
  page,
}) => {
  const writes = await mock(page, 'normal', doctors, [...times, later]);
  await page.goto(booking);
  await first(page).click();
  await button(page, 'By clinician').click();
  await page.getByRole('searchbox').fill('Hill');
  await expect(button(page, 'Review booking')).toBeDisabled();
  await page.getByRole('button', { name: /Dr Hill.*(View times|Next available)/ }).click();
  await expect(page.locator('.opening-times button')).toHaveCount(1);
  await expect(page.locator('.opening-times button')).toContainText('Dr Hill');
  await page.getByRole('button', { name: /Fri 2 Jan/ }).click();
  await expect(page.getByText('No available times')).toBeVisible();
  await expect(page.getByRole('button', { name: /Earlier opening/ })).toBeVisible();
  await button(page, 'By time').click();
  await page.getByRole('button', { name: /Fri 2 Jan/ }).click();
  await expect(page.locator('.opening-times button')).toContainText('Dr Lee');
  expect(writes).toEqual([]);
});

test('booking stays readable across the sign-in and workspace breakpoints', async ({
  page,
}, info) => {
  await mock(page, 'hybrid');
  await page.route('**/api/slots?*', (route) => route.fulfill({ json: times }));
  await page.goto(portal + '&view=book');
  await expect(first(page)).toBeVisible();
  for (const width of [390, 430, 800, 801, 820, 821, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const calendar = await page.locator('.calendar-column').boundingBox();
    const summary = await page.locator('.booking-review').boundingBox();
    const tools = await page.locator('.schedule-options').boundingBox();
    // A zero horizontal overflow check alone misses vertical, letter-by-letter wrapping.
    expect(calendar.width, 'calendar at ' + width).toBeGreaterThanOrEqual(350);
    expect(tools.height).toBeLessThan(65);
    if (width === 390 || width === 820) {
      // The illustration scales with the page. Keep platform-specific text out of pixel baselines.
      await expect(page.locator('.patient-intro .harbour')).toHaveScreenshot(
        'patient-harbour-' + width + '.png',
        { maxDiffPixelRatio: 0.01 },
      );
    }
    if (width <= 800) {
      const nav = page.getByRole('navigation', { name: 'Patient portal' });
      const dock = await nav.boundingBox();
      const links = nav.getByRole('link');
      await expect(links).toHaveCount(4);
      for (const tab of await links.all()) {
        const icon = await tab.locator('svg').boundingBox();
        expect(icon.y - dock.y).toBeGreaterThanOrEqual(8);
        expect((await tab.boundingBox()).height).toBeGreaterThanOrEqual(44);
      }
      expect(summary.y + summary.height).toBeCloseTo(dock.y, 0);
    } else {
      expect(summary.x).toBeGreaterThanOrEqual(calendar.x + calendar.width);
    }
    await page.screenshot({ path: info.outputPath('booking-layout-' + width + '.png') });
  }
});

for (const status of [404, 403, 500]) {
  test('notification feed compatibility on HTTP ' + status, async ({ page }) => {
    await mock(page);
    await page.route('**/api/auth/session', (route) =>
      route.fulfill({
        json: {
          ...patient,
          notifications: true,
          expiresAt: new Date(Date.now() + 900000).toISOString(),
        },
      }),
    );
    let reads = 0;
    await page.route('**/api/notifications/inbox?*', (route) => route.fulfill({ status }));
    await page.route('**/api/notifications?*', (route) => {
      reads++;
      return route.fulfill({
        json: {
          preferences: { revision: 1, email: false, reminders: false },
          unread: 0,
          total: 0,
          items: [],
        },
      });
    });
    await page.goto(portal + '&view=notifications');
    if (status === 404) await expect(page.getByText('No notifications yet')).toBeVisible();
    else await expect(page.getByText(/Could not refresh notifications/)).toBeVisible();
    expect(reads > 0).toBe(status === 404);
  });
}
test('the booking review follows the inbox setting across phone and desktop', async ({
  page,
}, info) => {
  const writes = await mock(page, 'hybrid');
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({
      json: {
        ...patient,
        notifications: true,
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      },
    }),
  );
  await page.route('**/api/slots?*', (route) => route.fulfill({ json: [...times, later] }));
  await page.route('**/api/notifications/inbox?*', (route) =>
    route.fulfill({
      json: {
        preferences: { revision: 1, email: false, reminders: false },
        unread: 1,
        total: 1,
        items: [
          {
            id: 'notice',
            kind: 'booked',
            startsAt: later.startsAt,
            createdAt: times[0].startsAt,
            email: 'off',
            read: false,
          },
        ],
      },
    }),
  );
  await page.goto(portal + '&view=book');
  const bell = page.getByRole('link', { name: 'Notifications, 1 unread' });
  await expect(bell).toBeVisible();
  await first(page).click();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(first(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Review booking')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('patient-hybrid-' + width + '.png') });
  }
  await button(page, 'Review booking').click();
  await expect(page.getByRole('dialog')).toContainText('Appointment reminders are off.');
  await button(page, 'Change selection').click();
  await bell.click();
  await expect(page.getByRole('heading', { name: 'Appointment confirmed' })).toBeVisible();
  await page.getByRole('link', { name: 'Book a visit' }).click();
  await expect(first(page)).toHaveAttribute('aria-pressed', 'false');
  expect(writes).toEqual([]);
});
for (const width of [390, 1440]) {
  test('Waitlist preferences and reviewed offer at ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await mock(page, 'hybrid');
    await page.route('**/api/auth/session', (r) =>
      r.fulfill({
        json: {
          ...patient,
          waitlist: true,
          expiresAt: new Date(Date.now() + 900000).toISOString(),
        },
      }),
    );
    let entries = [];
    const terms = {
      mode: 'video',
      serviceName: 'General consultation',
      cents: 8000,
      durationMinutes: 30,
    };
    let decisions = 0;
    await page.route('**/api/waitlist**', async (r) => {
      const request = r.request();
      if (request.method() === 'GET') return r.fulfill({ json: { entries } });
      if (request.url().endsWith('/accept')) {
        expect(request.postDataJSON()).toEqual({
          slotId: 'available',
          optionId: 'video',
          quote: 'updated',
        });
        decisions++;
        entries = [];
      } else {
        expect(request.postDataJSON()).toEqual({
          optionId: 'video',
          days: 7,
          period: 'morning',
        });
        entries = [
          {
            ...request.postDataJSON(),
            id: 'w',
            terms,
            state: 'waiting',
            through: '2099-01-07',
          },
        ];
      }
      return r.fulfill({ status: 204 });
    });
    await page.goto(booking);
    await button(page, 'Join waitlist').click();
    await page.getByLabel('Time of day (Sydney)').selectOption('morning');
    await page.getByLabel('Look for openings').selectOption('7');
    await button(page, 'Confirm preferences').click();
    await expect(button(page, 'Manage waitlist')).toBeVisible();
    entries[0] = {
      ...entries[0],
      state: 'offered',
      startsAt: times[0].startsAt,
      deadline: new Date(Date.now() + 600000).toISOString(),
      slotId: 'available',
      quote: 'updated',
      doctor: 'Dr Lee',
      terms: { ...terms, cents: 9100 },
    };
    await page.reload();
    await button(page, 'Review offer').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Confirm by');
    await expect(dialog).toContainText('Dr Lee');
    await expect(dialog).toContainText('$91.00');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({ path: info.outputPath('offer-' + width + '.png') });
    await page.getByRole('button', { name: /Confirm visit/ }).click();
    await expect(page).toHaveURL(/view=visits/);
    expect(decisions).toBe(1);
  });
}
