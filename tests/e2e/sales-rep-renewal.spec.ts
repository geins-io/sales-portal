import { test, expect, type BrowserContext, type Page } from './fixtures';
import {
  addToCart,
  fetchCart,
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet, apiRoute } from './api-call';
import { PORTAL, loadedOn, openCompany } from './sales-rep';
import type {
  SalesRepCompaniesResponse,
  SalesRepCompany,
} from '../../shared/types/sales-rep';

/**
 * A rep's customer session lasts an hour and has no refresh token. The portal
 * renews it for the same company however long the rep was away, and sends the
 * rep to the picker when the company is no longer theirs.
 *
 * The server reads the session cookie without verifying it and renews it with
 * the rep's own token, so an expired copy of its claims stands in for an hour
 * of waiting. An expired session is always renewed before anything is sent,
 * so the copy never reaches Geins. Every step is a page load.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const COMPANY = 'Example Industri AB';
const PRODUCT = 'kopparror-12-mm-5-m-en-1057';
/** No company has this id: Geins refuses a session for it as not the rep's. */
const NO_SUCH_COMPANY = '999999';
const MADE_UP_NAME = 'Testbolaget som inte finns AB';
const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';

test.use({ storageState: { cookies: [], origins: [] } });

async function cookieOf(context: BrowserContext, name: string) {
  return (await context.cookies()).find((c) => c.name === name);
}

function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
}

