import { test, expect } from '@playwright/test';

function historyEntries(count) {
  return Array.from({ length: count }, (_, index) => ({
    revision: index + 1,
    author: 'Alex',
    action: 'reply',
    at: '2026-11-03T00:00Z',
    body: 'Note ' + (index + 1),
  }));
}
for (const width of [390, 1440]) {
  for (const [portal, role] of [
    ['patient', 'patient'],
    ['clinician', 'practitioner'],
    ['support', 'receptionist'],
  ]) {
    test(portal + ' continuity at ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const patient = portal === 'patient',
        staff = portal === 'support';
      const item = {
        id: 'item',
        kind: staff ? 'reception' : 'message',
        revision: 1,
        state: 'open',
        title: 'Visit timing',
        visit: 'visit',
        patient: 'Casey',
        doctor: 'Dr Field',
        unread: true,
        updated: '2026-11-03T00:00Z',
      };
      const entries = [
        {
          author: 'Casey',
          at: item.updated,
          action: 'message',
          revision: 1,
          body: 'Can we meet by video?',
        },
      ];
      const writes = [];
      const searches = [];
      let rejected = false;
      const next = { ...item, id: 'other', title: 'Next visit', revision: 52 };
      await page.route('**/api/**', async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        const reply = (json) => route.fulfill({ json });
        if (path === '/api/auth/session')
          return reply({
            role,
            clinic: 'north',
            id: 'self',
            handle: 'example',
            name: 'Casey',
            expiresAt: new Date(Date.now() + 900000).toISOString(),
          });
        const base = staff ? '/api/support/continuity' : '/api/continuity';
        if (path.startsWith(base)) {
          expect(req.headers()['x-clinic']).toBe('north');
          expect(req.headers()['x-careflow-portal']).toBe(portal);
          if (path === base + '/board/search') {
            expect(req.method()).toBe('POST');
            expect(new URL(req.url()).search).toBe('');
            const query = req.postDataJSON();
            searches.push(query);
            return reply({
              items: query.after || query.search ? [next] : [item],
              total: query.search ? 1 : 26,
              next: query.search || query.after ? undefined : 'page2',
              focused: query.selected === 'item' ? item : query.selected ? next : undefined,
              unread: 12,
              overdue: 4,
              staff: [],
              medicines: [],
              visits: staff
                ? []
                : query.visitAfter
                  ? [{ id: 'older', name: 'Earlier visit' }]
                  : [{ id: 'visit', name: 'Test visit' }],
              nextVisit: !staff && !query.visitAfter ? 'older' : undefined,
            });
          }
          if (req.method() === 'POST') {
            const command = req.postDataJSON();
            writes.push(command);
            item.unread = false;
            item.revision++;
            if (!rejected) {
              rejected = true;
              entries.push({
                author: 'Alex',
                at: item.updated,
                action: 'reply',
                revision: 2,
                body: 'Monday is full.',
              });
              return route.fulfill({ status: 409 });
            }
            entries.push({
              author: 'Casey',
              action: 'reply',
              at: item.updated,
              revision: 3,
              body: command.body,
            });
            return route.fulfill({ status: 204 });
          }
          if (path === base)
            return reply({
              items: [item],
              staff: [],
              medicines: [],
              visits: staff ? [] : [{ id: 'visit', name: 'Test visit' }],
            });
          if (path === base + '/other') {
            const params = new URL(req.url()).searchParams;
            expect(params.get('limit')).toBe('26');
            const before = Number(params.get('before') ?? '53');
            return reply(
              historyEntries(52)
                .filter((entry) => entry.revision < before)
                .slice(-26),
            );
          }
          return reply(entries);
        }
        return reply([]);
      });
      await page.goto('/' + portal + '?clinic=north&view=inbox');
      await expect(page.getByText('12 unread · 4 overdue · Sydney time')).toBeVisible();
      const row = page.getByRole('button', { name: /Visit timing/ });
      const reply = page.getByLabel('Your reply');
      const send = page.getByRole('button', { name: 'Reply', exact: true });
      const back = page.getByRole('button', { name: 'Inbox', exact: true });
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(page.getByRole('button', { name: /Next visit/ })).toBeFocused();
      expect(searches.at(-1)).toMatchObject({ after: 'page2', limit: 25 });
      await page.keyboard.press('Enter');
      const notes = page.getByText(/^Note \d+$/);
      const earlier = page.getByRole('button', { name: 'Show earlier entries' });
      await expect(notes).toHaveCount(25);
      await expect(notes.first()).toHaveText('Note 28');
      await reply.fill('Another unsent reply');
      await earlier.click();
      await expect(notes).toHaveCount(50);
      await earlier.click();
      await expect(notes).toHaveText(historyEntries(52).map((entry) => entry.body));
      await expect(reply).toHaveValue('Another unsent reply');
      await expect(earlier).toHaveCount(0);
      await back.click();
      await page.getByRole('button', { name: 'Previous', exact: true }).click();
      await expect(row).toBeFocused();
      await page.getByLabel('Search inbox').fill('  Next visit  ');
      await expect(page.getByRole('button', { name: /Next visit/ })).toBeVisible();
      expect(searches.at(-1).search).toBe('Next visit');
      expect(searches.at(-1).after).toBeUndefined();
      await page.getByLabel('Search inbox').clear();
      await row.press('Enter');
      await expect(page.getByText('Can we meet by video?')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Visit timing' })).toBeFocused();
      await page.keyboard.press('Tab');
      if (!patient) await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(reply).toBeFocused();
      await expect(reply).toHaveValue('');
      await reply.fill('Tuesday works');
      if (!patient) {
        await page.getByLabel('Next step').selectOption('resolve');
        await expect(reply).toHaveCount(0);
        await page.getByLabel('Next step').selectOption('reply');
        await expect(reply).toHaveValue('Tuesday works');
      }
      await back.click();
      await expect(row).toBeFocused();
      await expect(row).toContainText('Draft');
      await row.click();
      await expect(reply).toHaveValue('Tuesday works');
      await send.click();
      await expect(page.getByText('Monday is full.')).toBeVisible();
      await page.getByRole('button', { name: 'Refresh inbox' }).click();
      await expect(reply).toHaveValue('Tuesday works');
      await expect(send).toBeDisabled();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await back.click();
      await row.click();
      await expect(send).toBeDisabled();
      await page.getByRole('button', { name: 'I checked the latest entries' }).click();
      expect(writes).toHaveLength(1);
      await send.click();
      await expect(page.getByText('Tuesday works')).toBeVisible();
      await expect(reply).toHaveValue('');
      expect(writes).toEqual([
        { action: 'reply', revision: 1, body: 'Tuesday works' },
        { action: 'reply', revision: 2, body: 'Tuesday works' },
      ]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await back.click();
      if (staff) {
        await expect(page.getByRole('button', { name: 'New' })).toHaveCount(0);
        return;
      }
      await page.getByRole('button', { name: 'New', exact: true }).click();
      await page.getByRole('button', { name: 'Show more visits' }).click();
      await page.getByLabel('Completed visit').selectOption('older');
      await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('document');
      await page.locator('input[type=file]').setInputFiles({
        name: 'test.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Synthetic report'),
      });
      await expect(page.getByLabel('Report text')).toHaveValue('Synthetic report');
      await page.locator('input[type=file]').setInputFiles({
        name: 'invalid.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from([0xff]),
      });
      await expect(page.getByRole('alert')).toContainText('unchanged');
      await expect(page.getByLabel('Report text')).toHaveValue('Synthetic report');
      await page.getByLabel('Report text').fill('é'.repeat(8001));
      await expect(page.getByRole('alert')).toContainText('16,002 of 16,000 UTF-8 bytes');
      await expect(page.getByRole('button', { name: 'Share document' })).toBeDisabled();
      await page.getByLabel('Report text').fill('é'.repeat(8000));
      await expect(page.getByRole('button', { name: 'Share document' })).toBeEnabled();
      await expect(page.getByLabel('Completed visit')).toHaveValue('older');
      if (patient) await expect(page.getByRole('option', { name: 'Task' })).toHaveCount(0);
    });
  }
}

