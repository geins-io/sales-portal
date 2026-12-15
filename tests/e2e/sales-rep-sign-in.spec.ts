import { test, expect, type Page } from './fixtures';
import {
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { loadedOn, openOwnCompany } from './sales-rep';

/**
 * A sales rep signs in through the ordinary login form. `H` signs in as a rep
 * only and sees no store page until a customer is chosen; `I` is a rep who is
 * also a buyer and chooses between their own company and a customer.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';

// Every test signs its rep in itself, in one fresh browser.
test.use({ storageState: { cookies: [], origins: [] } });

/**
 * Waits until the page is `path` and done hydrating. A goto that leaves a Nuxt
 * page mid-hydration cancels its lazy chunks, and Nuxt then reloads that page,
 * which interrupts the goto.
 */
async function settledOn(page: Page, path: string, message?: string) {
  await expect(page, message).toHaveURL(new RegExp(`${path}$`));
  await waitForHydration(page);
}

/** `/api/auth/me` after sign-in; it must answer 200 with a user. */
async function signedInAs(page: Page) {
  const response = await apiGet(page.request, '/api/auth/me');
  expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
  const me = await response.json();
  expect(me?.user, 'signed in, but /api/auth/me returned no user').toBeTruthy();
  return me;
}

test.describe('Sales rep sign-in: a rep-only login', () => {
  outOfScopeWithoutRep('H');

  test('signs in and lands on choosing a customer, with the rep and organisation', async ({
    page,
  }) => {
    await login(page, repCredentials.H);

    await loadedOn(page, PICKER);
    const me = await signedInAs(page);
    expect(me.salesRep?.buysForOwnCompany).toBe(false);
    expect(me.salesRep?.organization?.name).toBeTruthy();
    await expect(page.locator('h1')).toBeVisible();
    await expect(
      page.getByText(me.salesRep.organization.name, { exact: false }),
    ).toBeVisible();
  });

  test('reaches no store, cart, checkout or portal page', async ({ page }) => {
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);

    for (const path of [
      '/se/sv/',
      '/se/sv/products',
      '/se/sv/cart',
      '/se/sv/checkout',
      '/se/sv/portal',
      '/se/sv/portal/orders',
    ]) {
      await page.goto(path);
      await settledOn(page, PICKER, `${path} was not refused`);
    }
  });

  test('signs out from choosing a customer', async ({ page }) => {
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);

    await page.locator('[data-testid="sales-rep-sign-out"]').first().click();

    await page.waitForURL((url) => !url.pathname.includes('/sales-rep/'));
    const me = await (await apiGet(page.request, '/api/auth/me')).json();
    expect(me.user).toBeNull();
  });
});

test.describe('Sales rep sign-in: a rep who also buys', () => {
  outOfScopeWithoutRep('I');

  test('signs in to choosing where to work, then keeps the portal and the cart of their own company', async ({
    page,
  }) => {
    await login(page, repCredentials.I);
    await loadedOn(page, PICKER);

    const me = await signedInAs(page);
    expect(me.salesRep?.buysForOwnCompany).toBe(true);
    expect(me.salesRepChoosing).toBe(true);
    await expect(page.locator('h1')).toHaveText('Välj var du vill arbeta');
    await expect(
      page.getByTestId('sales-rep-picker-own').locator('h3'),
    ).toHaveText('Ditt företag');

    // Nowhere chosen yet: the store stays closed.
    await page.goto('/se/sv/portal');
    await settledOn(page, PICKER);

    await openOwnCompany(page);
    expect((await signedInAs(page)).salesRepChoosing).toBeUndefined();
    await expect(page.getByTestId('sales-rep-banner')).toHaveCount(0);
    for (const path of ['/se/sv/portal', '/se/sv/cart']) {
      await page.goto(path);
      await settledOn(page, path);
    }
  });
});