/** An unsigned token with these claims; only the server's decoding reads it. */
function forged(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(claims)}.unsigned`;
}

/** Sets a cookie the server reads, next to the rep's own auth cookie. */
async function setServerCookie(
  context: BrowserContext,
  name: string,
  value: string,
) {
  const own = await cookieOf(context, 'auth_token');
  expect(own, 'the rep is not signed in').toBeTruthy();
  await context.addCookies([
    {
      name,
      value,
      domain: own!.domain,
      path: '/',
      httpOnly: true,
      secure: own!.secure,
      sameSite: own!.sameSite,
    },
  ]);
}

/** A session for `companyId` from the rep's own claims, its hour long over. */
async function expiredSessionFor(context: BrowserContext, companyId: string) {
  const own = claimsOf((await cookieOf(context, 'auth_token'))!.value);
  return forged({
    [SID]: own[SID],
    SalesRepId: own.SalesRepId,
    MemberId: companyId,
    SalesRepSession: 'True',
    exp: Math.floor(Date.now() / 1000) - 2 * 3600,
  });
}

async function settledOn(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await waitForHydration(page);
}

async function companyNamed(
  page: Page,
  name: string,
): Promise<SalesRepCompany> {
  const response = await apiGet(page.request, '/api/sales-rep/companies');
  expect(response.ok(), '/api/sales-rep/companies did not answer 200').toBe(
    true,
  );
  const companies = ((await response.json()) as SalesRepCompaniesResponse)
    .companies;
  const company = companies.find((c) => c.name === name);
  expect(company, `the test rep needs ${name}`).toBeTruthy();
  return company!;
}

test.describe("A rep's customer session over time", () => {
  outOfScopeWithoutRep('H');

  const written = new Set<string>();

  // A cart answers to its id alone, also signed out.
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
      }
    } finally {
      written.clear();
    }
  });

  test('is renewed for the same company, with the same cart, after hours away', async ({
    page,
    context,
  }) => {
    test.slow();
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    const company = await companyNamed(page, COMPANY);

    await openCompany(
      page,
      page
        .getByTestId('sales-rep-picker')
        .locator(`[data-company-id="${company.id}"]`)
        .first(),
    );
    await addToCart(page, PRODUCT);
    const cartId = (await cookieOf(context, 'cart_id'))?.value;
    expect(cartId, 'nothing reached the cart').toBeTruthy();
    written.add(cartId!);
    const lines = (await fetchCart(page)).items?.length ?? 0;
    expect(lines).toBeGreaterThan(0);

    const expired = await expiredSessionFor(context, company.id);
    await setServerCookie(context, 'sales_rep_session', expired);
    await page.goto(PORTAL);
    await settledOn(page, PORTAL);

    await expect(page.getByTestId('sales-rep-banner')).toContainText(COMPANY);
    const renewed = (await cookieOf(context, 'sales_rep_session'))?.value;
    expect(renewed).toBeTruthy();
    expect(renewed).not.toBe(expired);
    expect(claimsOf(renewed!).MemberId).toBe(company.id);
    expect((await cookieOf(context, 'cart_id'))?.value).toBe(cartId);
    expect((await fetchCart(page)).items?.length ?? 0).toBe(lines);
  });

  test('sends the rep to the picker, naming the customer, when it is no longer theirs', async ({
    page,
    context,
  }) => {
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);

    await setServerCookie(
      context,
      'sales_rep_session',
      await expiredSessionFor(context, NO_SUCH_COMPANY),
    );
    await setServerCookie(
      context,
      'sales_rep_company',
      `${NO_SUCH_COMPANY}|active|${MADE_UP_NAME}`,
    );
    await page.goto('/se/sv/');

    await settledOn(page, PICKER);
    await expect(page.getByTestId('sales-rep-picker-moved')).toContainText(
      MADE_UP_NAME,
    );
    expect(await cookieOf(context, 'sales_rep_session')).toBeUndefined();

    // The cookie, not the request that found it, carries the loss.
    await page.reload();
    await settledOn(page, PICKER);
    await expect(page.getByTestId('sales-rep-picker-moved')).toContainText(
      MADE_UP_NAME,
    );
  });

  test('sends the rep from an open tab to the picker when the customer goes', async ({
    page,
    context,
  }) => {
    test.slow();
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    const company = await companyNamed(page, COMPANY);
    await openCompany(
      page,
      page
        .getByTestId('sales-rep-picker')
        .locator(`[data-company-id="${company.id}"]`)
        .first(),
    );
    await page.goto(`/p/${PRODUCT}`);
    await waitForHydration(page);
    const addButton = page
      .locator('[data-testid="add-to-cart-button"]')
      .first();
    await expect(addButton).toBeEnabled({ timeout: 20000 });

    // The tab still shows the customer; the next request finds it gone.
    await setServerCookie(
      context,
      'sales_rep_session',
      await expiredSessionFor(context, NO_SUCH_COMPANY),
    );
    await setServerCookie(
      context,
      'sales_rep_company',
      `${NO_SUCH_COMPANY}|active|${MADE_UP_NAME}`,
    );
    await addButton.click();

    await settledOn(page, PICKER);
    await expect(page.getByTestId('sales-rep-picker-moved')).toContainText(
      MADE_UP_NAME,
    );
  });

  test('loads the picker once only while the session cannot be renewed', async ({
    page,
  }) => {
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    let refused = 0;
    await page.route(apiRoute('/api/cart'), (route) => {
      refused += 1;
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 503,
          data: { code: 'SALES_REP_SESSION_UNAVAILABLE' },
        }),
      });
    });
    let loads = 0;
    page.on('load', () => (loads += 1));

    // The page's own fetch, which the refusal handler wraps.
    await page.evaluate(async () => {
      const pageFetch = Reflect.get(globalThis, '$fetch') as (
        url: string,
        options: object,
      ) => Promise<unknown>;
      await pageFetch('/api/cart', { query: { cartId: 'any' } }).catch(
        () => null,
      );
    });

    expect(refused).toBeGreaterThan(0);
    const another = await page
      .waitForEvent('load', { timeout: 5000 })
      .catch(() => null);
    expect(another, 'the picker loaded again').toBeNull();
    expect(loads).toBe(0);
    await expect(page).toHaveURL(new RegExp(`${PICKER}$`));
  });
});

test.describe('A rep who also buys, after losing a customer', () => {
  outOfScopeWithoutRep('I');

  test.afterEach(async ({ context }) => {
    await context.clearCookies();
  });

  test('lands on the picker, not in the store as its own company', async ({
    page,
    context,
  }) => {
    await login(page, repCredentials.I);
    await waitForHydration(page);

    await setServerCookie(
      context,
      'sales_rep_session',
      await expiredSessionFor(context, NO_SUCH_COMPANY),
    );
    await setServerCookie(
      context,
      'sales_rep_company',
      `${NO_SUCH_COMPANY}|active|${MADE_UP_NAME}`,
    );
    await page.goto('/se/sv/');

    await settledOn(page, PICKER);
    await expect(page.getByTestId('sales-rep-picker-moved')).toContainText(
      MADE_UP_NAME,
    );

    await page.goto('/se/sv/');
    await settledOn(page, PICKER);
  });
});
