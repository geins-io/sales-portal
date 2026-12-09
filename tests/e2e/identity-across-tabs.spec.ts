import { test, expect, type BrowserContext, type Page } from './fixtures';
import {
  fetchCart,
  login,
  outOfScope,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet, apiRoute, isApiCall } from './api-call';
import { PORTAL, loadedOn, openCompany } from './sales-rep';
import type {
  SalesRepCompaniesResponse,
  SalesRepCompany,
} from '../../shared/types/sales-rep';

/**
 * Tabs share the browser's cookies. When another tab signs in, out, or
 * switches customer, a tab still showing the previous identity has its writes
 * refused and says who is signed in now, without a click. A tab's own sign-in
 * changes, and two tabs on one identity, are never refused.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const FIRST = 'Sonora Lab AB';
const SECOND = 'Example Industri AB';
/** A product both test companies and the test buyers can buy. */
const PRODUCT = 'kopparror-12-mm-5-m-en-1057';
const PRODUCT_PATH = `/se/sv/p/${PRODUCT}`;
const DIALOG = 'identity-changed';

const buyer = (letter: '' | '_F') => ({
  username: process.env[`E2E_USERNAME${letter}`] ?? '',
  password: process.env[`E2E_PASSWORD${letter}`] ?? '',
});
const BUYER_A = buyer('');
const BUYER_B = buyer('_F');

// Every test signs in itself, in one fresh browser.
test.use({ storageState: { cookies: [], origins: [] } });

async function cookieOf(context: BrowserContext, name: string) {
  return (await context.cookies()).find((c) => c.name === name);
}

async function settledOn(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await waitForHydration(page);
}

async function companiesOf(page: Page): Promise<SalesRepCompany[]> {
  const response = await apiGet(page.request, '/api/sales-rep/companies');
  expect(response.ok(), '/api/sales-rep/companies did not answer 200').toBe(
    true,
  );
  return ((await response.json()) as SalesRepCompaniesResponse).companies;
}

async function companyNamed(page: Page, name: string) {
  const company = (await companiesOf(page)).find((c) => c.name === name);
  expect(company, `the test rep needs ${name}`).toBeTruthy();
  return company!;
}

/** From the picker, a full page load into the company's portal. */
async function workFor(page: Page, company: SalesRepCompany): Promise<void> {
  await page.goto(PICKER);
  await settledOn(page, PICKER);
  await openCompany(
    page,
    page
      .getByTestId('sales-rep-picker')
      .locator(`[data-company-id="${company.id}"]`)
      .first(),
  );
}

/** Continues from the dialog: the newest identity's portal loads. */
async function continueToPortal(page: Page): Promise<void> {
  const loaded = page.waitForEvent('load');
  await page.getByTestId('identity-changed-continue').click();
  await loaded;
  await loadedOn(page, PORTAL);
}

/**
 * Signs in on the login page and waits for the reload that follows. The
 * login page moves off `/login` before that reload arrives.
 */
async function signIn(
  page: Page,
  credentials: { username: string; password: string },
): Promise<void> {
  await page.goto('/se/sv/login');
  await waitForHydration(page);
  await page.getByTestId('login-email').fill(credentials.username);
  await page.getByTestId('login-password').fill(credentials.password);
  const reloaded = page.waitForEvent('load', { timeout: 30000 });
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/auth/login') && r.request().method() === 'POST',
    ),
    page.getByTestId('login-submit').click(),
  ]);
  expect(response.ok(), 'sign-in failed: check the E2E_USERNAME* pairs').toBe(
    true,
  );
  await page.waitForURL((url) => !url.pathname.includes('/login'));
  await reloaded;
  await waitForHydration(page);
}

/** A sign-out as the header's button does it: the next page load announces it. */
async function signOutAndLoad(page: Page): Promise<void> {
  const response = await page.request.post('/api/auth/logout');
  expect(response.ok(), 'sign-out did not answer 200').toBe(true);
  // WebKit does not carry the request's cookie deletions into the browser.
  await page.context().clearCookies({
    name: /^(auth_token|refresh_token|session_only|cart_id)$/,
  });
  await page.goto('/se/sv/');
  await waitForHydration(page);
}