test('a missing response needs review, and only a still-authorized actor can recover a draft', async ({
  page,
}) => {
  const item = {
    id: 'first',
    kind: 'message',
    revision: 1,
    state: 'open',
    title: 'First message',
    visit: 'one',
    doctor: 'Dr Alex',
    patient: 'Taylor',
    unread: false,
    updated: '2026-11-03T00:00Z',
  };
  const second = { ...item, id: 'second', title: 'Second message' };
  let authorized = true;
  let id = 'one';
  let writes = 0;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const reply = (json) => route.fulfill({ json });
    if (path === '/api/auth/session')
      return reply({
        role: 'patient',
        clinic: 'north',
        id,
        handle: id,
        name: 'Taylor',
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      });
    if (path === '/api/continuity/board/search') {
      const items = authorized ? [item, second] : [second];
      return reply({
        items,
        focused: items.find((i) => i.id === req.postDataJSON().selected),
        total: items.length,
        unread: 0,
        overdue: 0,
        staff: [],
        visits: [],
        medicines: [],
      });
    }
    if (req.method() === 'POST') {
      writes++;
      return route.abort();
    }
    return reply([]);
  });
  await page.goto('/patient?clinic=north&view=inbox');
  const first = page.getByRole('button', { name: /First message/ });
  const reply = page.getByLabel('Your reply');
  const send = page.getByRole('button', { name: 'Reply', exact: true });
  const refresh = page.getByRole('button', { name: 'Refresh inbox' });
  await first.click();
  await reply.fill('Scoped text');
  await send.click();
  await expect(page.getByText('I checked the latest entries')).toBeVisible();
  await reply.fill('Edited text');
  await expect(send).toBeDisabled();
  await page.getByRole('button', { name: /Second message/ }).click();
  await expect(reply).toHaveValue('');
  await first.click();
  await expect(reply).toHaveValue('Edited text');
  const checkSession = async () => {
    const session = page.waitForResponse('**/api/auth/session');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await session;
  };
  await checkSession();
  await expect(reply).toHaveValue('Edited text');
  await expect(send).toBeDisabled();
  expect(writes).toBe(1);
  item.state = 'resolved';
  item.revision++;
  await refresh.click();
  await expect(page.getByLabel(/Unsent draft/)).toHaveValue('Edited text');
  await expect(reply).toHaveCount(0);
  authorized = false;
  await refresh.click();
  await expect(page.getByRole('heading', { name: 'Item unavailable' })).toBeVisible();
  authorized = true;
  item.state = 'open';
  item.revision++;
  await refresh.click();
  await expect(reply).toHaveValue('');
  await reply.fill('Private to the original actor');
  id = 'two';
  await checkSession();
  await expect(reply).toHaveCount(0);
  await first.click();
  await expect(reply).toHaveValue('');
  expect(writes).toBe(1);
});

