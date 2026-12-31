import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function scan(page, scope, attempts = 3) {
  return new AxeBuilder({ page })
    .include(scope)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
    .catch(async (error) => {
      // Storybook can start its own axe pass during initial render. Retry only contention.
      if (attempts <= 1 || !error.message.includes('Axe is already running')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return scan(page, scope, attempts - 1);
    });
}

async function checkAccess(page, scope) {
  const { violations } = await scan(page, scope);
  expect(
    violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
  ).toEqual([]);
}

for (const example of [
  'foundations',
  'actions',
  'fields',
  'feedback',
  'portal-opening',
  'portal-section-loading',
  'inbox-loading',
  'appointment-states',
  'availability-states',
  'reschedule-states',
  'booking-recovery',
  'hybrid-booking',
  'patient-booking',
  'schedule-overview',
  'upcoming-visit',
  'waiting-room',
  'clinical-workspace',
  'transcript-review',
  'medical-record',
  'notifications',
  'visit-history',
  'visit-preparation',
  'prescription-review',
  'patient-billing',
  'stripe-sandbox',
]) {
  test('Storybook · ' + example, async ({ page }) => {
    await page.goto(
      'http://127.0.0.1:6196/iframe.html?id=careflow-system--' + example + '&viewMode=story',
    );
    await expect(page.getByRole('main')).toBeVisible();
    await checkAccess(page, 'main');
    if (example === 'medical-record') {
      const trigger = page.getByRole('button', { name: 'Patient record' });
      await trigger.press('Enter');
      await checkAccess(page, '[role="dialog"]');
      await page.getByRole('button', { name: 'Full record' }).click();
      await expect(page.getByRole('button', { name: 'Side panel' })).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('button', { name: 'Side panel' })).toBeHidden();
      await expect(page.getByRole('dialog')).toHaveCSS('width', '390px');
      await page.setViewportSize({ width: 1366, height: 920 });
      await expect(page.getByRole('button', { name: 'Side panel' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
    if (example === 'appointment-states') {
      const time = (name) => page.getByRole('button', { name, exact: true });
      await expect(time('10:00 am · Busy')).toBeDisabled();
      await time('9:30 am').press('Space');
      await expect(time('9:30 am')).toHaveAttribute('aria-pressed', 'true');
      await expect(time('9:00 am')).toHaveAttribute('aria-pressed', 'false');
    }
    if (example === 'booking-recovery') {
      await page.getByRole('button', { name: 'Review booking' }).click();
      await page.getByRole('button', { name: 'Confirm booking' }).click();
      await page.getByRole('button', { name: 'Check again' }).click();
      await expect(page.getByText('Appointment booked.')).toBeVisible();
    }
    if (example === 'foundations') {
      // Compare the actual swatches independent of OS font rasterization.
      await page.addStyleTag({ content: '.swatches {font-size:0!important}' });
      await expect(page.locator('.swatches')).toHaveScreenshot('palette.png', {
        maxDiffPixelRatio: 0.002,
      });
    }
    if (example === 'fields') {
      await expect(page.getByLabel('Email address')).toHaveAccessibleDescription(
        'Enter a valid email address.',
      );
      await page.getByRole('radio', { name: 'Standard' }).focus();
      await page.keyboard.down('ArrowDown');
      await expect(page.getByRole('radio', { name: 'Compact' })).toBeChecked();
      await page.keyboard.up('ArrowDown');
    }
  });
}

test('the directory can search and recover after an API error', async ({ page }) => {
  await page.route('**/api/docs-json', (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto('/');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.route('**/api/docs-json', (route) =>
    route.fulfill({ path: 'apps/api/openapi.json' }),
  );
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: 'Patient portal' })).toHaveAttribute(
    'href',
    '/patient',
  );
  await expect(page.getByRole('link', { name: 'Clinician workspace' })).toHaveAttribute(
    'href',
    '/clinician',
  );
  await page.getByLabel('Search operations').fill('/appointments');
  await expect(page.getByRole('link', { name: /POST \/appointments Scheduling/ })).toHaveCount(
    1,
  );
  await checkAccess(page, 'body');
});

for (const width of [390, 1366]) {
  test('book and cancel at ' + width + 'px', async ({ page }, info) => {
    const requests = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/')) requests.push(request.url());
    });
    await page.setViewportSize({ width, height: width === 390 ? 844 : 920 });
    await page.clock.setFixedTime(new Date('2026-12-27T02:00:00Z'));
    await page.goto('/design.html');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const slot = button('9:00 am on Monday, 28 December 2026');
    const review = button('Review booking');
    await expect(slot).toBeVisible();
    await expect(review).toBeDisabled();
    await expect(page.getByText('28 Dec – 3 Jan')).toBeVisible();
    await checkAccess(page, 'body');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width === 1366) {
      await expect(page.locator('.landscape')).toHaveScreenshot('landscape.png', {
        maxDiffPixelRatio: 0.01,
      });
    }
    await page.screenshot({ path: info.outputPath('booking-' + width + '.png') });
    await slot.click();
    await expect(review).toBeEnabled();
    await button('Next week').click();
    await expect(review).toBeDisabled();
    await button('Previous week').click();
    await slot.click();
    await page.getByRole('radio', { name: /Arjun Patel/ }).click();
    await expect(review).toBeDisabled();
    await slot.click();
    await review.click();
    await expect(page.getByRole('dialog')).toContainText('Dr Arjun Patel');
    await checkAccess(page, '[role=dialog]');
    await page.keyboard.press('Escape');
    await expect(review).toBeFocused();
    await page.keyboard.press('Enter');
    await button('Confirm booking').click();
    await expect(page.getByRole('status')).toContainText('booked');
    await page.getByRole('navigation').getByText('Book a visit').click();
    await expect(slot).toHaveCount(0);
    await page.getByRole('navigation').getByText('My appointments').click();
    await button('Cancel visit').click();
    await button('Keep visit').click();
    await button('Cancel visit').click();
    await button('Confirm cancellation').click();
    await expect(page.getByText('No upcoming appointments')).toBeVisible();
    await page.getByRole('navigation').getByText('Book a visit').click();
    await expect(slot).toBeVisible();
    expect(requests).toEqual([]);
  });
}
