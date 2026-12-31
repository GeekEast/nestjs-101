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
    prescription: 'none',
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
    if (new URL(req.url()).pathname !== '/api/auth/session')
      expect(req.headers()['x-clinic']).toBe('north');
    else if (req.method() === 'POST') expect(req.headers()['x-clinic']).toBeUndefined();
    const member = who === 'patient' ? patient : doctor;
    const send = (json, status = 200) => r.fulfill({ json, status });
    const path = url.pathname.split('/').pop();
    if (url.pathname.startsWith('/api/medical-record')) {
      if (state.expired) return send({}, 401);
      const record = (state.record ??= {
        clinic: 'north',
        items: [],
        recent: [],
        shared: [],
        allergyStatus: 'unknown',
        allergyRevision: 0,
        sharingRevision: 0,
        sharing: false,
        linked: false,
      });
      if (who === 'clinician' && req.method() === 'GET')
        expect(url.searchParams.get('appointmentId')).toBe('visit');
      if (path === 'medical-record') return state.recordDown ? send({}, 503) : send(record);
      if (path === 'timeline') {
        state.filters = Object.fromEntries(url.searchParams);
        return send({
          items: record.items.filter(
            (row) => !state.filters.kind || state.filters.kind === row.kind,
          ),
          more: false,
        });
      }
      const input = req.postDataJSON();
      if (path === 'join' || path === 'sharing') {
        expect(who).toBe('patient');
        expect(input.clinic).toBe('south');
        if (path === 'join') record.linked = true;
        else {
          expect(input.expectedRevision).toBe(record.sharingRevision++);
          record.sharing = input.enabled;
        }
        return send({}, 201);
      }
      expect(who).toBe('clinician');
      expect(input.appointmentId).toBe('visit');
      if (path === 'allergy-review') {
        expect(input.expectedRevision).toBe(record.allergyRevision++);
        record.allergyStatus = input.status;
        return send({}, 201);
      }
      if (path === 'entries') {
        if (state.conflict) return send({}, 409);
        const previous = record.items.find((row) => row.entryId === input.entryId);
        expect(input.expectedRevision).toBe(previous?.revision ?? 0);
        const row = {
          ...input,
          recordedAt: '2026-01-10T00:00:00Z',
          author: doctor.name,
          revision: input.expectedRevision + 1,
        };
        if (previous) Object.assign(previous, row);
        else record.items.push(row);
        if (input.kind === 'allergy') record.allergyStatus = 'recorded';
        return send({}, 201);
      }
    }
    if (path === 'session' && state.expired) return send({}, 401);
    if (path === 'session')
      return send({ ...member, expiresAt: new Date(Date.now() + 900000).toISOString() });
    if (url.pathname.startsWith('/api/note-templates')) {
      expect(who).toBe('clinician');
      if (path === 'default') {
        if (req.method() === 'GET') return send({ templateId: state.defaultId ?? 'soap-v1' });
        expect(req.method()).toBe('PUT');
        if (state.stale) return send({}, 404);
        state.defaultId = req.postDataJSON().templateId;
        return r.fulfill({ status: 204 });
      }
      if (path === 'library')
        return send([
          { title: 'SOAP', id: 'soap-v1', body: '# Subjective\n[Symptoms]\n# Plan\n[Actions]' },
          {
            title: 'Follow-up consultation',
            id: 'follow-up-v1',
            body: '# Progress\n[Sleep] (How: Use bullets.)\n# Next visit\n[Review] (Omit)',
          },
        ]);
      if (path === 'sample') {
        state.sample = req.postDataJSON();
        return send({
          content: 'Progress\n- Sleep improved.',
          transcript: ['Sleep improved.'],
          missingCount: 1,
        });
      }
      if (req.method() === 'GET') return send(state.templates ?? []);
      if (req.method() === 'DELETE') {
        if (state.defaultId === path) state.defaultId = 'soap-v1';
        state.templates = [];
        return r.fulfill({ status: 204 });
      }
      if (state.stale) return send({}, 404);
      const value = { ...req.postDataJSON(), id: 'version', revision: 1 };
      state.templates = [value];
      return send(value, 201);
    }
    if (path === 'care-catalogue') return send({}, 404);
    if (path === 'follow-ups') return send([]);
    if (path === 'appointments') return send([visit]);
    if (path === 'practitioners') return send([doctor]);
    if (['slots', 'availability'].includes(path)) return send([]);
    if (path === 'visit')
      return send({ state: { status: state.done ? 'completed' : 'scheduled' } });
    if (path === 'visits')
      return send(
        state.done
          ? [
              {
                ...visit,
                name: who === 'patient' ? doctor.name : patient.name,
                completedAt: visit.startsAt,
                status: 'completed',
              },
            ]
          : [],
      );
    if (path === 'chart')
      return send({
        notes: who === 'patient' ? '' : state.notes,
        summary: state.summary,
        prescription: state.prescription,
        followUp: state.followUp,
        revision: state.revision ?? 0,
      });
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
                video: state.video,
                scribeConsent: state.scribeConsent,
                ...state.local,
                prescription: state.phase === 'in_progress' ? state.prescription : undefined,
              },
            ]
          : [],
      );
    }
    expect(req.method()).toBe('POST');
    state.writes.push(path);
    if (path === 'note-drafts') {
      expect(who).toBe('clinician');
      expect(req.postDataJSON()).toEqual({
        arrivalId: 'latest',
        templateId: state.requestedTemplate ?? 'soap-v1',
        ...(state.review ? { review: state.review } : {}),
      });
      if (state.draftOffline) return send({}, 503);
      if (state.revisedDraft) return send(state.revisedDraft);
      return send({
        content: state.requestedTemplate ? 'Progress: No fever reported.' : undefined,
        title: state.requestedTemplate ? 'Follow-up' : 'SOAP',
        sections: [
          {
            heading: 'Subjective',
            text: 'No fever reported.',
            ...(state.local.roomTurns
              ? { roomSources: [state.local.roomTurns[0]], sources: [] }
              : { sources: [state.local.turns[0]] }),
          },
          { heading: 'Objective', text: 'Not documented', sources: [] },
        ],
      });
    }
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
    } else if (path === 'scribe-consent') {
      const { action } = req.postDataJSON();
      expect(req.postDataJSON()).toEqual({ arrivalId: 'latest', action, notice: 'demo-v1' });
      expect(who).toBe(action === 'request' ? 'clinician' : 'patient');
      state.scribeConsent = {
        request: 'requested',
        grant: 'granted',
        decline: 'declined',
        withdraw: 'withdrawn',
      }[action];
      if (state.lost) return r.abort();
      return r.fulfill({ status: 204 });
    } else if (path === 'prescription') {
      expect(who).toBe('patient');
      expect(state.prescription).toBe('none');
      state.prescription = 'pending';
      if (state.lost) return r.abort();
    } else if (path === 'decision') {
      expect(who).toBe('clinician');
      expect(state.prescription).toBe('pending');
      state.prescription = req.postDataJSON().decision;
    } else if (path === 'notes') {
      const body = req.postDataJSON();
      if (state.stale) return send({}, 409);
      expect(body.expectedRevision).toBe(0);
      Object.assign(state, body, { revision: 1 });
      return send({ ...body, revision: 1 }, 201);
    } else if (path === 'complete') {
      expect(url.searchParams.get('expectedRevision')).toBe('1');
      state.done = true;
      state.phase = null;
    } else throw Error(path);
    return send({}, 201);
  });
  return state;
}

