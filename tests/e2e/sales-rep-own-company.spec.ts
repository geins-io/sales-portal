import { test, expect, type Page } from './fixtures';
import {
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { loadedOn, openCompany, openOwnCompany } from './sales-rep';
import { PAGE_TIMEOUT } from './portal-shared';

/**
 * A rep who also buys (`I`) works at its own company as a buyer, or for a
 * customer as a rep, and switches both ways from the same picker: "Byt
 * företag" in the top bar at the own company, the banner's in a session.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const START = '/se/sv/';
const CUSTOMER = 'Example Industri AB';

// Every test signs its rep in itself, in one fresh browser.
test.use({ storageState: { cookies: [], origins: [] } });

async function settledOn(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await waitForHydration(page);
}

/** "Byt företag" for this viewport: the top bar's, or the menu's below lg, menu opened. */
async function switchEntry(page: Page, isMobile: boolean) {
  if (!isMobile) return page.getByTestId('topbar-switch-company');
  await page.getByTestId('mobile-nav-trigger').click();
  await expect(page.getByTestId('mobile-nav-logout')).toBeVisible();
  return page.getByTestId('mobile-nav-switch-company');
}

async function sessionCompanyName(page: Page): Promise<string | null> {
  const response = await apiGet(page.request, '/api/auth/me');
  expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
  return (await response.json())?.salesRep?.sessionCompany?.name ?? null;
}

test.describe('A rep who also buys switches between its own company and a customer', () => {
  outOfScopeWithoutRep('I');

  test('own company → customer → own company, from the top bar and the banner', async ({
    page,
    isMobile,
  }) => {
    test.slow();
    await login(page, repCredentials.I);
    await loadedOn(page, PICKER);

    // The own company: an ordinary buyer, no banner, Byt företag in the top bar.
    await openOwnCompany(page);
    await expect(page.getByTestId('sales-rep-banner')).toHaveCount(0);
    // From the start page, so opening the customer loads another page.
    await page.goto(START);
    await settledOn(page, START);
    // Below lg the top bar's entry is in the menu instead.
    if (isMobile) {
      await expect(page.getByTestId('topbar-switch-company')).toBeHidden();
    }
    await (await switchEntry(page, isMobile)).click();

    const panel = page.getByTestId('sales-rep-switch-panel');
    await expect(panel).toContainText('Du arbetar hos', {
      timeout: PAGE_TIMEOUT,
    });
    const own = panel.getByTestId('sales-rep-picker-own');
    await expect(own.locator('h3')).toHaveText('Ditt företag');
    await expect(own).toContainText('Nuvarande');
    await expect(own.locator('button')).toHaveCount(0);

    // A customer: a session, the banner names it, no Byt företag in the top bar.
    await openCompany(
      page,
      panel.locator('button[data-company-id]', { hasText: CUSTOMER }).first(),
    );
    const banner = page.getByTestId('sales-rep-banner');
    await expect(banner.locator('strong')).toHaveText(CUSTOMER);
    expect(await sessionCompanyName(page)).toBe(CUSTOMER);
    await expect(await switchEntry(page, isMobile)).toHaveCount(0);
    if (isMobile) {
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('mobile-nav-logout')).toBeHidden();
    }

    // Back to the own company from the banner's panel.
    await page.getByTestId('sales-rep-switch').click();
    await expect(
      panel.getByTestId('sales-rep-picker-current').locator('li'),
    ).toContainText(CUSTOMER, { timeout: PAGE_TIMEOUT });
    await openOwnCompany(page, panel);
    await expect(page.getByTestId('sales-rep-banner')).toHaveCount(0);
    expect(await sessionCompanyName(page)).toBeNull();
    await expect(await switchEntry(page, isMobile)).toBeVisible();
  });
});

test.describe('A buyer who is no rep', () => {
  test('sees no Byt företag, in the top bar or the menu', async ({
    page,
    isMobile,
  }) => {
    await login(page);
    await waitForHydration(page);

    if (isMobile) {
      await page.getByTestId('mobile-nav-trigger').click();
      await expect(page.getByTestId('mobile-nav-logout')).toBeVisible();
      await expect(page.getByTestId('mobile-nav-switch-company')).toHaveCount(
        0,
      );
    } else {
      await expect(page.getByTestId('topbar-logout')).toBeVisible();
      await expect(page.getByTestId('topbar-switch-company')).toHaveCount(0);
    }
  });
});
