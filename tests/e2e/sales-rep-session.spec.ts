import { test, expect, type Page } from './fixtures';
import {
  addToCart,
  fetchCart,
  fetchProductPrice,
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { PORTAL, openCompany } from './sales-rep';
import type {
  SalesRepCompaniesResponse,
  SalesRepCompany,
} from '../../shared/types/sales-rep';

/**
 * A rep who buys for no company works for one customer at a time: picking a
 * company starts a session for it, switching starts one for the next, and
 * each company keeps its own cart. Two of the test rep's companies are used;
 * the product is one that sonoralab prices for one of them only.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const FIRST = 'Sonora Lab AB';
const SECOND = 'Example Industri AB';
/** Sonora Lab AB has a customer price on it; Example Industri AB does not. */
const PRICED = 'kopparror-12-mm-5-m-en-1057';

// Every test signs its rep in itself, in one fresh browser.
test.use({ storageState: { cookies: [], origins: [] } });

async function companiesOf(page: Page): Promise<SalesRepCompany[]> {
  const response = await apiGet(page.request, '/api/sales-rep/companies');
  expect(response.ok(), '/api/sales-rep/companies did not answer 200').toBe(
    true,
  );
  return ((await response.json()) as SalesRepCompaniesResponse).companies;
}

/** The company `/api/auth/me` says the rep works for, or null. */
async function sessionCompanyId(page: Page): Promise<string | null> {
  const response = await apiGet(page.request, '/api/auth/me');
  expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
  return (await response.json())?.salesRep?.sessionCompany?.id ?? null;
}

async function cookie(page: Page, name: string): Promise<string | undefined> {
  return (await page.context().cookies()).find((c) => c.name === name)?.value;
}

/**
 * Waits until the page is `path` and done hydrating. A goto that leaves a Nuxt
 * page mid-hydration cancels its lazy chunks, and Nuxt then reloads that page,
 * which interrupts the goto.
 */
async function settledOn(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await waitForHydration(page);
}

/**
 * From the picker, open `company` and land on its customer portal. Answers
 * the `cart_id` Set-Cookie of the session start: null when it set none.
 */
async function workFor(
  page: Page,
  company: SalesRepCompany,
): Promise<string | null> {
  await page.goto(PICKER);
  await settledOn(page, PICKER);
  const started = await openCompany(
    page,
    page
      .getByTestId('sales-rep-picker')
      .locator(`[data-company-id="${company.id}"]`)
      .first(),
  );
  const cartCookie = (await started.headersArray()).find(
    (h) =>
      h.name.toLowerCase() === 'set-cookie' && h.value.startsWith('cart_id='),
  );
  expect(await sessionCompanyId(page)).toBe(company.id);
  return cartCookie?.value ?? null;
}

test.describe("Sales rep working for a customer's company", () => {
  outOfScopeWithoutRep('H');

  const written = new Set<string>();

  // A cart answers to its id alone, also signed out, so it is emptied after
  // the rep's own sign-in and sessions are gone.
  test.afterEach(async ({ page, context }) => {
    try {
      await context.clearCookies();
      for (const cartId of written) {
        const response = await apiGet(page.request, '/api/cart', {
          params: { cartId },
        });
        if (!response.ok()) continue;
        const items: { id?: string }[] = (await response.json())?.items ?? [];
        for (const { id } of items) {
          if (!id) continue;
          await page.request.delete('/api/cart/items', {
            params: { cartId, itemId: id },
          });
        }
        const after = await apiGet(page.request, '/api/cart', {
          params: { cartId },
        });
        expect(
          (await after.json())?.items ?? [],
          `cart ${cartId} was not emptied`,
        ).toHaveLength(0);
      }
    } finally {
      written.clear();
    }
  });

  test('picks, shops, switches, switches back and signs out', async ({
    page,
  }) => {
    test.slow();
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const companies = await companiesOf(page);
    const first = companies.find((c) => c.name === FIRST);
    const second = companies.find((c) => c.name === SECOND);
    expect(first, `the test rep needs ${FIRST}`).toBeTruthy();
    expect(second, `the test rep needs ${SECOND}`).toBeTruthy();

    // Pick: the store opens for the company, at its own prices.
    await workFor(page, first!);
    const firstPrice = await fetchProductPrice(page, PRICED);
    await addToCart(page, PRICED);
    const firstCart = await cookie(page, 'cart_id');
    expect(firstCart, 'adding gave the company no cart').toBeTruthy();
    written.add(firstCart!);
    expect((await fetchCart(page)).items).toHaveLength(1);

    // Switch: the next company's prices, and none of the first one's cart.
    // The cart store would also drop a cart Geins refuses, so the switch's
    // own answer is checked: it deletes the cookie rather than keep the cart.
    expect(await workFor(page, second!)).toMatch(/^cart_id=;.*Max-Age=0/);
    expect(
      (await fetchProductPrice(page, PRICED)).incVat,
      `${FIRST} and ${SECOND} should see different prices on ${PRICED}`,
    ).not.toBe(firstPrice.incVat);
    expect(
      await cookie(page, 'cart_id'),
      `${SECOND} was given a cart, so ${FIRST}'s cart followed the rep`,
    ).toBeUndefined();

    // Switch back: the first company's cart is there again.
    expect(await workFor(page, first!)).toMatch(
      new RegExp(`^cart_id=${firstCart};`),
    );
    expect(await cookie(page, 'cart_id')).toBe(firstCart);
    const cart = await fetchCart(page);
    expect(cart.items).toHaveLength(1);
    expect((await fetchProductPrice(page, PRICED)).incVat).toBe(
      firstPrice.incVat,
    );

    // Sign out, from the picker as a rep does: the session ends with the
    // rep's own sign-in.
    await page.goto(PICKER);
    await settledOn(page, PICKER);
    await page.locator('[data-testid="sales-rep-sign-out"]').first().click();
    await page.waitForURL((url) => !url.pathname.includes('/sales-rep/'));
    expect(await cookie(page, 'auth_token')).toBeUndefined();
    expect(await cookie(page, 'sales_rep_session')).toBeUndefined();
    const me = await apiGet(page.request, '/api/auth/me');
    expect((await me.json()).user).toBeNull();
  });

  test('a rep working for a company may open the picker, and every store page', async ({
    page,
  }) => {
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const [company] = await companiesOf(page);

    await workFor(page, company!);
    await page.goto('/se/sv/');
    await settledOn(page, '/se/sv/');
    await page.goto(PICKER);
    await settledOn(page, PICKER);
    await expect(page.getByTestId('sales-rep-picker')).toBeVisible();
  });

  test('a rep working for a company is offered no list or favourite', async ({
    page,
  }) => {
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const [company] = await companiesOf(page);
    await workFor(page, company!);

    // The page redirects to its canonical URL, under its category.
    await page.goto(`/se/sv/p/${PRICED}`);
    await settledOn(page, `/${PRICED}`);
    await expect(page.getByTestId('pdp-print')).toBeVisible();
    await expect(page.getByTestId('pdp-add-to-lists')).toHaveCount(0);
    await expect(page.getByTestId('pdp-save-favourite')).toHaveCount(0);

    await page.goto('/se/sv/products');
    await settledOn(page, '/se/sv/products');
    await expect(page.getByTestId('product-card').first()).toBeVisible();
    await expect(page.getByTestId('wishlist-button')).toHaveCount(0);
  });

  test("a rep working for a company has the Orders and Quotations tabs and is kept out of the company's own pages", async ({
    page,
  }) => {
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const [company] = await companiesOf(page);

    // Two tabs; the start page itself has none.
    await workFor(page, company!);
    const tabs = page.getByTestId('portal-tabs').getByRole('link');
    await expect(tabs).toHaveCount(2);
    expect(
      await tabs.evaluateAll((links) =>
        links.map((link) => link.getAttribute('href')),
      ),
    ).toEqual([`${PORTAL}/orders`, `${PORTAL}/quotations`]);

    // No stat card leads to the organisation, and the welcome card has no
    // favourites or account link.
    await expect(page.getByTestId('overview-stats')).toBeVisible();
    await expect(page.locator(`a[href^="${PORTAL}/organisation"]`)).toHaveCount(
      0,
    );
    const welcome = page.getByTestId('portal-welcome');
    await expect(
      welcome.locator(
        `a[href^="${PORTAL}/favorites"], a[href^="${PORTAL}/account"]`,
      ),
    ).toHaveCount(0);

    // A direct link lands on the portal start instead.
    for (const path of [
      `${PORTAL}/organisation/persons`,
      `${PORTAL}/organisation`,
      `${PORTAL}/products`,
      `${PORTAL}/lists`,
      `${PORTAL}/saved-lists/1`,
      `${PORTAL}/favorites`,
      `${PORTAL}/account`,
    ]) {
      await page.goto(path);
      await settledOn(page, PORTAL);
    }
  });
});