/**
 * A write sent by the page itself, through its own fetch and so with the
 * identity the page was rendered for. Answers the status and the code.
 */
async function pageWrite(
  page: Page,
  url: string,
  body: Record<string, unknown>,
): Promise<{ status: number; code: unknown }> {
  return page.evaluate(
    async ([url, body]) => {
      const pageFetch = Reflect.get(globalThis, '$fetch') as (
        url: string,
        options: object,
      ) => Promise<unknown>;
      try {
        await pageFetch(url, { method: 'POST', body });
        return { status: 200, code: null };
      } catch (error) {
        const failed = error as {
          statusCode?: number;
          data?: { data?: { code?: unknown } };
        };
        return {
          status: failed.statusCode ?? 0,
          code: failed.data?.data?.code ?? null,
        };
      }
    },
    [url, body] as const,
  );
}

/** The SKU the add-to-cart button on the product page adds. */
async function skuIdOf(page: Page): Promise<number> {
  const response = await apiGet(page.request, `/api/products/${PRODUCT}`);
  expect(response.ok(), `/api/products/${PRODUCT} did not answer 200`).toBe(
    true,
  );
  const product = await response.json();
  const skuId = (product?.skus ?? product?.product?.skus)?.[0]?.skuId;
  expect(skuId, `${PRODUCT} has no SKU`).toBeTruthy();
  return skuId;
}

/** The lines of the browser's cart now, or 0 with no cart. */
async function cartLines(context: BrowserContext, page: Page) {
  if (!(await cookieOf(context, 'cart_id'))) return 0;
  return (await fetchCart(page)).items?.length ?? 0;
}

/**
 * From now on: the tab's own top-level navigations (a redirect is part of the
 * one it follows) and the status of each identity check it makes.
 */
function watchTab(page: Page): { reloads: number; checks: number[] } {
  const seen = { reloads: 0, checks: [] as number[] };
  page.on('request', (request) => {
    if (
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame() &&
      !request.redirectedFrom()
    ) {
      seen.reloads += 1;
    }
  });
  page.on('response', (response) => {
    if (
      isApiCall(response.url(), '/api/auth/identity') &&
      response.request().method() === 'GET'
    ) {
      seen.checks.push(response.status());
    }
  });
  return seen;
}

/** Records whether the identity dialog ever appears, across reloads. */
async function watchForDialog(page: Page): Promise<() => boolean> {
  let shown = false;
  await page.exposeFunction('identityDialogShown', () => {
    shown = true;
  });
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="identity-changed"]')) {
        (Reflect.get(window, 'identityDialogShown') as () => void)?.();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  return () => shown;
}

async function navigationType(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () =>
      (
        performance.getEntriesByType('navigation')[0] as
          PerformanceNavigationTiming | undefined
      )?.type,
  );
}

/** Hides the page and shows it again, as a tab switch does. */
async function showAgain(page: Page): Promise<void> {
  for (const state of ['hidden', 'visible']) {
    await page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => state,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
}

async function clickAddToCart(page: Page) {
  const button = page.getByTestId('add-to-cart-button').first();
  await expect(button).toBeEnabled({ timeout: 20000 });
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.startsWith('/api/cart') &&
        r.request().method() !== 'GET',
    ),
    button.click(),
  ]);
  // The cart drawer opens over the page once the add answers; the next add
  // needs the button.
  const drawer = page.getByRole('dialog').filter({ hasText: 'Varukorg' });
  const opened = await drawer
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (opened) {
    await drawer.getByRole('button', { name: 'Stäng' }).click();
    await expect(drawer).toBeHidden();
  }
  return response;
}

const written = new Set<string>();