test('follow-up plan moves between clinician, patient and reception at both widths', async ({
  context,
  page,
}, info) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  let plan;
  let booked = false;
  await context.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    const who = req.headers()['x-careflow-portal'];
    const send = (json) => route.fulfill({ json });
    if (path.endsWith('/complete-with-follow-up')) {
      expect(who).toBe('clinician');
      expect(req.postDataJSON().anyDoctor).toBe(false);
      plan = {
        ...req.postDataJSON(),
        service: 'General consultation',
        doctorId: doctor.id,
        doctor: doctor.name,
        patient: patient.name,
        patientId: patient.id,
        source: 'original',
        revision: 1,
        help: false,
        review: false,
        state: 'open',
        events: [],
      };
      state.done = true;
      state.phase = null;
      return send({});
    }
    if (who === 'support') {
      if (path.endsWith('/session'))
        return send({
          ...patient,
          role: 'receptionist',
          name: 'Reception',
          handle: 'desk',
          expiresAt: new Date(Date.now() + 900000).toISOString(),
        });
      if (path.endsWith('/day')) return send({ visits: [], doctors: [], openings: [] });
    }
    if (path.endsWith('/follow-ups'))
      return send(plan && (who !== 'support' || plan.help) ? [plan] : []);
    if (path.endsWith('/follow-ups/original')) {
      expect(who).toBe('patient');
      expect(req.postDataJSON().action).toBe('help');
      plan.help = true;
      plan.revision++;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith('/original/times'))
      return send(
        who === 'patient'
          ? []
          : [
              {
                slotId: 'slot',
                doctorId: doctor.id,
                doctor: doctor.name,
                startsAt: plan.from + 'T01:00:00Z',
                mode: 'video',
                cents: 8000,
                optionId: 'video',
                quote: 'test',
              },
            ],
      );
    if (path.endsWith('/original/book')) {
      expect(who).toBe('support');
      expect(req.postDataJSON()).toMatchObject({
        slotId: 'slot',
        revision: 2,
        patientId: patient.id,
        acceptOutside: false,
      });
      plan.help = false;
      booked = true;
      return route.fulfill({ status: 204 });
    }
    return route.fallback();
  });
  await page.goto('/clinician?clinic=north&view=waiting');
  await page.getByLabel('Internal notes').fill('Private');
  await button(page, 'Patient summary').click();
  await page.getByLabel('Consultation summary').fill('Review');
  await button(page, 'Save draft').click();
  await button(page, 'Complete consultation').click();
  await page.getByRole('switch', { name: 'Request a follow-up' }).click();
  await button(page, '1 week').click();
  await inspect(page, info, 'return-plan-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await inspect(page, info, 'return-plan-mobile');
  await button(page, 'Patient preview').click();
  await expect(page.getByRole('dialog')).not.toContainText('Private');
  await button(page, 'Yes, complete consultation').click();
  await expect.poll(() => !!plan).toBe(true);
  await page.goto('/patient?clinic=north&view=visits');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button(page, 'Book follow-up')).toBeVisible();
  await inspect(page, info, 'return-patient');
  await button(page, 'Book follow-up').click();
  await expect(page.getByText('No times available this week')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Get booking help' }).click();
  await button(page, 'Request help').click();
  await expect(page.getByText('Request sent to reception.')).toBeVisible();
  await page.goto('/support?clinic=north');
  await button(page, 'Follow-ups (1)').click();
  await page.getByRole('button', { name: /River Demo/ }).click();
  await expect(page.getByText('Contact history')).toBeVisible();
  await inspect(page, info, 'return-reception');
  await button(page, 'Find a time').click();
  await page.locator('.fu-slots button').first().click();
  await expect(page.getByRole('dialog')).toContainText('$80.00 AUD');
  await inspect(page, info, 'return-booking');
  await button(page, 'Review booking').click();
  await button(page, 'Confirm booking').click();
  await expect.poll(() => booked).toBe(true);
  await expect(page.getByText('No patients need a call right now.')).toBeVisible();
  await inspect(page, info, 'recall-queue');
});
const bill = {
  appointmentId: visit.id,
  clinician: doctor.name,
  startsAt: visit.startsAt,
  cents: 8000,
  status: 'pending',
  channel: null,
};

test('patient destinations share a heading and return to visits with an empty schedule', async ({
  page,
  context,
}) => {
  await mock(context);
  await page.route('**/api/appointments?*', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/invoices?*', (r) => r.fulfill({ json: [bill] }));
  const root = '/patient?clinic=north&view=';
  const visits = page
    .getByRole('navigation', { name: 'Patient portal' })
    .getByRole('link', { name: 'My visits' });
  for (const width of [320, 390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(root + 'visits');
    await expect(page.getByText('No scheduled appointments.')).toBeVisible();
    const heading = page.locator('main h1');
    const start = await heading.boundingBox();
    expect((await page.locator('#my-visits').boundingBox()).width).toBeGreaterThan(
      Math.min(width - 40, 350),
    );
    for (const view of ['waiting', 'history', 'health', 'billing']) {
      await page.goto(root + view);
      await expect(heading).toBeVisible();
      await expect(visits).toBeInViewport();
      if (view === 'waiting' || view === 'history')
        await expect(visits).toHaveAttribute('aria-current', 'page');
      const box = await heading.boundingBox();
      expect(box.x).toBeCloseTo(start.x, 0);
      expect(box.y).toBeCloseTo(start.y, 0);
      if (view === 'billing') {
        const pay = page.getByRole('button', { name: /Pay now for/ });
        await expect(pay).toBeVisible();
        expect(
          await pay.evaluate(
            (e) => parseFloat(getComputedStyle(e).borderRadius) >= e.offsetHeight / 2,
          ),
        ).toBe(true);
      }
      await page.getByRole('link', { name: 'Back to My visits', exact: true }).click();
      await expect(page).toHaveURL(root + 'visits');
      await expect(page.getByText('No scheduled appointments.')).toBeVisible();
    }
  }
});

test('billing has one action even with a stale capability and refreshes pending checkout without writes', async ({
  page,
  context,
}) => {
  await mock(context);
  let invoice = { ...bill, checkout: 'stripe-sandbox', canSimulate: true };
  let posts = 0;
  await page.route(/\/api\/invoices[/?]/, (route) => {
    if (route.request().method() !== 'GET') posts++;
    return route.fulfill({ json: [invoice] });
  });
  await page.goto('/patient?view=billing');
  const action = page.getByRole('button', { name: /Pay now for/ });
  await expect(action).toHaveCount(1);
  await action.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByText('Simulate in CareFlow')).toHaveCount(0);
  await page.keyboard.press('Escape');
  invoice = { ...invoice, inCheckout: true };
  await page.goto('/patient?view=billing&checkout=return');
  await expect(page.getByText(/Waiting for Stripe/)).toBeVisible();
  invoice = { ...invoice, status: 'paid', channel: 'card', inCheckout: false };
  await expect(page.getByText('Stripe test card', { exact: true })).toBeVisible({
    timeout: 12000,
  });
  await expect(action).toHaveCount(0);
  expect(posts).toBe(0);
});

test('Stripe Checkout checks the server result and never trusts a return link', async ({
  page,
  context,
}, info) => {
  await mock(context);
  let posts = 0;
  let invoice = { ...bill, checkout: 'stripe-sandbox' };
  await page.route(/\/api\/invoices[/?]/, (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: [invoice] });
    expect(new URL(request.url()).pathname).toBe('/api/invoices/visit/payment');
    expect(request.postData()).toBeNull();
    posts++;
    if (posts === 1)
      return route.fulfill({
        json: { status: 'open', url: 'https://checkout.stripe.com.example.org/' },
      });
    if (posts === 2) {
      invoice.inCheckout = true;
      return route.fulfill({
        json: { status: 'open', url: 'https://checkout.stripe.com/c/pay/demo' },
      });
    }
    invoice = { ...invoice, status: 'paid', channel: 'card' };
    return route.fulfill({ json: { status: 'paid' } });
  });
  await page.route('https://checkout.stripe.com/c/pay/demo', (route) =>
    route.fulfill({ body: 'Hosted Checkout fixture' }),
  );
  await page.goto('/patient?view=billing&checkout=return');
  await page.setViewportSize({ width: 320, height: 760 });
  const review = page.getByRole('button', { name: /Pay now for/ });
  await review.click();
  await expect(page.getByRole('dialog')).toContainText('test card');
  await inspect(page, info, 'stripe-review');
  expect(posts).toBe(0);
  await button(page, 'Confirm $80.00 AUD').click();
  await expect(page.getByText(/could not confirm/)).toBeVisible();
  await review.click();
  await button(page, 'Confirm $80.00 AUD').click();
  await page.waitForURL('https://checkout.stripe.com/c/pay/demo');
  await page.goBack();
  await expect(page.getByText(/Waiting for Stripe/)).toBeVisible();
  await page.getByRole('button', { name: /Pay now for/ }).click();
  await button(page, 'Confirm $80.00 AUD').click();
  await expect(page.getByText('Stripe test card', { exact: true })).toBeVisible();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  expect(posts).toBe(3);
});

