import { test, expect } from '@playwright/test';

for (const [oldPath, canonical, suffix, username] of [
  ['/app/patient', '/patient', '?clinic=south&view=appointments#my-visits', 'Patient username'],
  ['/app/clinician/', '/clinician', '?clinic=south&week=2028-01-03', 'Clinician username'],
]) {
  test(
    'legacy bookmark to ' + canonical + ' keeps the clinic and deep link',
    async ({ page }) => {
      const clinics = [];
      await page.route('**/api/auth/session', (r) => {
        clinics.push(r.request().headers()['x-clinic']);
        return r.fulfill({ status: 401, json: {} });
      });
      const result = await page.goto(oldPath + suffix);
      expect((await result.request().redirectedFrom().response()).status()).toBe(308);
      await expect(page).toHaveURL(canonical + suffix);
      await expect(page.getByLabel(username)).toBeVisible();
      await expect(page.getByLabel('Clinic', { exact: true })).toHaveValue('south');
      await page.reload();
      await expect(page.getByLabel(username)).toBeVisible();
      expect(clinics).toEqual(['south', 'south']);
    },
  );
}