// A cart answers to its id alone, also signed out.
test.afterEach(async ({ page, context }) => {
  try {
    const cartId = (await cookieOf(context, 'cart_id'))?.value;
    if (cartId) written.add(cartId);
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

test.describe("A buyer's own writes are never refused", () => {
  outOfScope(
    !(BUYER_A.username && BUYER_A.password),
    'no-credentials',
    'needs E2E_USERNAME / E2E_PASSWORD',
  );

  test('after the sign-in rotates its token on the write itself', async ({
    page,
    context,
  }) => {
    await signIn(page, BUYER_A);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    await context.clearCookies({ name: 'auth_token' });

    const response = await clickAddToCart(page);

    expect(response.ok(), `the add answered ${response.status()}`).toBe(true);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
  });

  test('after register, which does not reload the page', async ({ page }) => {
    // The suite creates no accounts: register is answered by a real sign-in.
    await page.route(apiRoute('/api/auth/register'), async (route) => {
      const signedIn = await page.request.post('/api/auth/login', {
        data: { username: BUYER_A.username, password: BUYER_A.password },
      });
      const me = await apiGet(page.request, '/api/auth/me');
      const { user } = await signedIn.json();
      const { identity } = await me.json();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user, identity, expiresAt: null }),
      });
    });
    await page.goto(
      `/se/sv/login?tab=register&redirect=${encodeURIComponent(PRODUCT_PATH)}`,
    );
    await waitForHydration(page);
    let loads = 0;
    page.on('load', () => (loads += 1));
    for (const [field, value] of [
      ['email', 'new-buyer@example.com'],
      ['password', 'a-long-password-1'],
      ['firstName', 'New'],
      ['lastName', 'Buyer'],
      ['company', 'New Buyer AB'],
    ]) {
      await page.getByTestId(`register-${field}`).fill(value!);
    }
    await page.getByTestId('register-submit').click();
    await expect(page).toHaveURL(new RegExp(`${PRODUCT_PATH}$`));

    const response = await clickAddToCart(page);

    expect(response.ok(), `the add answered ${response.status()}`).toBe(true);
    expect(loads, 'register reloaded the page').toBe(0);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
  });

  test('in two tabs of the same buyer', async ({ page, context }) => {
    await signIn(page, BUYER_A);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    const second = await context.newPage();
    await second.goto(PRODUCT_PATH);
    await waitForHydration(second);

    for (const tab of [page, second, page]) {
      await showAgain(tab);
      const response = await clickAddToCart(tab);
      expect(response.ok(), `the add answered ${response.status()}`).toBe(true);
    }
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
    await expect(second.getByTestId(DIALOG)).toHaveCount(0);
  });

  test('when a guest tab signs in itself', async ({ page }) => {
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);

    await signIn(page, BUYER_A);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);

    expect((await clickAddToCart(page)).ok()).toBe(true);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
  });

  test('an expired sign-in goes to sign-in as before, with no dialog', async ({
    page,
    context,
  }) => {
    await signIn(page, BUYER_A);
    await page.goto(PORTAL);
    await waitForHydration(page);
    const refresh = await cookieOf(context, 'refresh_token');
    expect(refresh, 'no refresh token').toBeTruthy();
    await context.clearCookies({ name: 'auth_token' });
    await context.addCookies([{ ...refresh!, value: 'refused-by-geins' }]);

    const answer = await pageWrite(page, '/api/quotes/drafts', {
      name: 'e2e-expired',
    });

    expect(answer).toEqual({ status: 401, code: 'SESSION_EXPIRED' });
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
  });
});