test('patients review a simulated payment and recover a lost response without replay', async ({
  page,
  context,
}, info) => {
  await mock(context);
  let invoice = bill;
  let posts = 0;
  let offline = false;
  await page.route(/\/api\/invoices[/?]/, (route) => {
    const req = route.request();
    expect(req.headers()['x-careflow-portal']).toBe('patient');
    if (new URL(req.url()).pathname !== '/api/auth/session')
      expect(req.headers()['x-clinic']).toBe('north');
    else if (req.method() === 'POST') expect(req.headers()['x-clinic']).toBeUndefined();
    if (req.method() === 'GET') {
      if (offline) return route.abort();
      return route.fulfill({ json: [invoice] });
    }
    expect(new URL(req.url()).pathname).toBe('/api/invoices/visit/payment');
    expect(req.postData()).toBeNull();
    posts++;
    invoice = { ...bill, status: 'paid', channel: 'card' };
    offline = true;
    return route.abort();
  });
  await page.goto('/patient?view=history');
  await page.getByRole('link', { name: 'Billing' }).click();
  const review = page.getByRole('button', { name: /Pay now for/ });
  await expect(review).toBeVisible();
  await inspect(page, info, 'billing-due');
  await page.setViewportSize({ width: 320, height: 760 });
  await review.click();
  await expect(page.getByRole('dialog')).toContainText('Dr Mia Chen');
  await expect(page.getByRole('dialog')).toContainText('$80.00 AUD');
  await inspect(page, info, 'billing-confirm');
  await page.keyboard.press('Escape');
  await expect(review).toBeFocused();
  expect(posts).toBe(0);
  await review.click();
  await button(page, 'Confirm $80.00 AUD').click();
  await expect(page.getByRole('alert')).toContainText('could not load');
  await expect(review).toHaveCount(0);
  offline = false;
  await button(page, 'Try again').click();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Demo card')).toBeVisible();
  await expect(review).toHaveCount(0);
  await inspect(page, info, 'billing-paid');
  expect(posts).toBe(1);
});

test('billing handles an empty account, settled pages and a confirmed payment', async ({
  page,
  context,
}, info) => {
  await mock(context);
  const rows = [];
  await page.route(/\/api\/invoices[/?]/, (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      rows[0] = { ...bill, status: 'paid', channel: 'card' };
      return route.fulfill({ json: { status: 'paid' } });
    }
    const params = new URL(req.url()).searchParams;
    const from = Number(params.get('offset'));
    return route.fulfill({ json: rows.slice(from, from + Number(params.get('limit'))) });
  });
  await page.goto('/patient');
  await page.getByRole('link', { name: 'Billing' }).click();
  await expect(page.getByText(/Your invoices will appear/)).toBeVisible();
  rows.push(
    bill,
    ...Array.from({ length: 8 }, (_, i) => ({
      ...bill,
      appointmentId: String(i),
      status: 'refunded',
      channel: 'medicare',
      clinician: 'Dr Example ' + i,
    })),
  );
  await button(page, 'Refresh').click();
  await expect(page.getByText('Refunded')).toHaveCount(7);
  await button(page, 'Next').click();
  await expect(page.getByText('Dr Example 7')).toBeVisible();
  await expect(page.getByRole('button', { name: /Pay now for/ })).toHaveCount(0);
  await button(page, 'Previous').click();
  await page.getByRole('button', { name: /Pay now for/ }).click();
  await button(page, 'Confirm $80.00 AUD').click();
  await expect(page.getByText(/No money was charged/)).toBeVisible();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  await inspect(page, info, 'billing-history');
  await page.goto('/clinician?view=history');
  await expect(page.getByRole('heading', { name: 'Visit history' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Billing' })).toHaveCount(0);
});

test('a lost request response recovers without replay and a decline is final', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.lost = true;
  await page.setViewportSize({ width: 320, height: 750 });
  await page.goto('/patient?view=waiting');
  await button(page, 'Request review').click();
  await expect(page.getByRole('dialog')).toContainText(doctor.name);
  await page.keyboard.press('Escape');
  expect(state.writes).toEqual([]);
  await button(page, 'Request review').click();
  await button(page, 'Send request').click();
  await expect(page.getByText(/lost the response/)).toBeVisible();
  await expect(page.getByText('Prescription request pending')).toBeVisible();
  await inspect(page, info, 'pending-review');
  const staff = await context.newPage();
  await staff.goto('/clinician?view=waiting');
  await button(staff, 'Decline').click();
  await expect(staff.getByRole('dialog')).toContainText(patient.name);
  await button(staff, 'Confirm decline').click();
  await expect(staff.getByText('Prescription request declined')).toBeVisible();
  await expect(button(staff, 'Approve')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Prescription request declined')).toBeVisible();
  await expect(button(page, 'Request review')).toHaveCount(0);
  expect(state.writes).toEqual(['prescription', 'decision']);
});

test('one visit keeps its media, private edits and review across workspace layouts', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.video = 'open';
  state.local = {
    localConsent: 'granted',
    scribeStatus: 'listening',
    turns: Array.from({ length: 8 }, (_, i) => ({
      speaker: 'patient',
      text: 'Synthetic phrase ' + (i + 1),
    })),
    noteTemplates: [
      { id: 'soap-v1', title: 'SOAP' },
      { id: 'personal', title: 'Short review', outline: 'Progress' },
    ],
  };
  await page.goto('/clinician?view=waiting');
  await expect(button(page, 'Split view')).toHaveAttribute('aria-pressed', 'true');
  const video = await page.locator('video[aria-label="Remote camera"]').elementHandle();
  await page.getByLabel('Note template', { exact: true }).selectOption('personal');
  const notes = page.getByLabel('Internal notes', { exact: true });
  await notes.fill('Keep this private');
  await button(page, 'Prepare Short review worksheet').click();
  const review = page.getByLabel('Review draft');
  await review.fill('Corrected excerpt');
  await button(page, 'For patient').click();
  await page.getByLabel('Consultation summary').fill('Shared summary');
  await button(page, 'Video focus').click();
  await expect(button(page, 'Check devices')).toBeVisible();
  await expect(page.getByLabel('Consultation summary')).toBeHidden();
  await inspect(page, info, 'video-focus');
  await button(page, 'Open notes').click();
  await button(page, 'Close panel').click();
  await expect(review).toBeHidden();
  await button(page, 'Open notes').click();
  await expect(review).toHaveValue('Corrected excerpt');
  await button(page, 'Chart focus').click();
  await expect(page.getByRole('list', { name: 'Latest speech' })).not.toContainText(
    'Synthetic phrase 1',
  );
  await button(page, 'View all').click();
  await expect(page.getByRole('list', { name: 'Latest speech' })).toContainText(
    'Synthetic phrase 1',
  );
  await inspect(page, info, 'chart-focus');
  await button(page, 'Split view').click();
  await expect(notes).toHaveValue('Keep this private');
  await expect(review).toHaveValue('Corrected excerpt');
  await expect(page.getByLabel('Note template', { exact: true })).toHaveValue('personal');
  await button(page, 'For patient').click();
  await expect(page.getByLabel('Consultation summary')).toHaveValue('Shared summary');
  await button(page, 'Intake').click();
  await expect(page.getByText('No intake submitted for this visit.')).toBeVisible();
  await button(page, 'For patient').click();
  expect(await video.evaluate((node) => node.isConnected)).toBe(true);
  await page.setViewportSize({ width: 320, height: 760 });
  await inspect(page, info, 'split-narrow');
  state.local = { localConsent: 'withdrawn' };
  await button(page, 'Refresh').click();
  await expect(page.getByText(/patient withdrew consent/)).toBeVisible();
  await button(page, 'Clinical note').click();
  await expect(review).toHaveCount(0);
  await expect(page.getByText('Live transcript')).toHaveCount(0);
  await expect(notes).toHaveValue('Keep this private');
  expect(state.writes).toEqual([]);
});

test('patient record keeps the visit mounted, distinguishes unknown allergies and preserves stale corrections', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.video = 'open';
  await page.goto('/clinician?view=waiting');
  const notes = page.getByLabel('Internal notes', { exact: true });
  await notes.fill('My private draft');
  const video = await page.locator('video[aria-label="Remote camera"]').elementHandle();
  await expect(page.getByText('Allergies not yet reviewed')).toBeVisible();
  await button(page, 'Patient record').click();
  await button(page, 'Review allergies').click();
  await button(page, 'Confirm no known allergies').click();
  await expect(page.getByText('No known allergies at this clinic.')).toBeVisible();
  await button(page, 'Add allergy').click();
  await page.getByLabel('Allergen').fill('Latex');
  await page.getByLabel('Reaction').fill('Rash');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByLabel('Reaction')).toHaveValue('Rash');
  await page.getByLabel('Severity').selectOption('moderate');
  await page.getByLabel('Verification').selectOption('confirmed');
  await inspect(page, info, 'record-edit');
  await button(page, 'Save allergy').click();
  for (const width of [320, 390, 624, 625, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(button(page, 'Full record')).toBeVisible({ visible: width > 624 });
    expect((await page.getByRole('dialog').boundingBox()).width).toBe(Math.min(width, 624));
  }
  await button(page, 'Full record').click();
  await expect(button(page, 'Review allergies')).toHaveCount(0);
  await expect(page.getByText(/Moderate severity/)).toBeVisible();
  await inspect(page, info, 'record-full');
  await button(page, 'History of Latex').click();
  await expect(page.getByText(/Revision 1/)).toBeVisible();
  expect(state.filters.entryId).toBe(state.record.items[0].entryId);
  await button(page, 'Timeline').click();
  await page.getByLabel('Activity', { exact: true }).selectOption('medication');
  await page.getByLabel('Period', { exact: true }).selectOption('30');
  await page.getByLabel('Clinician', { exact: true }).fill('Chen');
  await expect.poll(() => state.filters.clinician).toBe('Chen');
  await expect(page.getByText('No matching activity.')).toBeVisible();
  await button(page, 'Overview').click();
  state.conflict = true;
  await button(page, 'Edit Latex').click();
  await page.getByLabel('Reaction').fill('Corrected reaction');
  await page.getByLabel('Reason for change').fill('Updated history');
  await button(page, 'Save allergy').click();
  await expect(page.getByText(/This record changed/)).toBeVisible();
  await expect(page.getByLabel('Reaction')).toHaveValue('Corrected reaction');
  await button(page, 'Cancel').click();
  await page.keyboard.press('Escape');
  await expect(notes).toHaveValue('My private draft');
  expect(await video.evaluate((element) => element.isConnected)).toBeTruthy();
  await expect(page.getByText('Allergies · Latex')).toBeVisible();
});

