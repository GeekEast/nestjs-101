import { expect } from '@playwright/test';

export async function checkAccount(page, { portal, initials, name, handle, role }) {
  const title = portal + ' account';
  const trigger = page.getByRole('button', {
    name: `Open ${title.toLowerCase()} for ${initials}`,
    exact: true,
  });
  const dialog = page.getByRole('dialog', { name: title });
  const original = page.viewportSize();
  for (const width of [1440, 820, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(trigger).toBeInViewport({ ratio: 1 });
    await expect(trigger).toHaveText(initials);
    await expect(trigger).not.toHaveAttribute('title');
    await expect(trigger.locator('svg')).toHaveCount(0);
    const target = await trigger.boundingBox();
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
    if (width === 1440) await trigger.press('Enter');
    else await trigger.click();
    await expect(dialog).toHaveAccessibleDescription('North clinic');
    await expect(dialog.getByRole('definition')).toHaveText([name, handle, role]);
    await expect(dialog.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  await page.setViewportSize(original);
}
