import { test, expect, type Page, type Response } from './fixtures';
import { outOfScope, waitForHydration } from './helpers';
import { apiGet, isApiCall } from './api-call';

/**
 * A page rendered for a guest, brought back with Back after the buyer signed
 * in on the login page, loads again in place, signed in, with no dialog. It
 * comes back from the browser's cache, which is off while any route is set,
 * so this spec routes nothing.
 */

const PRODUCT_PATH = '/se/sv/p/kopparror-12-mm-5-m-en-1057';
const credentials = {
  username: process.env.E2E_USERNAME ?? '',
  password: process.env.E2E_PASSWORD ?? '',
};

test.use({
  storageState: { cookies: [], origins: [] },
  httpCache: true,
  // The page's identity check answers the change as a refusal.
  expectsIdentityChange: true,
});

async function navigationType(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () =>
      (
        performance.getEntriesByType('navigation')[0] as
          PerformanceNavigationTiming | undefined
      )?.type,
  );
}

test.describe('A guest page restored with Back after signing in', () => {
  outOfScope(
    !(credentials.username && credentials.password),
    'no-credentials',
    'needs E2E_USERNAME / E2E_PASSWORD',
  );

  test('loads again in place, signed in, with no dialog', async ({
    page,
    browserName,
  }) => {
    test.slow();
    let dialogShown = false;
    await page.exposeFunction('identityDialogShown', () => {
      dialogShown = true;
    });
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="identity-changed"]')) {
          Reflect.get(window, 'identityDialogShown')?.();
        }
      }).observe(document, { childList: true, subtree: true });
    });

    await page.goto(PRODUCT_PATH);
    await waitForHydration(page);
    // The product page settles on its canonical URL.
    const productUrl = page.url();
    await page.goto('/se/sv/login');
    await waitForHydration(page);
    await page.getByTestId('login-email').fill(credentials.username);
    await page.getByTestId('login-password').fill(credentials.password);
    const reloaded = page.waitForEvent('load', { timeout: 30000 });
    await page.getByTestId('login-submit').click();
    await page.waitForURL((url) => !url.pathname.includes('/login'));
    await reloaded;
    await waitForHydration(page);

    // The sign-in's reload may leave an entry of its own, and the login
    // page's entry redirects a signed-in browser (WebKit, production build):
    // go back until the guest page's entry, at most three steps.
    const checks: Response[] = [];
    page.on('response', (response) => {
      if (
        isApiCall(response.url(), '/api/auth/identity') &&
        response.request().method() === 'GET'
      ) {
        checks.push(response);
      }
    });
    const productPath = new URL(productUrl).pathname;
    const onGuestPage = () => new URL(page.url()).pathname === productPath;
    // Each Back settles, its redirects included, before the next one: Back
    // resolves on commit, so a redirect or the hook's reload cannot cancel
    // it, then its document loads and the network goes quiet.
    for (let step = 0; step < 3 && !onGuestPage(); step += 1) {
      checks.length = 0;
      await page.goBack({ waitUntil: 'commit' });
      await page.waitForLoadState('load');
      await page.waitForLoadState('networkidle');
    }
    expect(page.url(), 'Back never reached the guest page').toBe(productUrl);
    await expect
      .poll(() => checks.length, { timeout: 20000 })
      .toBeGreaterThan(0);
    const check = checks[0]!;
    // Chromium restores the guest page from its cache, and the hook reloads
    // it. WebKit fetches the page again on Back, signed in already, and the
    // check answers unchanged.
    if (browserName === 'chromium') expect(check.status()).toBe(409);
    if (check.status() === 409) {
      await expect
        .poll(() => navigationType(page).catch(() => undefined), {
          timeout: 20000,
        })
        .toBe('reload');
    } else {
      expect(check.status()).toBe(200);
    }
    await waitForHydration(page);
    expect(page.url()).toBe(productUrl);
    const me = await apiGet(page.request, '/api/auth/me');
    expect(
      (await me.json()).user,
      'not signed in after the reload',
    ).toBeTruthy();
    const add = page.getByTestId('add-to-cart-button').first();
    await expect(add).toBeEnabled({ timeout: 20000 });
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          isApiCall(r.url(), '/api/cart/**') && r.request().method() === 'POST',
      ),
      add.click(),
    ]);
    expect(response.ok(), `the add answered ${response.status()}`).toBe(true);
    expect(dialogShown, 'the dialog opened').toBe(false);

    const cartId = (await page.context().cookies()).find(
      (c) => c.name === 'cart_id',
    )?.value;
    if (cartId) {
      const cart = await apiGet(page.request, '/api/cart', {
        params: { cartId },
      });
      for (const { id } of ((await cart.json())?.items ?? []) as {
        id?: string;
      }[]) {
        if (id) {
          await page.request.delete('/api/cart/items', {
            params: { cartId, itemId: id },
          });
        }
      }
    }
  });
});