test('my health keeps joining separate from sharing and revoking, including narrow screens', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  await page.setViewportSize({ width: 360, height: 810 });
  state.recordDown = true;
  await page.goto('/patient?clinic=north&view=health');
  await expect(page.getByText('Record unavailable')).toBeVisible();
  state.recordDown = false;
  await button(page, 'Refresh record').click();
  await expect(page.getByText('Allergies not yet reviewed')).toBeVisible();
  await expect(button(page, 'Add allergy')).toHaveCount(0);
  await inspect(page, info, 'my-health');
  await button(page, 'Sharing').click();
  const confirm = async (label) => {
    await button(page, label).click();
    await button(page.getByRole('dialog'), label).click();
  };
  await confirm('Join South clinic');
  await expect(page.getByText('Sharing is off', { exact: true })).toBeVisible();
  expect(state.record.sharing).toBe(false);
  await confirm('Share with South clinic');
  await expect(page.getByText('Sharing is on')).toBeVisible();
  await inspect(page, info, 'my-sharing');
  await confirm('Stop sharing');
  await expect(page.getByText('Sharing stopped.')).toBeVisible();
  expect(state.record.sharing).toBe(false);
  expect(state.record.sharingRevision).toBe(2);
  await button(page, 'Share with South clinic').click();
  state.record.sharing = true;
  state.record.sharingRevision++;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Stop sharing')).toBeVisible();
  expect(state.record.sharingRevision).toBe(3);
});

test('stale edits retain the local text and prevent publication', async ({ page, context }) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.stale = true;
  await page.goto('/clinician?view=waiting');
  await page.getByLabel('Internal notes').fill('Local draft');
  await button(page, 'For patient').click();
  await page.getByLabel('Consultation summary').fill('Demo');
  await button(page, 'Save draft').click();
  await expect(page.getByText(/changed elsewhere/)).toBeVisible();
  await expect(button(page, 'Complete consultation')).toBeDisabled();
  await button(page, 'Clinical note').click();
  await expect(page.getByLabel('Internal notes')).toHaveValue('Local draft');
  expect(state.writes).toEqual(['notes']);
});

test('visit history handles empty pages, older visits and rebooking with the same clinician', async ({
  page,
  context,
}, info) => {
  await mock(context);
  await page.goto('/patient?view=history');
  await expect(page.getByText(/No completed visits yet/)).toBeVisible();
  const doctorId = '10000000-0000-4000-8000-100000000000';
  await page.route('**/api/visits?**', (r) => {
    const offset = Number(new URL(r.request().url()).searchParams.get('offset'));
    return r.fulfill({
      json: Array.from({ length: 9 - offset }, (_, i) => ({
        ...visit,
        doctorId,
        name: doctor.name,
        id: 'visit-' + (offset + i),
        completedAt: visit.startsAt,
        status: 'completed',
      })),
    });
  });
  await page.route('**/api/practitioners?**', (r) =>
    r.fulfill({ json: [{ ...doctor, id: doctorId }] }),
  );
  await page.route('**/api/appointments?**', (r) => r.fulfill({ json: [] }));
  await page.reload();
  await button(page, 'Older visits').click();
  await expect(page.locator('.history-row')).toHaveCount(1);
  await page.locator('.history-row').click();
  await expect(page.getByText('No summary was provided for this visit.')).toBeVisible();
  await inspect(page, info, 'history-legacy');
  const request = page.waitForRequest((r) => r.url().includes('/api/slots?'));
  await page.getByRole('link', { name: 'Book again with Dr Mia Chen' }).click();
  expect(new URL((await request).url()).searchParams.get('doctorId')).toBe(doctorId);
  await expect(page.locator('.chosen-clinician')).toContainText(doctor.name);
});

