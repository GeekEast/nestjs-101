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

// A retrying assertion can miss a frame of the previous page. Start sampling
// inside the real click, before the router handles it, while reads are held.
async function switchSection(page, item, heading, touch) {
  await item.evaluate((link) => {
    link.addEventListener(
      'click',
      () => {
        window.sectionFrames = new Promise((resolve) => {
          const frames = [];
          function sample() {
            frames.push({
              current: link.getAttribute('aria-current'),
              title: document.querySelector('main h1')?.innerText,
            });
            if (frames.length < 3) requestAnimationFrame(sample);
            else resolve(frames);
          }
          requestAnimationFrame(sample);
        });
      },
      { once: true, capture: true },
    );
  });
  if (touch) await item.tap();
  else await item.click();
  const frames = await page.evaluate(() => window.sectionFrames);
  expect(frames).toEqual(Array(3).fill({ current: 'page', title: heading }));
  await expect(
    page
      .locator('main')
      .getByRole('status')
      .filter({ hasText: /Loading|Checking/ })
      .first(),
  ).toBeVisible();
}

const sections = {
  patient: ['My visits', 'My health', 'Billing', 'Notifications', 'Book a visit'],
  clinician: ['Waiting room', 'Visit history', 'Note templates', 'My schedule'],
  support: ['Schedule', 'Patients', 'Billing', 'Activity', 'Today'],
};
const headings = { Schedule: 'Day book', Today: 'Today’s queue' };

for (const width of [390, 1440]) {
  test.describe('First frame at ' + width, () => {
    const touch = width === 390;
    test.use({ viewport: { width, height: 850 }, hasTouch: touch });
    for (const [portal, labels] of Object.entries(sections)) {
      test(portal + ' shows the requested section before data arrives', async ({ page }) => {
        const { role, start } = destinations[portal];
        const gate = Promise.withResolvers();
        await page.route('**/api/**', async (route) => {
          if (new URL(route.request().url()).pathname === '/api/auth/session')
            return route.fulfill({ json: { ...member(role), notifications: true } });
          await gate.promise;
          await route.abort();
        });
        try {
          await page.goto('/' + portal + '?clinic=north' + start);
          for (const name of labels) {
            const item = page
              .locator('.workspace-header')
              .getByRole(portal === 'support' ? 'button' : 'link', { name, exact: true });
            await switchSection(page, item, headings[name] ?? name, touch);
          }
        } finally {
          gate.resolve();
        }
      });
    }
  });
}

test('patient entry waits for the destination before showing a booking or visits title', async ({
  page,
}) => {
  const gate = Promise.withResolvers();
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/session') return route.fulfill({ json: member('patient') });
    if (path === '/api/care-catalogue') return route.fulfill({ status: 404, json: {} });
    if (path === '/api/practitioners')
      return route.fulfill({
        json: [{ clinic: 'north', id: 'doctor', role: 'practitioner', name: 'Dr Example' }],
      });
    if (path === '/api/appointments') {
      await gate.promise;
      return route.fulfill({
        json: [
          {
            id: 'visit',
            status: 'scheduled',
            clinic: 'north',
            patientId: 'first',
            doctorId: 'doctor',
            startsAt: '2099-02-01T00:00:00Z',
            slotId: 'slot',
            version: 1,
          },
        ],
      });
    }
    return route.fulfill({ json: [] });
  });
  try {
    await page.goto('/patient');
    await expect(page.getByText('Loading appointments')).toBeAttached();
    await expect(page.locator('main h1, .workspace-nav [aria-current]')).toHaveCount(0);
  } finally {
    gate.resolve();
  }
  await expect(page.locator('main h1')).toHaveText('My visits');
  await expect(page.getByRole('link', { name: 'My visits', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('a failed default schedule still offers recovery without assuming an empty calendar', async ({
  page,
}) => {
  let unavailable = true;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/session') return route.fulfill({ json: member('patient') });
    if (path === '/api/care-catalogue') return route.fulfill({ status: 404, json: {} });
    if (path === '/api/appointments' && unavailable)
      return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: [] });
  });
  await page.goto('/patient');
  await expect(page.getByRole('alert')).toContainText('could not load');
  await expect(page.locator('.workspace-nav [aria-current]')).toHaveCount(0);
  unavailable = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('main h1')).toHaveText('Book a visit');
});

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

for (const [portal, { role }] of Object.entries(destinations)) {
  test(
    portal + ' keeps clinic, inbox and account usable at large text sizes',
    async ({ page }) => {
      await page.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        return route.fulfill({
          json:
            path === '/api/auth/session'
              ? { ...member(role), notifications: true, workplaces: ['north', 'south'] }
              : path.endsWith('/board/search')
                ? {
                    items: [],
                    staff: [],
                    visits: [],
                    medicines: [],
                    total: 0,
                    unread: 0,
                    overdue: 0,
                  }
                : [],
        });
      });
      await page.goto('/' + portal + '?clinic=north&view=inbox');
      const search = page.getByRole('searchbox', { name: 'Search inbox' });
      await expect(search).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 360, 390, 800, 801, 820, 821, 1024, 1280, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        for (const scale of [100, 200]) {
          const errors = await page.evaluate((scale) => {
            document.documentElement.style.fontSize = scale + '%';
            const controls = [
              ...document.querySelectorAll(
                '.workspace-bar :is(a,button),.care-inbox input[type=search]',
              ),
            ];
            const problems = controls
              .filter((node) => {
                const r = node.getBoundingClientRect();
                const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                return (
                  r.x < -0.1 ||
                  r.right > innerWidth + 0.1 ||
                  r.width < 43.99 ||
                  r.height < 43.99 ||
                  !node.contains(hit) ||
                  node.scrollWidth > node.clientWidth + 1
                );
              })
              .map((node) => node.getAttribute('aria-label') || node.innerText);
            if (document.documentElement.scrollWidth > innerWidth)
              problems.push('horizontal overflow');
            return problems;
          }, scale);
          expect(errors, portal + ' ' + width + 'px ' + scale + '%').toEqual([]);
        }
      }
      await page.locator('.workspace-profile').click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  );
}