test.describe('A rep tab after the rep switched customer in another tab', () => {
  outOfScopeWithoutRep('H');
  test.use({ expectsIdentityChange: true });

  test('learns of it without a click, and its writes are refused', async ({
    page,
    context,
  }) => {
    test.slow();
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const first = await companyNamed(page, FIRST);
    const second = await companyNamed(page, SECOND);
    await workFor(page, first);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    const skuId = await skuIdOf(page);

    const other = await context.newPage();
    await workFor(other, second);
    const linesBefore = await cartLines(context, other);

    const dialog = page.getByTestId(DIALOG);
    await expect(dialog).toContainText(
      `Du arbetar nu för ${SECOND} i en annan flik`,
    );
    const cartId = (await cookieOf(context, 'cart_id'))?.value ?? 'none';
    expect(
      await pageWrite(page, '/api/cart/items', { cartId, skuId, quantity: 1 }),
    ).toEqual({ status: 409, code: 'IDENTITY_CHANGED' });
    expect(await cartLines(context, other)).toBe(linesBefore);

    await continueToPortal(page);
    await expect(page.getByTestId('sales-rep-banner')).toContainText(SECOND);
  });

  test('names the newest customer after two switches, and goes there', async ({
    page,
    context,
  }) => {
    test.slow();
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const [first, second, third] = await companiesOf(page);
    expect(third, 'the test rep needs three companies').toBeTruthy();
    await workFor(page, first!);

    const other = await context.newPage();
    await workFor(other, second!);
    const dialog = page.getByTestId(DIALOG);
    await expect(dialog).toContainText(
      `Du arbetar nu för ${second!.name} i en annan flik`,
    );

    await workFor(other, third!);
    await expect(dialog).toContainText(
      `Du arbetar nu för ${third!.name} i en annan flik`,
    );
    await expect(page.getByTestId('identity-changed-continue')).toHaveText(
      `Fortsätt för ${third!.name}`,
    );

    await continueToPortal(page);
    await expect(page.getByTestId('sales-rep-banner')).toContainText(
      third!.name,
    );
  });

  test('closes its dialog when the rep switches back, and writes again', async ({
    page,
    context,
  }) => {
    test.slow();
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const first = await companyNamed(page, FIRST);
    const second = await companyNamed(page, SECOND);
    await workFor(page, first);

    const other = await context.newPage();
    await workFor(other, second);
    const dialog = page.getByTestId(DIALOG);
    await expect(dialog).toContainText(
      `Du arbetar nu för ${SECOND} i en annan flik`,
    );

    await workFor(other, first);
    await expect(dialog).toHaveCount(0);
    expect(await pageWrite(page, '/api/cart', {})).toEqual({
      status: 200,
      code: null,
    });
  });

  test('learns of it on becoming visible, without the broadcast', async ({
    page,
    context,
  }) => {
    test.slow();
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'BroadcastChannel');
    });
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    const first = await companyNamed(page, FIRST);
    const second = await companyNamed(page, SECOND);
    await workFor(page, first);

    const other = await context.newPage();
    await workFor(other, second);
    await page.waitForTimeout(1000);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);

    await showAgain(page);

    await expect(page.getByTestId(DIALOG)).toContainText(
      `Du arbetar nu för ${SECOND} i en annan flik`,
    );
  });
});

