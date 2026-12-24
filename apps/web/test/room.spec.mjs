import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const patient = {
  id: 'patient',
  role: 'patient',
  name: 'River Demo',
  handle: 'p_river',
  clinic: 'north',
};
const doctor = {
  id: 'doctor',
  role: 'practitioner',
  name: 'Dr Mia Chen',
  handle: 'doctor',
  clinic: 'north',
  specialty: 'General practice',
  qualification: 'Demo GP',
};
const visit = {
  id: 'visit',
  clinic: 'north',
  doctorId: 'doctor',
  patientId: 'patient',
  status: 'scheduled',
  startsAt: '2099-01-04T01:00:00Z',
  version: 2,
};
async function mock(context) {
  const state = {
    phase: null,
    notes: '',
    writes: [],
    offline: false,
    lost: false,
    done: false,
    expired: false,
  };
  await context.route('**/api/**', async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    const who = req.headers()['x-careflow-portal'];
    expect(req.headers()['x-clinic']).toBe('north');
    const member = who === 'patient' ? patient : doctor;
    const send = (json, status = 200) => r.fulfill({ json, status });
    const path = url.pathname.split('/').pop();
    if (path === 'session' && state.expired) return send({}, 401);
    if (path === 'session')
      return send({ ...member, expiresAt: new Date(Date.now() + 900000).toISOString() });
    if (path === 'appointments') return send([visit]);
    if (path === 'practitioners') return send([doctor]);
    if (['slots', 'availability'].includes(path)) return send([]);
    if (path === 'visit')
      return send({ state: { status: state.done ? 'completed' : 'scheduled' } });
    if (path === 'chart') return send({ notes: state.notes });
    if (path === 'consultation-room') {
      if (state.expired) return send({}, 401);
      if (state.offline) return send({}, 503);
      return send(
        state.phase
          ? [
              {
                id: visit.id,
                arrivalId: 'latest',
                name: who === 'patient' ? doctor.name : patient.name,
                startsAt: visit.startsAt,
                arrivedAt: '2099-01-04T00:55:00Z',
                phase: state.phase,
              },
            ]
          : [],
      );
    }
    expect(req.method()).toBe('POST');
    state.writes.push(path);
    if (path === 'check-in') {
      expect(req.postDataJSON()).toEqual({ expectedVersion: 2 });
      state.phase = 'waiting';
      if (state.lost) return r.abort();
    } else if (path === 'call') {
      expect(req.postDataJSON()).toEqual({ arrivalId: 'latest' });
      state.phase = 'called';
    } else if (path === 'start') {
      expect(url.searchParams.get('arrivalId')).toBe('latest');
      state.phase = 'in_progress';
    } else if (path === 'notes') state.notes = req.postDataJSON().notes;
    else if (path === 'complete') {
      state.done = true;
      state.phase = null;
    } else throw Error(path);
    return send({}, 201);
  });
  return state;
}

test('an expired session clears the active chart and unsaved draft', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  await page.goto('/clinician?view=waiting');
  await page.getByLabel('Consultation notes').fill('Draft only');
  state.expired = true;
  await button(page, 'Refresh').click();
  await expect(button(page, 'Sign in')).toBeVisible();
  await expect(page.getByText(patient.name)).toHaveCount(0);
  await expect(page.getByLabel('Consultation notes')).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

async function inspect(page, info, name) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true });
}

test('both portals follow one visit and protect unsaved notes', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  const staff = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/patient');
  await button(page, 'Check in').press('Enter');
  await expect(page.getByText('You’re checked in')).toBeVisible();
  await inspect(page, info, 'waiting-patient');
  await staff.goto('/clinician');
  await staff.getByRole('link', { name: 'Waiting room' }).click();
  await expect(staff.getByText(patient.name)).toBeVisible();
  await inspect(staff, info, 'waiting-list');
  await button(staff, 'Call patient').click();
  await expect(page.getByText('Your clinician has called you')).toBeVisible({ timeout: 10000 });
  await button(staff, 'Start consultation').click();
  const notes = staff.getByLabel('Consultation notes');
  await notes.fill('Synthetic note');
  await staff.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(notes).toHaveValue('Synthetic note');
  await expect(button(staff, 'Complete consultation')).toBeDisabled();
  await button(staff, 'Save notes').click();
  await expect(staff.getByText('Notes saved')).toBeVisible();
  await inspect(staff, info, 'waiting-active');
  await staff.setViewportSize({ width: 320, height: 750 });
  await inspect(staff, info, 'waiting-compact');
  await button(staff, 'Complete consultation').click();
  await button(staff, 'Yes, complete consultation').click();
  await expect(staff.getByText('Waiting (0)')).toBeVisible();
  await expect(page.getByText('Consultation complete')).toBeVisible({ timeout: 10000 });
  expect(state.writes).toEqual(['check-in', 'call', 'start', 'notes', 'complete']);
});

test('uncertain check-in and interrupted reads never replay a write or imply completion', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.lost = true;
  await page.goto('/patient');
  await button(page, 'Check in').click();
  await expect(page.getByText(/Check-in could not be confirmed/)).toBeVisible();
  await page.getByRole('link', { name: 'Waiting room' }).click();
  await expect(page.getByText('You’re checked in')).toBeVisible();
  state.offline = true;
  await button(page, 'Refresh').click();
  await expect(button(page, 'Leave waiting room')).toBeDisabled();
  state.offline = false;
  state.phase = null;
  await button(page, 'Refresh').click();
  await expect(page.getByText(/Your check-in has ended/)).toBeVisible();
  await expect(page.getByText('Consultation complete')).toHaveCount(0);
  expect(state.writes).toEqual(['check-in']);
});