test('cancelling portal navigation protects an unsaved chart', async ({ page, context }) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  await page.goto('/clinician?view=waiting');
  const notes = page.getByLabel('Internal notes');
  await notes.fill('Unfinished example');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('link', { name: 'Visit history', exact: true }).first().click();
  await expect(notes).toHaveValue('Unfinished example');
  await expect(page).toHaveURL(/view=waiting/);
  expect(state.writes).toEqual([]);
});

test('an expired session clears the active chart and unsaved draft', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  await page.goto('/clinician?view=waiting');
  await page.getByLabel('Internal notes').fill('Draft only');
  state.expired = true;
  await button(page, 'Refresh').click();
  await expect(button(page, 'Sign in')).toBeVisible();
  await expect(page.getByText(patient.name)).toHaveCount(0);
  await expect(page.getByLabel('Internal notes')).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test('in-person voice clusters stay anonymous in the transcript and SOAP evidence', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.local = {
    location: { name: 'Harbour Practice', address: '12 Example Street' },
    roomMic: 'ready',
    roomConsent: 'requested',
    roomNotice: 'room-oak-astra-v1',
  };
  await page.goto('/patient?view=waiting');
  await expect(page.getByText('12 Example Street')).toBeVisible();
  await expect(page.getByText(/One microphone on the clinician/)).toBeVisible();
  await expect(page.getByText(/outside Australia/)).toBeVisible();
  await expect(button(page, 'Start microphone')).toHaveCount(0);
  await expect(button(page, 'Check devices')).toHaveCount(0);
  await page.close();
  Object.assign(state.local, {
    roomMic: 'open',
    roomConsent: 'granted',
    noteTemplates: [{ id: 'soap-v1', title: 'SOAP' }],
    scribeStatus: 'listening',
    roomTurns: [
      { speaker: 'room', voice: '1-S2', text: 'I have no fever.' },
      { speaker: 'room', voice: '1-S1', text: 'Since when?' },
    ],
  });
  const staff = await context.newPage();
  await staff.goto('/clinician?view=waiting');
  await expect(button(staff, 'Video focus')).toHaveCount(0);
  await button(staff, 'Chart focus').click();
  await expect(staff.getByText('Room mic · 1-S2')).toBeVisible();
  await expect(staff.getByText('Room mic · 1-S1')).toBeVisible();
  await button(staff, 'Create SOAP draft').click();
  await staff.getByText('Check SOAP sources').click();
  await expect(staff.getByText(/Room mic · 1-S2 — I have no fever/)).toBeVisible();
  await expect(staff.getByText(/Patient mic|Clinician mic/)).toHaveCount(0);
  await expect(staff.getByLabel('Internal notes', { exact: true })).toHaveValue('');
});

