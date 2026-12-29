import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const portal = '/patient';
const person = {
  name: 'River Demo',
  handle: 'p_river',
  clinic: 'south',
  role: 'patient',
  id: '00000000-0000-4000-8000-000000000001',
};
const password = 'sample-only-value';
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function credentials(page) {
  await page.getByLabel('Clinic').selectOption('south');
  await page.getByLabel('Patient username').fill(person.handle);
  await page.getByLabel('Password', { exact: true }).fill(password);
}

async function session(page, clinic = 'south') {
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({
      json: { ...person, clinic, expiresAt: new Date(Date.now() + 900000).toISOString() },
    }),
  );
}

async function accessibility(page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
}

test('mobile signup, patient session restoration, logout failure and retry', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const log = [];
  let active = false;
  let failedOnce = false;
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const clinic = request.headers()['x-clinic'];
    const path = new URL(request.url()).pathname;
    if (path === '/api/care-catalogue') return route.fulfill({ status: 404, json: {} });
    if (['/api/appointments', '/api/practitioners', '/api/slots'].includes(path)) {
      expect(active).toBe(true);
      expect(clinic).toBe('south');
      return route.fulfill({ json: [] });
    }
    log.push([request.method(), path, clinic]);
    if (request.method() === 'GET') {
      if (!active) return route.fulfill({ status: 401, json: {} });
      return route.fulfill({
        json: { ...person, expiresAt: new Date(Date.now() + 900000).toISOString() },
      });
    }
    if (request.method() === 'DELETE') {
      if (!failedOnce) {
        failedOnce = true;
        return route.abort();
      }
      active = false;
      return route.fulfill({ status: 204 });
    }
    const registration = path === '/api/patients';
    expect(request.postDataJSON()).toEqual({
      handle: person.handle,
      password,
      ...(registration ? { name: person.name } : {}),
    });
    active = !registration;
    return route.fulfill({ status: 201, json: person });
  });
  await page.goto(portal);
  await button(page, 'Create account').click();
  await page.screenshot({ path: info.outputPath('registration.png'), fullPage: true });
  await accessibility(page);
  await button(page, 'Create account').click();
  await expect(page.getByLabel('Display name')).toBeFocused();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAccessibleDescription(
    'Use at least 12 characters.',
  );
  expect(log.length).toBe(1);
  await page.getByLabel('Display name').fill(person.name);
  await credentials(page);
  await button(page, 'Create account').click();
  await expect(page.getByRole('heading', { name: 'Book a visit' })).toBeVisible();
  await button(page, 'Open patient account for RD').click();
  await expect(page.getByRole('dialog').getByText(person.name)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL('/patient?clinic=south');
  await page.reload();
  await expect(page.getByText('South clinic')).toBeVisible();
  expect(log).toEqual([
    ['GET', '/api/auth/session', 'north'],
    ['POST', '/api/patients', 'south'],
    ['POST', '/api/auth/session', 'south'],
    ['GET', '/api/auth/session', 'south'],
    ['GET', '/api/auth/session', 'south'],
  ]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([
    0, 0,
  ]);
  await button(page, 'Open patient account for RD').click();
  await button(page, 'Sign out').click();
  await expect(page.getByRole('alert')).toContainText('Sign-out could not be confirmed');
  await expect(page.getByText(person.handle)).toHaveCount(0);
  await button(page, 'Sign out').click();
  await expect(page.getByText('You have signed out.')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Sign in')).toBeVisible();
});

test('a conflict or lost sign-in response never replays account creation', async ({
  page,
}, info) => {
  let registrations = 0;
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 401, json: {} }));
  await page.route('**/api/patients', (route) =>
    route.fulfill({ status: ++registrations === 1 ? 409 : 201, json: {} }),
  );
  await page.goto(portal);
  await expect(button(page, 'Sign in')).toBeVisible();
  await page.screenshot({ path: info.outputPath('sign-in.png') });
  await accessibility(page);
  await credentials(page);
  await button(page, 'Show password').click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('alert')).toContainText('Check your clinic');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute(
    'type',
    'password',
  );
  await button(page, 'Create account').click();
  await page.getByLabel('Display name').fill(person.name);
  await credentials(page);
  await button(page, 'Create account').click();
  await expect(page.getByRole('alert')).toContainText('username is taken');
  await page.route('**/api/auth/session', (route) => route.abort());
  await button(page, 'Create account').click();
  await expect(page.getByRole('alert')).toContainText('Account created');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByLabel('Patient username')).toHaveValue(person.handle);
  expect(registrations).toBe(2);
});

