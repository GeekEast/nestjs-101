import { expect, test } from '@playwright/test';

const destinations = {
  patient: {
    role: 'patient',
    start: '&view=book',
    view: 'billing',
    title: 'Billing',
    read: '/api/invoices',
  },
  clinician: {
    role: 'practitioner',
    start: '',
    view: 'history',
    title: 'Visit history',
    read: '/api/visits',
  },
  support: {
    role: 'receptionist',
    start: '',
    view: 'billing',
    title: 'Billing',
    read: '/api/support/invoices',
  },
};

function member(role, id = 'first') {
  return {
    role,
    id,
    handle: id,
    name: 'Casey Example',
    clinic: 'north',
    expiresAt: new Date(Date.now() + 900000).toISOString(),
  };
}

for (const [portal, { role, start, view, title, read }] of Object.entries(destinations)) {
  for (const [width, delay] of [
    [1440, 300],
    [390, 1000],
  ]) {
    test(
      portal + ' keeps its verified frame through slow navigation at ' + width,
      async ({ page }) => {
        await page.setViewportSize({ width, height: 850 });
        let checks = 0,
          documents = 0;
        const session = Promise.withResolvers();
        const target = Promise.withResolvers();
        page.on('request', (request) => {
          if (request.resourceType() === 'document') documents++;
        });
        await page.addInitScript(() => {
          window.guestRendered = false;
          new MutationObserver((records) => {
            for (const { addedNodes } of records)
              for (const node of addedNodes) {
                if (node.matches?.('.welcome') || node.querySelector?.('.welcome'))
                  window.guestRendered = true;
              }
          }).observe(document, { subtree: true, childList: true });
        });
        await page.route('**/api/**', async (r) => {
          const path = new URL(r.request().url()).pathname;
          if (path === '/api/auth/session') {
            if (++checks === 2) await session.promise;
            return r.fulfill({ json: member(role) });
          }
          if (path === read) {
            await target.promise;
            await new Promise((done) => setTimeout(done, delay));
          }
          if (path === '/api/care-catalogue') return r.fulfill({ status: 404, json: {} });
          return r.fulfill({
            json: path === '/api/support/day' ? { visits: [], doctors: [], openings: [] } : [],
          });
        });
        const root = '/' + portal + '?clinic=north';
        await page.goto(root + start);
        const bar = page.locator('.workspace-header');
        await expect(bar).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const frame = await bar.elementHandle();
        const account = page.locator('.workspace-profile');
        const original = await account.boundingBox();
        const nav = page.locator('.workspace-nav');
        const item = nav.getByRole(portal === 'support' ? 'button' : 'link', {
          name: title,
          exact: true,
        });
        const requested = page.waitForRequest((r) => new URL(r.url()).pathname === read);
        await item.click();
        await requested;
        await expect(item).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('main h1')).toHaveText(title);
        await expect(page).toHaveURL(root + '&view=' + view);
        const ready = page.waitForResponse((r) => new URL(r.url()).pathname === read);
        target.resolve();
        await ready;
        expect(await account.boundingBox()).toEqual(original);
        await page.goBack();
        await expect(page).toHaveURL(root + start);
        await expect(item).not.toHaveAttribute('aria-current', 'page');
        await page.goForward();
        await expect(item).toHaveAttribute('aria-current', 'page');
        expect(checks).toBe(1);
        expect(documents).toBe(1);

        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect(page.locator('.session-workspace')).toHaveAttribute('inert', '');
        await expect(page.locator('main')).toBeHidden();
        await expect(bar).toBeVisible();
        expect(await account.boundingBox()).toEqual(original);
        session.resolve();
        await expect(page.locator('main h1')).toBeVisible();
        expect(
          await frame.evaluate((node) => node === document.querySelector('.workspace-header')),
        ).toBe(true);
        expect(
          await page.evaluate(
            () => window.guestRendered || document.documentElement.scrollWidth > innerWidth,
          ),
        ).toBe(false);
        expect(checks).toBe(2);
        await page.reload();
        await expect(item).toHaveAttribute('aria-current', 'page');
        expect(checks).toBe(3);
      },
    );
  }
}

test('cached history survives a slow refresh but never crosses clinician identities', async ({
  page,
}) => {
  let owner = 'first',
    reads = 0;
  const initial = Promise.withResolvers(),
    next = Promise.withResolvers();
  await page.route('**/api/**', async (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/api/auth/session') return r.fulfill({ json: member('practitioner', owner) });
    if (path !== '/api/visits') return r.fulfill({ json: [] });
    const doctorId = owner;
    if (++reads === 2) await initial.promise;
    if (doctorId === 'second') await next.promise;
    const at = new Date().toISOString();
    return r.fulfill({
      json: [
        {
          id: doctorId,
          doctorId,
          name: doctorId + ' example',
          status: 'completed',
          startsAt: at,
          completedAt: at,
        },
      ],
    });
  });
  await page.goto('/clinician?view=history');
  const first = page.getByText('first example');
  await expect(first).toBeVisible();
  await page.getByRole('link', { name: 'Waiting room' }).click();
  await expect(first).toHaveCount(0);
  await page.goBack();
  await expect.poll(() => reads).toBe(2);
  await expect(first).toBeVisible();
  owner = 'second';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => reads).toBe(3);
  await expect(first).toHaveCount(0);
  initial.resolve();
  next.resolve();
  await expect(page.getByText('second example')).toBeVisible();
  await expect(first).toHaveCount(0);
});