test('customize a starter and test unsaved settings without changing a chart', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/clinician?view=templates');
  await button(page, 'Customize Follow-up consultation').click();
  const body = page.getByLabel('Template text', { exact: true });
  await expect(body).toHaveValue(/Use bullets/);
  await page.getByLabel('Global instructions').fill('Use brief sentences.');
  await page.getByLabel('Missing information').selectOption('omit');
  await button(page, 'Example note').click();
  await page.getByLabel('Sample session').selectOption('brief');
  await button(page, 'Test with sample session').click();
  await expect(page.getByText(/1 field without evidence/)).toBeVisible();
  await expect(page.getByText(/Progress\s+- Sleep improved/)).toBeVisible();
  expect(state.sample).toMatchObject({
    missing: 'omit',
    globalInstructions: 'Use brief sentences.',
    session: 'brief',
  });
  expect(state.templates).toBeUndefined();
  expect(state.writes).toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
  await body.fill('[Mood] (How:');
  await expect(page.getByText(/1 field without evidence/)).toHaveCount(0);
  await button(page, 'Save template').click();
  await expect(page.getByRole('alert')).toContainText('How:');
  await body.fill('[Mood] (How: One sentence.)');
  await button(page, 'Save template').click();
  await expect(page.getByText(/consultation saved/)).toBeVisible();
  await button(page, 'Edit').click();
  await expect(page.getByLabel('Global instructions')).toHaveValue('Use brief sentences.');
  await expect(page.getByLabel('Missing information')).toHaveValue('omit');
});
test('template toolbar wraps selected text and a manual format needs no AI', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  await page.goto('/clinician?view=templates');
  await button(page, 'New template').click();
  await page.getByLabel('Template name').fill('Review');
  const body = page.getByLabel('Template text', { exact: true });
  await body.fill('Discuss progress');
  await body.selectText();
  await button(page, 'AI instruction').click();
  await expect(body).toHaveValue('[Discuss progress]');
  await body.fill('Agreed actions');
  await body.selectText();
  await button(page, 'Bold').click();
  await expect(body).toHaveValue('**Agreed actions**');
  await expect(page.getByText('Manual only')).toBeVisible();
  await button(page, 'Save template').click();
  await expect(page.getByText('Review saved.')).toBeVisible();
  expect(state.templates[0].body).toBe('**Agreed actions**');
});
test('a clinician customizes SOAP, previews free text and recovers safely from stale edits', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/clinician?view=templates');
  await button(page, 'Customize SOAP').click();
  await page.getByLabel('Template name').fill('Follow-up');
  const body = page.getByLabel('Template text', { exact: true });
  await expect(body).toHaveValue(/# Subjective\n\[.+\][\s\S]+# Plan/);
  await body.fill('Review [missing');
  await button(page, 'Save template').click();
  await expect(page.getByRole('alert')).toContainText('brackets');
  expect(state.templates).toBeUndefined();
  const text = '# Progress\n**Today**: [Describe changes]\n- Next visit\n<img src=x>';
  await body.fill(text);
  const preview = page.getByRole('complementary', { name: 'Live preview' });
  await expect(preview.getByRole('heading', { name: 'Progress' })).toBeVisible();
  await expect(preview.locator('strong')).toHaveText('Today');
  await expect(preview.locator('mark')).toHaveText('Describe changes');
  await expect(preview.getByRole('listitem')).toHaveText('Next visit');
  await expect(preview.locator('img')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
  await button(page, 'Save template').click();
  await expect(page.getByText('Follow-up saved.')).toBeVisible();
  expect(state.templates[0].body).toBe(text);
  await page.reload();
  await button(page, 'Edit').click();
  await expect(body).toHaveValue(text);
  state.stale = true;
  await button(page, 'Save template').click();
  await expect(page.getByText(/changed or was deleted/)).toBeVisible();
  await button(page, 'Cancel').click();
  await button(page, 'Delete').click();
  await button(page, 'Delete template').click();
  await expect(page.getByText(/No personal templates yet/)).toBeVisible();
  await expect(button(page, 'Customize SOAP')).toBeVisible();
});
test('clinicians set a default for new visits and fall back to SOAP on deletion', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/clinician?view=templates');
  await button(page, 'Set default for Follow-up consultation').click();
  await expect(page.getByRole('status')).toContainText('Follow-up consultation');
  await button(page, 'Customize Follow-up consultation').click();
  expect(state.templates).toBeUndefined();
  await page.getByLabel('Template name').fill('Return visit');
  await button(page, 'Save template').click();
  await button(page, 'Set default for Return visit').click();
  await expect(page.getByRole('status')).toContainText('Return visit');
  await page.reload();
  const personal = page.locator('.template-row').filter({ hasText: 'Return visit' });
  await expect(personal.getByText('Default', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
  await button(page, 'Delete').click();
  await expect(page.getByRole('dialog')).toContainText('SOAP');
  await button(page, 'Delete template').click();
  await expect(
    page
      .locator('.template-row')
      .filter({ hasText: 'SOAP' })
      .getByText('Default', { exact: true }),
  ).toBeVisible();
});
test('personal outlines support manual care, local worksheets and provider selection', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  const noteTemplates = [
    {
      id: 'soap-v1',
      title: 'SOAP',
      system: true,
      outline: 'Subjective\n\nObjective\n\nAssessment\n\nPlan',
    },
    { id: 'version', title: 'Follow-up', outline: 'History: ____\n\nNext steps', fields: 1 },
    { id: 'manual', title: 'Checklist', outline: 'Review today', fields: 0 },
  ];
  state.local = {
    noteTemplates,
    defaultTemplateId: 'manual',
    roomConsent: 'granted',
    roomNotice: 'room-local-v1',
    roomMic: 'ready',
  };
  await page.goto('/clinician?view=waiting');
  const picker = page.getByLabel('Note template', { exact: true });
  await expect(picker).toHaveValue('manual');
  await expect(picker.locator('optgroup[label="My templates"] option')).toHaveCount(2);
  await expect(picker.locator('optgroup[label="System templates"] option')).toHaveCount(1);
  await page.getByText('Insert note template').click();
  await page.getByLabel('Internal notes', { exact: true }).fill('Keep this');
  await picker.selectOption('version');
  await button(page, 'Insert Follow-up').click();
  await expect(page.getByLabel('Internal notes', { exact: true })).toHaveValue(
    'Keep this\n\nHistory: ____\n\nNext steps',
  );
  state.local = {
    noteTemplates,
    roomNotice: 'room-local-v1',
    roomConsent: 'granted',
    roomMic: 'open',
    scribeStatus: 'listening',
    roomTurns: [{ speaker: 'room', text: 'Synthetic statement.' }],
  };
  await expect(button(page, 'Prepare Follow-up worksheet')).toBeVisible({ timeout: 8500 });
  await expect(picker).toHaveCount(1);
  await expect(picker).toHaveValue('version');
  await button(page, 'Prepare Follow-up worksheet').click();
  await expect(picker).toBeDisabled();
  await expect(page.getByLabel('Review draft')).toHaveValue(
    /Synthetic statement\.\n\nHistory: ____\n\nNext steps/,
  );
  state.local.roomNotice = 'room-oak-astra-v1';
  state.requestedTemplate = 'version';
  await page.reload();
  await expect(picker).toHaveValue('soap-v1');
  await picker.selectOption('manual');
  await expect(button(page, 'Create Checklist draft')).toHaveCount(0);
  await expect(page.getByText(/manual template/i)).toBeVisible();
  await picker.selectOption('version');
  await button(page, 'Create Follow-up draft').click();
  await expect(page.getByLabel('Review draft')).toHaveValue('Progress: No fever reported.');
  await expect(page.getByText('Check Follow-up sources')).toBeVisible();
  await expect(page.getByLabel('Internal notes', { exact: true })).toHaveValue('');
});

test('provider notes show the notice, voice labels and original evidence without saving a draft', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.local = { providerConsent: 'requested' };
  await page.goto('/patient?view=waiting');
  await expect(page.getByText(/Speechmatics in Australia/)).toBeVisible();
  await expect(page.getByText(/outside Australia/)).toBeVisible();
  state.local = {
    providerConsent: 'granted',
    noteTemplates: [{ id: 'soap-v1', title: 'SOAP' }],
    scribeStatus: 'listening',
    turns: [{ speaker: 'patient', voice: '1-S2', text: 'I have no fever.' }],
  };
  const clinician = await context.newPage();
  await clinician.goto('/clinician?view=waiting');
  await expect(clinician.getByText(/Patient mic · 1-S2/)).toBeVisible();
  state.draftOffline = true;
  await button(clinician, 'Create SOAP draft').click();
  await expect(clinician.getByText(/Draft unavailable/)).toBeVisible();
  state.draftOffline = false;
  await button(clinician, 'Create SOAP draft').click();
  const review = clinician.getByLabel('Review draft');
  await expect(review).toHaveValue(/Subjective.*No fever reported.*Objective.*Not documented/s);
  await clinician.getByText('Check SOAP sources').click();
  await expect(clinician.getByText(/1-S2 — I have no fever/)).toBeVisible();
  await button(clinician, 'Find in draft · Subjective').click();
  expect(
    await review.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
  ).toBe('No fever reported.');
  await review.fill('Manually amended');
  await expect(button(clinician, 'Find in draft · Subjective')).toHaveCount(0);
  await expect(clinician.getByText(/original wording only/)).toBeVisible();
  await expect(clinician.getByLabel('Internal notes', { exact: true })).toHaveValue('');
  await expect(page.getByText('Live transcript')).toHaveCount(0);
  state.local = { providerConsent: 'withdrawn' };
  await expect(review).toHaveCount(0);
  expect(state.writes).toEqual(['note-drafts', 'note-drafts']);
});

test('review corrections, exclude a statement and verify evidence before revising a draft', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.local = {
    roomNotice: 'room-oak-astra-v1',
    roomConsent: 'granted',
    roomMic: 'open',
    scribeStatus: 'listening',
    transcriptOffset: 0,
    noteTemplates: [{ id: 'soap-v1', title: 'SOAP' }],
    roomTurns: [
      { speaker: 'room', text: 'I take 60 mg.', voice: '1-S1' },
      { speaker: 'room', text: 'Testing the microphone.', voice: '1-S2' },
    ],
  };
  await page.goto('/clinician?view=waiting');
  await button(page, 'Review transcript').click();
  await button(page, 'Edit statement 1').click();
  await page.getByLabel('Speaker for statement 1').selectOption('patient');
  const field = page.getByLabel('Statement 1', { exact: true });
  await field.fill('');
  await expect(button(page, 'Create SOAP draft')).toBeDisabled();
  await field.fill('I take 16 mg.');
  await button(page, 'Exclude statement 2').click();
  await expect(page.getByText('1 of 2 included')).toBeVisible();
  await inspect(page, info, 'speech-corrections');
  state.review = {
    start: 0,
    count: 2,
    changes: [
      { index: 0, role: 'patient', text: 'I take 16 mg.' },
      { index: 1, exclude: true },
    ],
  };
  state.revisedDraft = {
    title: 'SOAP',
    sections: [
      {
        heading: 'Subjective',
        text: 'Takes 60 mg.',
        sources: [],
        roomSources: [
          {
            ...state.local.roomTurns[0],
            originalText: 'I take 60 mg.',
            text: 'I take 16 mg.',
            reviewedRole: 'patient',
          },
        ],
      },
    ],
  };
  await button(page, 'Create SOAP draft').click();
  await expect(page.getByText(/Check the dose and units/)).toBeVisible();
  const review = page.getByLabel('Review draft');
  await review.focus();
  await review.press('Control+End');
  await expect(page.getByText('Subjective · Section evidence')).toBeVisible();
  await expect(page.locator('.passage')).toContainText('Captured · I take 60 mg.');
  await expect(page.locator('.passage')).toContainText('Patient (reviewed)');
  await inspect(page, info, 'speech-evidence');
  await button(page, 'Revise transcript').click();
  await expect(page.getByText('Excluded from draft')).toBeVisible();
  state.revisedDraft.sections[0].text = 'Takes 16 mg.';
  await button(page, 'Regenerate draft').click();
  await expect(review).toHaveValue(/Takes 16 mg/);
  await expect(page.getByText(/Check the dose and units/)).toHaveCount(0);
  await review.fill('Edited by the clinician.');
  await expect(page.locator('.passage')).toHaveCount(0);
  await expect(page.getByLabel('Internal notes', { exact: true })).toHaveValue('');
  state.local = { roomConsent: 'withdrawn', roomNotice: 'room-oak-astra-v1' };
  await expect(review).toHaveCount(0, { timeout: 9000 });
  expect(state.writes).toEqual(['note-drafts', 'note-drafts']);
});