for (const status of [404, 403, 500]) {
  test('Patient inbox compatibility on HTTP ' + status, async ({ page }) => {
    let reads = 0,
      revoked = false;
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/auth/session')
        return route.fulfill(
          revoked
            ? { status: 401 }
            : {
                json: {
                  role: 'patient',
                  clinic: 'north',
                  id: 'self',
                  name: 'Example',
                  handle: 'p_demo',
                  expiresAt: new Date(Date.now() + 900000).toISOString(),
                },
              },
        );
      if (path === '/api/continuity/board/search') {
        revoked = status === 403;
        return route.fulfill({ status });
      }
      if (path === '/api/continuity') {
        reads++;
        return route.fulfill({ json: { items: [], staff: [], visits: [], medicines: [] } });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto('/patient?clinic=north&view=inbox');
    if (status === 404) await expect(page.getByLabel('Search inbox')).toBeVisible();
    else if (status === 403)
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    else await expect(page.getByText(/Inbox unavailable/)).toBeVisible();
    expect(reads).toBe(status === 404 ? 1 : 0);
  });
}
test('previous API keeps role-scoped filters and inbox counts during rollout', async ({
  page,
}) => {
  const item = {
    id: 'task',
    kind: 'task',
    state: 'assigned',
    assigned: 'self',
    title: 'Earlier visit',
    patient: 'Avery',
    doctor: 'Dr Alex',
    visit: 'visit',
    updated: '2026-11-03T00:00Z',
    revision: 1,
    unread: true,
  };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/session')
      return route.fulfill({
        json: {
          role: 'practitioner',
          clinic: 'north',
          id: 'self',
          handle: 'test',
          name: 'Dr Alex',
          expiresAt: new Date(Date.now() + 900000).toISOString(),
        },
      });
    if (path.endsWith('/board/search')) return route.fulfill({ status: 404 });
    if (path.endsWith('/continuity/task')) return route.fulfill({ json: historyEntries(26) });
    if (path === '/api/continuity')
      return route.fulfill({
        json: {
          items: [item, { ...item, id: 'other', assigned: 'another', title: 'Other visit' }],
          visits: [{ id: 'visit', name: 'Earlier' }],
          staff: [],
          medicines: [],
        },
      });
    return route.fulfill({ json: [] });
  });
  await page.goto('/clinician?clinic=north&view=inbox');
  await page.getByLabel('Filter by status').selectOption('mine');
  await expect(page.getByRole('button', { name: /Other visit/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Earlier visit/ }).click();
  await expect(page.getByText('2 unread · 0 overdue · Sydney time')).toBeVisible();
  await expect(page.getByLabel('Next step')).toContainText('Reassign');
  await page.getByRole('button', { name: 'Show earlier entries' }).click();
  await expect(page.getByText(/^Note \d+$/)).toHaveText(
    historyEntries(26).map((entry) => entry.body),
  );
});
for (const width of [390, 1440]) {
  for (const portal of ['support', 'patient', 'clinician']) {
    test(portal + ' action centre at ' + width, async ({ page }) => {
      const manager = portal === 'support',
        patient = portal === 'patient';
      const button = (name) => page.getByRole('button', { name, exact: true });
      const base = manager ? '/api/support/continuity' : '/api/continuity';
      const work = {
        id: 'a17f2590-abc',
        kind: 'investigation',
        step: patient ? 'receipt' : 'received',
        state: 'reviewed',
        revision: 3,
        late: false,
        escalated: false,
        ...(patient
          ? {
              title: 'Routine results',
              tracking: 'receipt',
              patient: 'Jamie',
              doctor: 'Alex',
              updated: '2026-11-03T00:00Z',
              unread: true,
              visit: 'v',
            }
          : {
              owner: 'Dr Field',
              original: 'Dr Field',
              originalId: 'field',
              route: manager ? 'primary' : 'offered',
              recipient: manager ? undefined : 'Dr Park',
            }),
      };
      const writes = [];
      await page.setViewportSize({ width, height: 844 });
      await page.route('**/api/**', async (route) => {
        const request = route.request(),
          path = new URL(request.url()).pathname;
        const send = (json) => route.fulfill({ json });
        if (path === '/api/auth/session')
          return send({
            id: 'self',
            name: 'Alex',
            clinic: 'north',
            role: manager ? 'admin' : patient ? 'patient' : 'practitioner',
            handle: 'example',
            expiresAt: new Date(Date.now() + 900000).toISOString(),
          });
        if (path === base + '/board/search')
          return send({
            items: patient ? [work] : [],
            staff: [],
            medicines: [],
            visits: [],
            total: patient ? 1 : 0,
            unread: patient ? 1 : 0,
            overdue: 0,
          });
        if (path === base + '/actions/board')
          return send({
            items: [work],
            clinicians: manager
              ? [
                  { id: 'field', name: 'Dr Field' },
                  { id: 'park', name: 'Dr Park' },
                ]
              : [],
            total: 1,
            overdue: 0,
            unowned: 0,
            recalls: 0,
          });
        if (request.method() === 'POST' && path.startsWith(base)) {
          writes.push(request.postDataJSON());
          if (!patient) return route.fulfill({ status: 409 });
          work.tracking = 'acknowledged';
          work.revision++;
          return route.fulfill({ status: 204 });
        }
        if (path === base + '/' + work.id)
          return send([
            {
              action: 'review',
              body: 'Please confirm receipt.',
              at: work.updated,
              revision: 3,
              author: 'Dr Field',
            },
          ]);
        return send([]);
      });
      await page.goto('/' + portal + '?clinic=north&view=inbox');
      await button('Action centre').click();
      await page.locator('.care-list button').first().click();
      await expect(page.locator('article')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (patient) {
        await button('Open item').click();
        await expect(page.getByLabel('Next step')).toContainText('Request a discussion');
        await button('Confirm receipt').click();
        await expect(page.locator('article')).toContainText('Receipt confirmed');
        expect(writes).toEqual([{ action: 'acknowledge', revision: 3 }]);
        await button('Back to actions').click();
        await expect(page.getByRole('heading', { name: 'Action centre' })).toBeVisible();
      } else {
        await expect(button('Open item')).toHaveCount(0);
        if (manager) {
          const select = page.getByLabel('Offer cover to');
          await expect(select).not.toContainText('Dr Field');
          await select.selectOption('park');
          await button('Offer cover').click();
        } else await button('Accept cover').click();
        await expect(page.getByText(/Change not confirmed/)).toBeVisible();
        expect(writes).toEqual([
          manager
            ? { action: 'offer', revision: 3, hours: 24, to: 'park' }
            : { action: 'accept', revision: 3 },
        ]);
      }
    });
  }
}