test.describe('A buyer tab after the buyer changed in another tab', () => {
  outOfScope(
    ![BUYER_A, BUYER_B].every((c) => c.username && c.password),
    'no-credentials',
    'needs E2E_USERNAME and E2E_USERNAME_F with their passwords',
  );
  test.use({ expectsIdentityChange: true });

  test('reloads a public page in place, signed out, with no dialog', async ({
    page,
    context,
  }) => {
    const dialogShown = await watchForDialog(page);
    await signIn(page, BUYER_A);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    const url = page.url();

    const reloaded = page.waitForEvent('load', { timeout: 20000 });
    const other = await context.newPage();
    await signOutAndLoad(other);
    await reloaded;
    await waitForHydration(page);

    expect(page.url()).toBe(url);
    expect(await navigationType(page)).toBe('reload');
    await expect(page.getByTestId('topbar-login')).toBeVisible();
    expect(dialogShown(), 'the dialog opened').toBe(false);
  });

  for (const start of [PORTAL, PRODUCT_PATH]) {
    test(`reloads once after a sign-out elsewhere, whatever tells it again (${start})`, async ({
      page,
      context,
    }) => {
      test.slow();
      const other = await context.newPage();
      await signIn(other, BUYER_B);
      const skuId = await skuIdOf(other);
      await page.goto(start);
      await waitForHydration(page);
      // The product page settles on its canonical URL.
      const startUrl = page.url();
      const watch = watchTab(page);

      // The reloaded document's own load: registered before the sign-out,
      // so it is never the old document's, already loaded.
      const reloaded = page.waitForEvent('load', { timeout: 20000 });
      await signOutAndLoad(other);
      await expect.poll(() => watch.reloads, { timeout: 20000 }).toBe(1);
      await reloaded;
      await waitForHydration(page);
      if (start === PORTAL) {
        await expect(page).toHaveURL(
          (url) =>
            url.pathname === '/se/sv/login' &&
            url.searchParams.get('redirect') === PORTAL,
        );
      } else {
        expect(page.url()).toBe(startUrl);
      }

      // Every trigger again on the reloaded page, each with its own check.
      // The page's first visibility check is not throttled, so it goes last.
      const triggers: [string, () => Promise<unknown>][] = [
        [
          'a broadcast of another identity',
          () =>
            other.evaluate(() =>
              new BroadcastChannel('portal-identity').postMessage({
                identity: 'ffffffffffffffff.ffffffffffffffff',
              }),
            ),
        ],
        [
          'a pageshow from the back-forward cache',
          () =>
            page.evaluate(() =>
              window.dispatchEvent(
                new PageTransitionEvent('pageshow', { persisted: true }),
              ),
            ),
        ],
        ['becoming visible', () => showAgain(page)],
      ];
      const answers: string[] = [];
      for (const [name, fire] of triggers) {
        const checked = page.waitForResponse(
          (response) =>
            isApiCall(response.url(), '/api/auth/identity') &&
            response.request().method() === 'GET',
          { timeout: 10000 },
        );
        await fire();
        const check = await checked;
        answers.push(`${name}: ${check.status()}`);
        // A reload, had the check asked for one, starts as its answer lands.
        await page.waitForTimeout(1500);
        expect(watch.reloads, `navigations of tab B after ${name}`).toBe(1);
      }
      const write = await pageWrite(page, '/api/cart/items', {
        cartId: 'any',
        skuId,
        quantity: 1,
      });
      await page.waitForTimeout(1500);

      expect(watch.reloads, 'navigations of tab B after the write').toBe(1);
      expect(answers).toEqual(triggers.map(([name]) => `${name}: 200`));
      expect(write.code).not.toBe('IDENTITY_CHANGED');
      await expect(page.getByTestId(DIALOG)).toHaveCount(0);
    });
  }

  test('keeps sending a portal tab to sign-in: out, in, out, in, out', async ({
    page,
    context,
  }) => {
    test.slow();
    // Buyer F, so the account E2E_USERNAME stays free for people testing.
    const other = await context.newPage();
    await signIn(other, BUYER_B);

    for (let round = 1; round <= 3; round += 1) {
      // Tab B on the portal, rendered for the buyer: loaded afresh each
      // round, as a person going back to it does.
      await page.goto(PORTAL);
      await settledOn(page, PORTAL);

      const watch = watchTab(page);
      await signOutAndLoad(other);

      await expect(page, `round ${round}: tab B stayed`).toHaveURL(
        (url) =>
          url.pathname === '/se/sv/login' &&
          url.searchParams.get('redirect') === PORTAL,
        { timeout: 20000 },
      );
      await waitForHydration(page);
      await page.waitForTimeout(2000);
      expect(watch.reloads, `round ${round}: navigations of tab B`).toBe(1);
      await expect(page.getByTestId(DIALOG)).toHaveCount(0);
      if (round < 3) await signIn(other, BUYER_B);
    }
  });

  test('sends a portal page to sign-in, with the way back', async ({
    page,
    context,
  }) => {
    const dialogShown = await watchForDialog(page);
    await signIn(page, BUYER_A);
    await page.goto(PORTAL);
    await waitForHydration(page);

    const other = await context.newPage();
    await signOutAndLoad(other);

    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/se/sv/login' &&
        url.searchParams.get('redirect') === PORTAL,
    );
    expect(dialogShown(), 'the dialog opened').toBe(false);
  });

  test('refuses a write, then reloads in place, without the broadcast', async ({
    page,
    context,
  }) => {
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'BroadcastChannel');
    });
    const dialogShown = await watchForDialog(page);
    await signIn(page, BUYER_A);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    const url = page.url();
    const skuId = await skuIdOf(page);

    const other = await context.newPage();
    await signOutAndLoad(other);
    const reloaded = page.waitForEvent('load', { timeout: 20000 });
    const answer = await pageWrite(page, '/api/cart/items', {
      cartId: 'any',
      skuId,
      quantity: 1,
    });
    await reloaded;
    await waitForHydration(page);

    expect(answer).toEqual({ status: 409, code: 'IDENTITY_CHANGED' });
    expect(page.url()).toBe(url);
    await expect(page.getByTestId('topbar-login')).toBeVisible();
    expect(dialogShown(), 'the dialog opened').toBe(false);
  });

  test('names the buyer signed in now, and refuses its writes', async ({
    page,
    context,
  }) => {
    test.slow();
    await signIn(page, BUYER_A);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    const skuId = await skuIdOf(page);

    // Straight from A to B: no page in between loads signed out, which
    // would tell the first tab "signed out" first.
    const other = await context.newPage();
    const signedIn = await other.request.post('/api/auth/login', {
      data: { username: BUYER_B.username, password: BUYER_B.password },
    });
    expect(signedIn.ok(), 'the sign-in of buyer B failed').toBe(true);
    await other.goto('/se/sv/');
    await waitForHydration(other);
    const linesBefore = await cartLines(context, other);

    await expect(page.getByTestId(DIALOG)).toContainText(
      `Du är nu inloggad som ${BUYER_B.username} i en annan flik`,
    );
    const cartId = (await cookieOf(context, 'cart_id'))?.value ?? 'none';
    expect(
      await pageWrite(page, '/api/cart/items', { cartId, skuId, quantity: 1 }),
    ).toEqual({ status: 409, code: 'IDENTITY_CHANGED' });
    expect(await cartLines(context, other)).toBe(linesBefore);
  });
});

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