test('mobile transcript review uses finished speech and rejects an expired window', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.local = {
    localConsent: 'granted',
    scribeStatus: 'listening',
    transcriptOffset: 5,
    turns: [
      { speaker: 'patient', text: 'Pain today.' },
      { speaker: 'practitioner', text: 'Test only.' },
    ],
    partial: [{ speaker: 'patient', text: 'Unfinished' }],
  };
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/clinician?view=waiting');
  await button(page, 'Review transcript').click();
  await expect(page.getByText(/5 earlier statements/)).toBeVisible();
  await button(page, 'Edit statement 6').click();
  await page.getByLabel('Speaker for statement 6').selectOption('practitioner');
  await page.getByLabel('Statement 6', { exact: true }).fill('Review today.');
  await button(page, 'Exclude statement 7').click();
  await inspect(page, info, 'speech-mobile');
  await button(page, 'Create draft').click();
  await expect(page.getByLabel('Review draft')).toHaveValue(/Clinician.*Review today/s);
  await expect(page.getByLabel('Review draft')).not.toHaveValue(/Unfinished|Test only/);
  await button(page, 'Discard draft').click();
  await button(page, 'Restore statement 7').click();
  state.local.turns.push({ speaker: 'patient', text: 'New statement.' });
  await button(page, 'Include latest').click({ timeout: 9500 });
  await expect(page.getByText('3 of 3 included')).toBeVisible();
  state.local.transcriptOffset = 6;
  state.local.turns.shift();
  await expect(page.getByText(/selected speech is no longer/)).toBeVisible({ timeout: 9500 });
  await expect(button(page, 'Prepare revised worksheet')).toBeDisabled();
  await button(page, 'Reset review').click();
  await expect(button(page, 'Create draft')).toBeEnabled();
  expect(state.writes).toEqual([]);
});

test('a long visit can resume after the last reviewed range without copying the first draft', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.local = {
    localConsent: 'granted',
    scribeStatus: 'listening',
    transcriptOffset: 0,
    turns: [{ speaker: 'patient', text: 'First statement.' }],
  };
  await page.goto('/clinician?view=waiting');
  await button(page, 'Create draft').click();
  state.local.turns.push({ speaker: 'patient', text: 'Second statement.' });
  await button(page, 'Add to internal notes').click();
  await button(page, 'Review new speech (1)').click({ timeout: 9000 });
  await button(page, 'Create draft').click();
  await expect(page.getByLabel('Review draft')).toHaveValue(/Second statement/);
  await expect(page.getByLabel('Review draft')).not.toHaveValue(/First statement/);
  await expect(page.getByLabel('Internal notes', { exact: true })).toHaveValue(
    /First statement/,
  );
  expect(state.writes).toEqual([]);
});

test('review only finalized speech and recheck consent before appending to private notes', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.local = {
    localConsent: 'granted',
    scribeStatus: 'listening',
    turns: [
      { speaker: 'patient', text: 'not today' },
      { speaker: 'practitioner', text: 'tomorrow then' },
    ],
    partial: [{ speaker: 'patient', text: 'unfinished' }],
  };
  await page.goto('/clinician?view=waiting');
  const notes = page.getByLabel('Internal notes', { exact: true });
  await notes.fill('Existing');
  await expect(page.getByText(/unfinished/)).toBeVisible();
  await button(page, 'Create draft').click();
  const review = page.getByLabel('Review draft');
  await expect(review).toHaveValue(/Patient.*not today.*Clinician.*tomorrow then/s);
  await expect(review).not.toHaveValue(/unfinished/);
  await review.fill('a'.repeat(20000));
  await expect(button(page, 'Add to internal notes')).toBeDisabled();
  await review.fill('Corrected');
  await button(page, 'Add to internal notes').click();
  await expect(notes).toHaveValue('Existing\n\nCorrected');
  await button(page, 'Create draft').click();
  state.local = { localConsent: 'withdrawn' };
  await button(page, 'Add to internal notes')
    .click({ timeout: 1100 })
    .catch(async () => {
      await expect(review).toHaveCount(0);
    });
  await expect(review).toHaveCount(0);
  await expect(page.getByText(/unfinished/)).toHaveCount(0);
  await expect(notes).toHaveValue('Existing\n\nCorrected');
  expect(state.writes).toEqual([]);
});

test('video consent works without a media server and preserves the clinician draft', async ({
  page,
  context,
}, info) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.scribeConsent = 'unrequested';
  const staff = await context.newPage();
  await page.goto('/patient?view=waiting');
  await expect(button(page, 'Request review')).toBeVisible();
  await expect(button(page, 'Allow AI notes')).toHaveCount(0);
  await staff.goto('/clinician?view=waiting');
  await staff.getByLabel('Internal notes').fill('Unsaved draft');
  await button(staff, 'Ask for consent').click();
  await expect(staff.getByText(/Waiting for the patient/)).toBeVisible();
  await button(page, 'Refresh').click();
  await expect(button(page, 'Decline')).toBeVisible();
  await expect(page.getByText(/No audio is recorded/)).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await inspect(page, info, 'consent-mobile');
  await button(page, 'Allow AI notes').click();
  await expect(button(page, 'Withdraw consent')).toBeVisible();
  await button(staff, 'Refresh').click();
  await expect(staff.getByText(/patient allowed/)).toBeVisible();
  state.offline = true;
  await button(page, 'Refresh').click();
  await expect(page.getByText(/Consent status unavailable/)).toBeVisible();
  await expect(page.getByText(/You allowed/)).toHaveCount(0);
  state.offline = false;
  await button(page, 'Refresh').click();
  await button(page, 'Withdraw consent').click();
  await expect(page.getByText(/You withdrew/)).toBeVisible();
  await button(staff, 'Refresh').click();
  await expect(staff.getByText(/patient withdrew/)).toBeVisible();
  await expect(button(staff, 'Ask for consent')).toHaveCount(0);
  await expect(staff.getByLabel('Internal notes')).toHaveValue('Unsaved draft');
  expect(state.writes).toEqual(Array(3).fill('scribe-consent'));
});

