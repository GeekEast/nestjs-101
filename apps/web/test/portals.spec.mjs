import { test, expect } from '@playwright/test';

test('patient and clinician bookmarks open independent same-profile sessions', async ({
  context,
  page,
  baseURL,
}) => {
  const staff = await context.newPage();
  await context.route('**/api/**', async (route) => {
    const req = route.request();
    const { origin, pathname } = new URL(req.url());
    expect(origin).toBe(baseURL);
    const portal = req.headers()['x-careflow-portal'];
    expect(['patient', 'clinician']).toContain(portal);
    const doctor = portal === 'clinician';
    const key = 'sid-' + portal + '=';
    if (pathname === '/api/care-catalogue') return route.fulfill({ status: 404, json: {} });
    if (
      [
        '/api/clinician/availability',
        '/api/consultation-room',
        '/api/visits',
        '/api/note-templates',
        '/api/note-templates/library',
        '/api/note-templates/default',
      ].includes(pathname)
    ) {
      expect(doctor).toBe(true);
      return route.fulfill({ json: pathname.endsWith('/default') ? { templateId: null } : [] });
    }
    if (['/api/appointments', '/api/practitioners', '/api/slots'].includes(pathname)) {
      expect(doctor).toBe(false);
      return route.fulfill({ json: [] });
    }
    expect(pathname).toBe('/api/auth/session');
    const cookie = (value) =>
      route.fulfill({
        status: value ? 201 : 204,
        headers: {
          'Set-Cookie':
            key + value + '; Path=/; HttpOnly; SameSite=Strict' + (value ? '' : '; Max-Age=0'),
        },
      });
    const handle = doctor ? 'doctor' : 'p_river';
    if (req.method() === 'POST') return cookie(handle);
    if (req.method() === 'DELETE') return cookie('');
    if (!(await req.headerValue('cookie'))?.split('; ').includes(key + handle))
      return route.fulfill({ status: 401, json: {} });
    return route.fulfill({
      json: {
        id: handle,
        handle,
        clinic: 'north',
        name: doctor ? 'Dr Mia Chen' : 'River Demo',
        role: doctor ? 'practitioner' : 'patient',
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      },
    });
  });
  await page.goto(baseURL + '/patient?clinic=north');
  await expect(page).toHaveURL(baseURL + '/patient?clinic=north');
  await staff.goto(baseURL + '/app/clinician?clinic=north');
  await expect(staff).toHaveURL(baseURL + '/clinician?clinic=north');
  for (const [tab, label, handle] of [
    [page, 'Patient username', 'p_river'],
    [staff, 'Clinician username', 'doctor'],
  ]) {
    await tab.getByLabel(label).fill(handle);
    await tab.getByLabel('Password', { exact: true }).fill('synthetic-only');
    await tab.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      tab.getByRole('button', { name: tab === page ? /patient account/ : /clinician account/ }),
    ).toBeVisible();
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Book a visit' })).toBeVisible();
  await page.getByRole('button', { name: /patient account/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Patient username')).toBeVisible();
  await staff.reload();
  await expect(staff.getByRole('button', { name: 'Add availability' })).toBeVisible();
  await staff.setViewportSize({ width: 430, height: 840 });
  const nav = staff.getByRole('navigation', { name: 'Clinician portal' });
  await expect(nav.getByRole('link')).toHaveCount(4);
  for (const [title, view] of [
    ['Waiting room', 'waiting'],
    ['Visit history', 'history'],
    ['Note templates', 'templates'],
    ['My schedule', ''],
  ]) {
    const link = nav.getByRole('link', { name: title });
    await link.click();
    await expect(staff).toHaveURL(
      baseURL + '/clinician?clinic=north' + (view ? '&view=' + view : ''),
    );
    await expect(staff.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    await expect(link).toHaveAttribute('aria-current', 'page');
    const dock = await nav.boundingBox();
    expect(dock.y + dock.height).toBeCloseTo(840, 0);
    expect((await link.locator('svg').boundingBox()).y - dock.y).toBeGreaterThanOrEqual(8);
  }
  const account = staff.getByRole('button', { name: /clinician account/ });
  await expect(account.locator('.profile-mark')).toHaveText('MC');
  await account.click();
  await expect(staff.getByRole('dialog', { name: 'Clinician account' })).toContainText(
    'Dr Mia Chen',
  );
  await staff.getByRole('button', { name: 'Sign out' }).click();
  await expect(staff.getByLabel('Clinician username')).toBeVisible();
});
