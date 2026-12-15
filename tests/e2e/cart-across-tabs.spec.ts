import { test, expect, type Page } from './fixtures';
import {
  addToCart,
  discoverPurchasableProduct,
  hasE2ECredentials,
  outOfScope,
  routerPush,
  signedInState,
  waitForHydration,
} from './helpers';
import { isApiCall } from './api-call';

/**
 * Two tabs on one identity share one cart. A change in one shows in the other
 * without a click; a tab that only navigates reads nothing more than before.
 */

outOfScope(
  !hasE2ECredentials(),
  'no-credentials',
  'cart flows need an authenticated customer (set E2E_USERNAME / E2E_PASSWORD in .env)',
);

test.use({ storageState: signedInState });

const cartButton = (page: Page) => page.locator('[data-slot="cart-button"]');

/** The header's count, from its accessible name ("2 items"). */
async function headerCount(page: Page): Promise<number> {
  const label = (await cartButton(page).getAttribute('aria-label')) ?? '';
  return Number.parseInt(label, 10);
}

async function loaded(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('load');
  await waitForHydration(page);
}

/** Reads of the cart itself, not its lines or promo code. */
function cartReads(page: Page): string[] {
  const reads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && isApiCall(request.url(), '/api/cart')) {
      reads.push(request.url());
    }
  });
  return reads;
}

test.describe('Cart across tabs', () => {
  test("an add in one tab shows in the other tab's header without a click", async ({
    page,
    context,
  }) => {
    const product = await discoverPurchasableProduct(page);
    const other = await context.newPage();
    await loaded(other, '/');
    await expect(cartButton(other)).toBeVisible();
    const before = await headerCount(other);
    const reads = cartReads(other);

    await addToCart(page, product.alias);

    await expect
      .poll(() => headerCount(other), {
        message: 'the other tab never showed the add',
      })
      .toBe(before + 1);
    // The matcher the next test relies on to see no read sees this one.
    expect(reads.length).toBeGreaterThanOrEqual(1);
  });

  test('a tab that only navigates reads the cart no more than before', async ({
    page,
  }) => {
    const product = await discoverPurchasableProduct(page);
    await addToCart(page, product.alias);
    await loaded(page, '/');
    const prefix = new URL(page.url()).pathname.replace(/\/?$/, '/');
    const reads = cartReads(page);

    await routerPush(page, `${prefix}p/${product.alias}`);
    await waitForHydration(page);
    await routerPush(page, prefix);
    await waitForHydration(page);

    expect(reads).toEqual([]);
  });
});