test('a lost decline response refreshes the choice without replay', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  Object.assign(state, { phase: 'in_progress', scribeConsent: 'requested', lost: true });
  await page.goto('/patient?view=waiting');
  await button(page, 'Decline').click();
  await expect(page.getByText(/You declined/)).toBeVisible();
  await expect(button(page, 'Allow AI notes')).toHaveCount(0);
  await expect(button(page, 'Request review')).toBeEnabled();
  expect(state.writes).toEqual(['scribe-consent']);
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

test('visit preparation keeps edits private and recovers from another tab', async ({
  page,
  context,
}, info) => {
  await mock(context);
  let data = { revision: 0 };
  const writes = [];
  await page.route('**/api/appointments/visit/intake', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: data });
    const { action, expectedRevision, ...answers } = r.request().postDataJSON();
    writes.push(action);
    if (expectedRevision !== data.revision) return r.fulfill({ status: 409, json: {} });
    const revision = data.revision + 1;
    data =
      action === 'draft'
        ? { revision, draft: answers }
        : { revision, submitted: { ...answers, revision } };
    return r.fulfill({ status: 201, json: data });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/patient');
  await button(page, 'Prepare for your visit').press('Enter');
  const reason = page.getByLabel('Reason for visit');
  await button(page, 'Share with clinician').click();
  await expect(reason).toBeFocused();
  await expect(page.getByText('Add a reason before sharing.')).toBeVisible();
  await reason.fill('Review my exercise plan');
  await page.getByLabel('Symptoms or concerns').fill('Check my progress');
  await inspect(page, info, 'intake-mobile');
  await button(page, 'Save draft').click();
  await button(page, 'Continue your draft').click();
  data = { revision: 2, draft: { ...data.draft, reason: 'New version' } };
  await button(page, 'Share with clinician').click();
  await expect(reason).toHaveValue('Review my exercise plan');
  await expect(button(page, 'Save draft')).toBeDisabled();
  await button(page, 'Discard edits and reload').click();
  await expect(reason).toHaveValue('New version');
  await button(page, 'Share with clinician').click();
  await expect(button(page, 'Review shared answers')).toBeVisible();
  expect(writes).toEqual(['draft', 'submit', 'submit']);
});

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
  const notes = staff.getByLabel('Internal notes');
  await notes.fill('Synthetic note');
  await button(page, 'Refresh').click();
  await button(page, 'Request review').click();
  await button(page, 'Send request').click();
  await expect(page.getByText('Prescription request pending')).toBeVisible();
  await button(staff, 'Refresh').click();
  await expect(button(staff, 'Approve')).toBeVisible();
  await staff.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(notes).toHaveValue('Synthetic note');
  await expect(button(staff, 'Complete consultation')).toBeDisabled();
  await button(staff, 'For patient').click();
  await staff.getByLabel('Consultation summary').fill('Shared with River');
  await staff
    .getByLabel('Follow-up instructions', { exact: false })
    .fill('Return for a demo visit');
  await button(staff, 'Save draft').click();
  await expect(staff.getByText('Decide the prescription request to complete')).toBeVisible();
  await expect(button(staff, 'Complete consultation')).toBeDisabled();
  await inspect(staff, info, 'clinician-review');
  await button(staff, 'Approve').click();
  await button(staff, 'Confirm approval').click();
  await expect(staff.getByText('Prescription request approved')).toBeVisible();
  await button(staff, 'Clinical note').click();
  await expect(notes).toHaveValue('Synthetic note');
  await expect(staff.getByText('Draft saved')).toBeVisible();
  await inspect(staff, info, 'waiting-active');
  await staff.setViewportSize({ width: 320, height: 750 });
  await inspect(staff, info, 'waiting-compact');
  await button(staff, 'Complete consultation').click();
  const preview = staff.getByRole('dialog');
  await expect(preview).toContainText('Prescription request approved');
  await expect(preview).toContainText('Shared with River');
  await expect(preview).toContainText('Return for a demo visit');
  await expect(preview).not.toContainText('Synthetic note');
  await button(staff, 'Yes, complete consultation').click();
  await expect(staff.getByText('Waiting (0)')).toBeVisible();
  await expect(page.getByText('Consultation complete')).toBeVisible({ timeout: 10000 });
  for (const tab of [page, staff]) {
    await tab.getByRole('link', { name: 'Visit history' }).click();
    await tab.getByRole('button', { name: /Completed/ }).click();
    await expect(tab.getByText('Prescription request approved')).toBeVisible();
    await expect(tab.getByText('Shared with River')).toBeVisible();
    await expect(tab.getByText('Return for a demo visit')).toBeVisible();
    await expect(tab.getByText('Synthetic note')).toHaveCount(tab === staff ? 1 : 0);
    await expect(tab.locator('textarea')).toHaveCount(0);
    await inspect(tab, info, tab === page ? 'patient-history' : 'clinical-history');
  }
  expect(state.writes).toEqual([
    'check-in',
    'call',
    'start',
    'prescription',
    'notes',
    'decision',
    'complete',
  ]);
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

test('video stays opt-in and a device error never admits a patient', async ({
  page,
  context,
}) => {
  const state = await mock(context);
  state.phase = 'in_progress';
  state.video = 'ready';
  await page.addInitScript(() => {
    window.requests = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.requests++;
      throw new DOMException('Denied', 'NotAllowedError');
    };
  });
  await page.goto('/patient?view=waiting');
  await expect(button(page, 'Check devices')).toBeVisible();
  expect(await page.evaluate(() => window.requests)).toBe(0);
  await button(page, 'Check devices').click();
  await expect(page.getByText(/Check device permissions/)).toBeVisible();
  expect(state.writes).toEqual([]);
  state.video = 'ended';
  await button(page, 'Refresh').click();
  await expect(page.getByText(/Video ended/)).toBeVisible();
  await expect(button(page, 'Check devices')).toHaveCount(0);
});

test('a patient can review unread notifications, recover stale preferences and silence future email', async ({
  page,
}, info) => {
  const feed = {
    items: [
      {
        id: 'notice',
        kind: 'rescheduled',
        startsAt: '2030-02-18T02:00:00Z',
        createdAt: '2030-02-16T00:25:00Z',
        email: 'captured',
        read: false,
      },
      {
        id: 'old',
        kind: 'booked',
        startsAt: '2030-02-19T02:00:00Z',
        createdAt: '2030-02-15T02:25:00Z',
        email: 'off',
        read: true,
      },
    ],
    total: 2,
    unread: 1,
    preferences: { revision: 0, reminders: true, email: true },
  };
  let stale = true;
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    if (new URL(req.url()).pathname !== '/api/auth/session')
      expect(req.headers()['x-clinic']).toBe('north');
    else if (req.method() === 'POST') expect(req.headers()['x-clinic']).toBeUndefined();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/auth/session'))
      return r.fulfill({
        json: {
          ...patient,
          notifications: true,
          expiresAt: new Date(Date.now() + 900000).toISOString(),
        },
      });
    if (path.endsWith('/notifications/inbox')) return r.fulfill({ json: feed });
    if (path.endsWith('/notifications/notice/read')) {
      feed.items[0].read = true;
      feed.unread = 0;
      return r.fulfill({ status: 204 });
    }
    if (path.endsWith('/notifications/preferences')) {
      if (stale) {
        stale = false;
        feed.preferences.revision++;
        return r.fulfill({ status: 409, json: {} });
      }
      expect(req.postDataJSON()).toEqual({ revision: 1, email: false, reminders: true });
      feed.preferences = { ...req.postDataJSON(), revision: 2 };
      return r.fulfill({ json: feed.preferences });
    }
    return r.fulfill({ json: [] });
  });
  await page.goto('/patient?view=notifications');
  await expect(page.getByText('1 unread')).toBeVisible();
  await inspect(page, info, 'notification-feed');
  for (const width of [800, 801, 820, 821]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await page.locator('.notice-tools').boundingBox()).width).toBeGreaterThan(350);
    await page.screenshot({ path: info.outputPath('notification-layout-' + width + '.png') });
  }
  await page.setViewportSize({ width: 360, height: 780 });
  await inspect(page, info, 'notification-mobile');
  await button(page, 'Mark as read').click();
  await expect(page.getByText('All caught up')).toBeVisible();
  await button(page, 'Delivery settings').click();
  const email = page.getByRole('checkbox', { name: /Email copies/ });
  await email.uncheck();
  await button(page, 'Save settings').click();
  await expect(
    page.getByRole('dialog').getByText(/Settings changed in another tab/),
  ).toBeVisible();
  await expect(email).toBeChecked();
  await email.uncheck();
  await button(page, 'Save settings').click();
  await expect(page.getByText('Delivery settings saved.')).toBeVisible();
  await page.reload();
  await button(page, 'Delivery settings').click();
  await expect(email).not.toBeChecked();
  await page.keyboard.press('Escape');
  feed.total = 0;
  feed.items = [];
  await button(page, 'Refresh').click();
  await expect(page.getByText('No notifications yet')).toBeVisible();
  await inspect(page, info, 'notifications-empty');
});
