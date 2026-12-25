'use strict';

/**
 * Browser checks for the internal component kit (web/kit/).
 * Needs @playwright/test and @axe-core/playwright (see docs/DESIGN.md,
 * "Browser tests"). Run with: npm run test:ui
 */
const { test, expect } = require('@playwright/test');
const { default: AxeBuilder } = require('@axe-core/playwright');

const WIDTHS = [390, 768, 1280];

/** Every tabbable control on the kit page, in the order Tab should visit them. */
function tabOrder(page) {
  const main = page.getByRole('main');
  return [
    page.getByRole('link', { name: 'Skip to main content' }),
    page.getByRole('link', { name: 'SeatRush' }),
    page.getByRole('link', { name: 'Buttons', exact: true }),
    page.getByRole('link', { name: 'Fields', exact: true }),
    page.getByRole('link', { name: 'Table', exact: true }),
    page.getByRole('link', { name: 'Kit', exact: true }),
    main.getByRole('button', { name: 'Book seats' }),
    main.getByRole('button', { name: 'View details' }),
    main.getByRole('button', { name: 'Cancel booking' }),
    main.getByRole('link', { name: 'Go to buttons' }),
    main.getByRole('link', { name: 'Current page link' }),
    main.getByLabel('Email'),
    main.getByLabel('Full name'),
    main.locator('#kit-password'), // password inputs have no ARIA role; label text includes the aria-hidden '*'
    main.getByLabel('City', { exact: true }),
    main.getByLabel('Payment city'),
    main.getByRole('checkbox', { name: 'Concert' }),
    main.getByRole('checkbox', { name: 'Conference' }),
    main.getByRole('radio', { name: 'Card' }),
    main.getByRole('button', { name: 'Open cancel dialog' }),
    main.getByRole('button', { name: 'Show toast' }),
    main.getByRole('region', { name: 'Available seats' }),
    main.getByRole('link', { name: 'Change filters' }),
    main.getByRole('button', { name: 'Try again' }),
  ];
}

for (const width of WIDTHS) {
  test.describe(`component kit at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test.beforeEach(async ({ page }) => {
      await page.goto('/kit/');
      await expect(page.getByRole('heading', { level: 1, name: 'Component kit' })).toBeVisible();
    });

    test('has no axe violations', async ({ page }) => {
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    });

    test('has no horizontal overflow', async ({ page }) => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('Tab visits every control in reading order', async ({ page }) => {
      for (const control of tabOrder(page)) {
        await page.keyboard.press('Tab');
        await expect(control).toBeFocused();
      }
    });

    test('dialog traps focus, closes on Escape and restores focus', async ({ page }) => {
      const opener = page.getByRole('button', { name: 'Open cancel dialog' });
      await opener.click();
      const dialog = page.getByRole('dialog', { name: 'Cancel this booking?' });
      await expect(dialog).toBeVisible();
      const keep = dialog.getByRole('button', { name: 'Keep booking' });
      const confirm = dialog.getByRole('button', { name: 'Cancel booking' });
      await expect(keep).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(confirm).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(keep).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(confirm).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByText('Dialog result: dismiss')).toBeVisible();
    });

    test('toast is announced in the status region', async ({ page }) => {
      await page.getByRole('button', { name: 'Show toast' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Seats held for 10 minutes.' })).toBeVisible();
    });
  });
}