for (const rep of ['H', 'I'] as const) {
  test.describe(`A rep tab whose customer is gone (rep ${rep})`, () => {
    outOfScopeWithoutRep(rep);

    // The tripwire stays on: the lost customer is never "signed in as".
    test("answers the lost customer, never 'inloggad som'", async ({
      page,
      context,
    }) => {
      test.slow();
      await login(page, repCredentials[rep]);
      await waitForHydration(page);
      const [first] = await companiesOf(page);
      expect(first, `test rep ${rep} holds no company`).toBeTruthy();
      // As the picker's hand-over does; a rep who buys has no picker on main.
      const started = await page.request.post('/api/sales-rep/session', {
        data: { companyId: first!.id },
      });
      expect(started.ok(), 'the customer session did not start').toBe(true);
      await page.goto(PRODUCT_PATH);
      await waitForHydration(page);
      const skuId = await skuIdOf(page);

      // The end state once access to the company ended: no session, the
      // company kept as lost.
      await context.clearCookies({ name: 'sales_rep_session' });
      await setServerCookie(
        context,
        'sales_rep_company',
        encodeURIComponent(`${first!.id}|lost|${first!.name}`),
      );
      const answer = await pageWrite(page, '/api/cart/items', {
        cartId: 'any',
        skuId,
        quantity: 1,
      });

      expect(answer).toEqual({ status: 409, code: 'SALES_REP_CUSTOMER_GONE' });
      await settledOn(page, PICKER);
      await expect(page.getByTestId(DIALOG)).toHaveCount(0);
      await expect(page.getByText(/i en annan flik/)).toHaveCount(0);
    });
  });
}

