// COM-580: the header's Vote links and the footer's Governance link point at Cactus governance. The test
// reads each anchor's href and never follows it, so it makes no external navigation.
import { expect, openApp, test } from '../harness/fixtures';

const GOVERNANCE_URL = 'https://cactushq.xyz/gov/compound';

test.describe('governance links', () => {
  test('the desktop Vote link and the footer Governance link open Cactus governance', async ({ page }) => {
    await openApp(page);
    const vote = page.locator('.header__content__left').getByRole('link', { name: 'Vote', exact: true });
    await expect(vote).toBeVisible();
    await expect(vote).toHaveAttribute('href', GOVERNANCE_URL);
    const governance = page.locator('footer').getByRole('link', { name: 'Governance', exact: true });
    await expect(governance).toBeVisible();
    await expect(governance).toHaveAttribute('href', GOVERNANCE_URL);
  });

  test('the mobile menu Vote link opens Cactus governance', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    await page.locator('.header .button--circle.mobile-only:not(.button--connect-wallet--mobile)').click();
    const vote = page.locator('.header__links--mobile').getByRole('link', { name: 'Vote', exact: true });
    await expect(vote).toBeVisible();
    await expect(vote).toHaveAttribute('href', GOVERNANCE_URL);
  });
});