test('clinic mismatch and staff sessions never render a patient account', async ({ page }) => {
  await page.route('**/api/auth/session', (route) =>
    route.request().headers()['x-clinic'] === 'north'
      ? route.fulfill({ status: 403, json: {} })
      : route.fulfill({
          json: {
            ...person,
            role: 'admin',
            expiresAt: new Date(Date.now() + 900000).toISOString(),
          },
        }),
  );
  await page.goto(portal);
  await button(page, 'Switch clinic').click();
  await expect(page.getByText(/staff session/)).toBeVisible();
  await expect(page.getByText(person.handle)).toHaveCount(0);
});

test('recheck on expiration removes stale identity, with recovery after an outage', async ({
  page,
}) => {
  await page.clock.install();
  await session(page, 'north');
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 503, json: {} }), {
    times: 1,
  });
  await page.goto(portal);
  await button(page, 'Try again').click();
  await button(page, 'Open patient account for RD').click();
  await expect(page.getByText(person.handle)).toBeVisible();
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 401, json: {} }));
  await page.clock.fastForward(901000);
  await expect(page.getByText(/session has ended/)).toBeVisible();
  await expect(page.getByText(person.handle)).toHaveCount(0);
});

test('another tab signs out without passing patient details between tabs', async ({
  page,
  context,
}) => {
  let signedIn = true;
  await context.route('**/api/**', (route) => route.fulfill({ status: 503, json: {} }));
  await context.route('**/api/auth/session', (route) => {
    if (route.request().method() === 'DELETE') {
      signedIn = false;
      return route.fulfill({ status: 204 });
    }
    return signedIn
      ? route.fulfill({
          json: { ...person, expiresAt: new Date(Date.now() + 900000).toISOString() },
        })
      : route.fulfill({ status: 401, json: {} });
  });
  await page.goto(portal + '?clinic=south');
  await button(page, 'Open patient account for RD').click();
  await expect(page.getByText(person.handle)).toBeVisible();
  const peer = await context.newPage();
  await peer.goto(portal + '?clinic=south');
  await button(peer, 'Open patient account for RD').click();
  await button(peer, 'Sign out').click();
  await expect(button(page, 'Sign in')).toBeVisible();
  await expect(page.getByText(person.handle)).toHaveCount(0);
});
for (const width of [390, 1366]) {
  test(
    'OIDC uses the chosen clinic and hides local credentials at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 860 });
      await page.route('**/api/auth/session', (route) =>
        route.fulfill({ status: 401, headers: { 'X-CareFlow-Sign-In': 'oidc' }, json: {} }),
      );
      await page.route('**/api/auth/oidc/start', (route) => {
        expect(route.request().headers()['x-clinic']).toBe('south');
        expect(route.request().headers()['x-careflow-portal']).toBe('patient');
        return route.fulfill({ status: 502, json: {} });
      });
      await page.goto(portal);
      await page.getByLabel('Clinic').selectOption('south');
      await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
      await button(page, 'Continue with Auth0').click();
      await expect(page.getByText('Unable to start sign-in. Try again.')).toBeVisible();
      await expect(button(page, 'Continue with Auth0')).toBeEnabled();
    },
  );
}
for (const width of [390, 1440]) {
  test(
    'Google sign-in and first patient setup stay clinic bound at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      const headers = {
        'X-CareFlow-Sign-In': 'oidc',
        'X-CareFlow-Google': 'enabled',
        'X-CareFlow-Signup': 'patient',
      };
      let active = false;
      await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
      await page.route('**/api/auth/session', (route) =>
        active
          ? route.fulfill({
              json: { ...person, expiresAt: new Date(Date.now() + 900000).toISOString() },
            })
          : route.fulfill({ status: 401, headers, json: {} }),
      );
      const flow = '7abad33f-984d-4ca0-9a20-000000000098';
      await page.route('**/api/auth/oidc/start*', (route) => {
        const req = route.request();
        expect(req.headers()['x-clinic']).toBe('south');
        expect(new URL(req.url()).searchParams.get('connection')).toBe('google-oauth2');
        return route.fulfill({ json: { url: '/patient?clinic=south&setup=' + flow } });
      });
      await page.route('**/api/auth/oidc/enroll', (route) => {
        const req = route.request();
        expect(req.headers()['x-clinic']).toBe('south');
        expect(req.headers()['x-careflow-portal']).toBe('patient');
        expect(req.postDataJSON()).toEqual({ flow, name: person.name });
        active = true;
        return route.fulfill({ status: 204 });
      });
      await page.goto(portal);
      await page.getByLabel('Clinic').selectOption('south');
      await expect(button(page, 'Continue with Auth0')).toHaveCount(0);
      await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
      await button(page, 'Continue with Google').click();
      const create = button(page, 'Create patient profile');
      await expect(create).toBeVisible();
      await expect(page.getByText('South clinic', { exact: true })).toBeVisible();
      await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
      await expect(page.getByLabel('Clinic')).toHaveCount(0);
      await create.click();
      await expect(page.getByLabel('Display name', { exact: false })).toBeFocused();
      await page.getByLabel('Display name').fill(person.name);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await create.click();
      await expect(page).toHaveURL(/patient\?clinic=south$/);
      await expect(button(page, 'Open patient account for RD')).toBeVisible();
    },
  );
}
test('Expired setup offers a new login and staff never see patient registration', async ({
  page,
}) => {
  const headers = {
    'X-CareFlow-Sign-In': 'oidc',
    'X-CareFlow-Google': 'enabled',
    'X-CareFlow-Signup': 'patient',
  };
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({ status: 401, headers, json: {} }),
  );
  await page.route('**/api/auth/oidc/enroll', (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  const query = '?clinic=north&setup=7abad33f-984d-4ca0-9a20-000000000098';
  await page.goto(portal + query);
  await page.getByLabel('Display name').fill(person.name);
  await button(page, 'Create patient profile').click();
  await expect(page.getByText(/no longer valid/)).toBeVisible();
  await button(page, 'Back to sign in').click();
  await expect(button(page, 'Continue with Google')).toBeVisible();
  await expect(button(page, 'Continue with Auth0')).toHaveCount(0);
  for (const staff of ['/clinician', '/support']) {
    await page.goto(staff + query);
    await expect(button(page, 'Continue with Auth0')).toBeVisible();
    await expect(button(page, 'Continue with Google')).toHaveCount(0);
    await expect(button(page, 'Create patient profile')).toHaveCount(0);
  }
});

test('An expired patient session keeps the Google-only method even with clock skew', async ({
  page,
}) => {
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({
      headers: { 'X-CareFlow-Sign-In': 'oidc', 'X-CareFlow-Google': 'enabled' },
      json: { ...person, expiresAt: new Date(Date.now() - 10000).toISOString() },
    }),
  );
  await page.goto(portal + '?clinic=south');
  await expect(page.getByLabel('Clinic')).toHaveValue('south');
  await expect(button(page, 'Continue with Google')).toBeVisible();
  await expect(button(page, 'Continue with Auth0')).toHaveCount(0);
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
});