test.describe('A rep tab on the request that finds its customer gone', () => {
  outOfScopeWithoutRep('H');

  test('answers the lost customer, not a changed identity', async ({
    page,
    context,
  }) => {
    test.slow();
    await login(page, repCredentials.H);
    await settledOn(page, PICKER);
    await workFor(page, await companyNamed(page, FIRST));
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    const skuId = await skuIdOf(page);

    // A session for a company no rep holds, its hour over: the write's own
    // request renews it and is refused.
    const own = JSON.parse(
      Buffer.from(
        (await cookieOf(context, 'auth_token'))!.value.split('.')[1]!,
        'base64url',
      ).toString(),
    );
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const forged = `${part({ alg: 'none' })}.${part({
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid':
        own['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid'],
      SalesRepId: own.SalesRepId,
      MemberId: '999999',
      SalesRepSession: 'True',
      exp: Math.floor(Date.now() / 1000) - 2 * 3600,
    })}.unsigned`;
    await setServerCookie(context, 'sales_rep_session', forged);
    await setServerCookie(
      context,
      'sales_rep_company',
      encodeURIComponent('999999|active|Testbolaget som inte finns AB'),
    );

    const answer = await pageWrite(page, '/api/cart/items', {
      cartId: 'any',
      skuId,
      quantity: 1,
    });

    expect(answer).toEqual({ status: 409, code: 'SALES_REP_CUSTOMER_GONE' });
    await settledOn(page, PICKER);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
  });
});

/**
 * The dialog's button is what a click at its centre lands on, and focus is
 * inside the dialog: no panel's overlay is stacked above it.
 */
async function expectOnTop(page: Page): Promise<void> {
  const dialog = page.getByTestId(DIALOG);
  await expect(dialog).toBeVisible();
  const button = page.getByTestId('identity-changed-continue');
  await expect
    .poll(() =>
      button.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return el.contains(hit);
      }),
    )
    .toBe(true);
  expect(
    await dialog.evaluate((el) => el.contains(document.activeElement)),
    'focus is not in the dialog',
  ).toBe(true);
}

test.describe('A tab with a panel open when another tab signs in', () => {
  outOfScope(
    ![BUYER_A, BUYER_B].every((c) => c.username && c.password),
    'no-credentials',
    'needs E2E_USERNAME and E2E_USERNAME_F with their passwords',
  );
  test.use({ expectsIdentityChange: true });

  test('shows the dialog above the sign-in panel, and continues', async ({
    page,
    context,
  }) => {
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    await page.getByTestId('topbar-login').click();
    const panel = page.getByTestId('auth-sheet');
    await expect(panel).toBeVisible();
    // Leaving the empty e-mail field shows its error, which moves this button
    // between mouse down and up: focus it first.
    const forgot = panel.getByTestId('login-forgot-password');
    await forgot.focus();
    await forgot.click();
    await expect(panel.getByTestId('forgot-form')).toBeVisible();

    const other = await context.newPage();
    await signIn(other, BUYER_A);

    await expect(page.getByTestId(DIALOG)).toContainText(
      `Du är nu inloggad som ${BUYER_A.username} i en annan flik`,
    );
    await expectOnTop(page);
    const url = page.url();
    const reloaded = page.waitForEvent('load');
    await page.getByTestId('identity-changed-continue').click();
    await reloaded;
    await waitForHydration(page);
    expect(page.url()).toBe(url);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
    await expect(page.getByTestId('topbar-login')).toHaveCount(0);
  });

  test('shows the dialog above the cart drawer, and continues', async ({
    page,
    context,
  }) => {
    test.slow();
    await signIn(page, BUYER_A);
    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    await page.locator('[data-slot="cart-button"]').click();
    await expect(page.getByTestId('cart-drawer')).toBeVisible();

    const other = await context.newPage();
    const signedIn = await other.request.post('/api/auth/login', {
      data: { username: BUYER_B.username, password: BUYER_B.password },
    });
    expect(signedIn.ok(), 'the sign-in of buyer B failed').toBe(true);
    await other.goto('/se/sv/');
    await waitForHydration(other);

    await expect(page.getByTestId(DIALOG)).toContainText(
      `Du är nu inloggad som ${BUYER_B.username} i en annan flik`,
    );
    await expectOnTop(page);
    await continueToPortal(page);
    await expect(page.getByTestId(DIALOG)).toHaveCount(0);
  });
});
