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
    expect(req.headers()['x-clinic']).toBe('north');
    if (url.pathname === '/api/auth/session')
      return reply({ ...patient, expiresAt: new Date(Date.now() + 900000).toISOString() });
    if (url.pathname === '/api/practitioners') return reply(team);
    if (url.pathname === '/api/slots') {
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
    expect(req.postDataJSON()).toEqual({ slotId: 'time0', patientId: 'person' });
    if (mode === 'conflict') {
      slots = times.slice(1);
      return reply({}, 409);
    }
    appointments = [
      {
        ...times[0],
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
  await button(page, 'Select earliest').click();
  await button(page, 'Review change').press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('time').first()).toHaveAttribute('datetime', times[0].startsAt);
  await expect(dialog.locator('time').last()).toHaveAttribute('datetime', later.startsAt);
}

test('mobile patient reviews both times, keeps the original or moves it once', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const writes = await mock(page, 'normal', doctors, [...times, later]);
  await page.goto(booking);
  await confirm(page);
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
  await expect(first(page)).toBeEnabled();
  expect(writes).toEqual(['/api/appointments', movePath]);
});

for (const mode of ['move-lost', 'move-conflict']) {
  test(mode + ' reconciles the schedule without cancel or replay', async ({ page }) => {
    const writes = await mock(page, mode, doctors, [...times, later]);
    await page.goto(booking);
    await confirm(page);
    await reviewChange(page);
    await button(page, 'Confirm reschedule').click();
    await expect(
      page.getByText(
        mode === 'move-lost' ? /could not confirm the change/ : /new time has changed/,
      ),
    ).toBeVisible();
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
  await button(page, 'Reschedule').click();
  await expect(page.getByText(/Your appointment is still booked/)).toBeVisible();
  await expect(button(page, 'Cancel appointment')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('reschedule-empty.png'), fullPage: true });
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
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
  await page.getByRole('link', { name: 'Book or manage appointments' }).click();
  await expect(page).toHaveURL(booking);
  await first(page).waitFor();
  await page.screenshot({ path: info.outputPath('appointments.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await first(page).press('Space');
  await button(page, 'Review booking').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Dr Lee');
  await page.keyboard.press('Escape');
  expect(writes).toEqual([]);
  await button(page, 'Review booking').click();
  await button(page, 'Confirm booking').click();
  await expect(page.getByText('Appointment booked.')).toBeVisible();
  await expect(page.getByRole('button', { name: /already booked/ })).toBeDisabled();
  await page.reload();
  await button(page, 'Cancel appointment').click();
  await button(page, 'Keep appointment').click();
  await button(page, 'Cancel appointment').click();
  await button(page, 'Yes, cancel appointment').click();
  await expect(first(page)).toBeEnabled();
  await expect(page.getByText('No scheduled appointments.')).toBeVisible();
  expect(writes).toEqual(['/api/appointments', '/api/appointments/visit/cancel']);
});
test('a competing booking invalidates the selection and reloads filtered availability', async ({
  page,
}) => {
  const writes = await mock(page, 'conflict');
  await page.goto(booking);
  await first(page).click();
  await page.getByRole('radio', { name: /Dr Hill/ }).click();
  await expect(first(page)).toHaveCount(0);
  await expect(button(page, 'Review booking')).toBeDisabled();
  await page.getByRole('radio', { name: /Dr Lee/ }).click();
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
  const any = page.getByRole('radio', { name: /Any available clinician/ });
  await expect(any).toBeChecked();
  await expect(page.getByRole('radio')).toHaveCount(4);
  await expect(page.getByRole('radio', { name: /Dr Isla Bennett.*French/ })).toBeVisible();
  const portraits = page.locator('.clinician-avatar img');
  await expect(portraits).toHaveCount(3);
  for (const portrait of await portraits.all())
    await portrait.evaluate((image) => image.decode());
  await page.screenshot({ path: info.outputPath('clinicians.png'), fullPage: true });
  await button(page, 'Select earliest').click();
  await expect(
    page.getByRole('button', { name: /11:00 am .*Dr Arjun Patel/i }),
  ).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Review booking').click();
  await expect(page.getByRole('dialog')).toContainText('Dr Arjun Patel');
  await button(page, 'Change selection').click();
  await expect(button(page, 'Review booking')).toBeFocused();
  await any.focus();
  for (const { name } of team) {
    const radio = page.getByRole('radio', { name: new RegExp(name) });
    await page.keyboard.down('ArrowRight');
    await expect(radio).toBeChecked();
    await page.keyboard.up('ArrowRight');
    await expect(page.locator('.opening-times button')).toHaveCount(1);
    await expect(page.locator('.opening-times button')).toContainText(name);
    await expect(radio).toBeFocused();
    await expect(button(page, 'Review booking')).toBeDisabled();
  }
  await any.click();
  await expect(page.locator('.opening-times button')).toHaveCount(3);
  await page.setViewportSize({ width: 375, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: info.outputPath('clinicians-mobile.png'), fullPage: true });
  expect(writes).toHaveLength(0);
});
test('lost booking response refreshes the patient schedule without repeating the POST', async ({
  page,
}) => {
  const writes = await mock(page, 'lost');
  await page.goto(booking);
  await confirm(page);
  await expect(page.getByText(/could not confirm the change/)).toBeVisible();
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
  await expect(button(page, 'Review booking')).toBeDisabled();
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
