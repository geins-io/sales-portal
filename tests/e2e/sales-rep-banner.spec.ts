import { test, expect, type Page } from './fixtures';
import {
  addToCart,
  login,
  outOfScope,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { loadedOn, openCompany, openOwnCompany } from './sales-rep';
import { PAGE_TIMEOUT } from './portal-shared';
import type { SalesRepProfile } from '../../shared/types/sales-rep';

/**
 * While a rep works for a customer, every page names the customer, the rep
 * and the organisation, and Switch company changes customer from where the
 * rep is. Two of the test rep's companies are used.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const START = '/se/sv/';
const CHECKOUT = '/se/sv/checkout';
const FIRST = { name: 'Sonora Lab AB', customerNumber: '888888' };
const SECOND = { name: 'Example Industri AB', customerNumber: '777777' };
const PRODUCT = 'kopparror-12-mm-5-m-en-1057';

// Every test signs its rep in itself, in one fresh browser.
test.use({ storageState: { cookies: [], origins: [] } });

/**
 * Waits until the page is `path` and done hydrating. A goto that leaves a Nuxt
 * page mid-hydration cancels its lazy chunks, and Nuxt then reloads that page,
 * which interrupts the goto.
 */
async function settledOn(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await waitForHydration(page);
}

async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await settledOn(page, path);
}

async function salesRepOf(page: Page): Promise<SalesRepProfile | null> {
  const response = await apiGet(page.request, '/api/auth/me');
  expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
  return (await response.json())?.salesRep ?? null;
}

/** Picks `name` in a picker on the page and waits for its customer portal. */
async function pick(page: Page, name: string): Promise<void> {
  await openCompany(
    page,
    page
      .getByTestId('sales-rep-picker')
      .locator('button[data-company-id]', { hasText: name })
      .first(),
  );
}

async function expectBarFor(
  page: Page,
  company: { name: string; customerNumber: string },
  rep: SalesRepProfile,
): Promise<void> {
  const bar = page.getByTestId('sales-rep-banner');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText(`Nuvarande företag: ${company.name}`);
  await expect(bar.locator('strong')).toHaveText(company.name);
  await expect(bar).toContainText(`Kundnr: ${company.customerNumber}`);
  await expect(bar).toContainText(`${rep.name}, ${rep.organization.name}`);
  await expect(page.getByTestId('impersonation-banner')).toHaveCount(0);
}

test.describe('Sales rep banner', () => {
  test.describe('a rep working for a customer', () => {
    outOfScopeWithoutRep('H');

    let cartId: string | undefined;

    // A cart answers to its id alone, also signed out: empty the one used.
    test.afterEach(async ({ page }) => {
      if (!cartId) return;
      try {
        const response = await apiGet(page.request, '/api/cart', {
          params: { cartId },
        });
        const items: { id?: string }[] = response.ok()
          ? ((await response.json())?.items ?? [])
          : [];
        for (const { id } of items) {
          if (!id) continue;
          await page.request.delete('/api/cart/items', {
            params: { cartId, itemId: id },
          });
        }
      } finally {
        cartId = undefined;
      }
    });

    test('names the customer on store, portal and checkout pages, and switches from the bar', async ({
      page,
    }) => {
      test.slow();
      await login(page, repCredentials.H);
      await loadedOn(page, PICKER);
      await pick(page, FIRST.name);
      const rep = await salesRepOf(page);
      expect(rep?.sessionCompany?.name).toBe(FIRST.name);

      await expectBarFor(page, FIRST, rep!);
      await visit(page, START);
      await expectBarFor(page, FIRST, rep!);

      await addToCart(page, PRODUCT);
      cartId = (await page.context().cookies()).find(
        (c) => c.name === 'cart_id',
      )?.value;
      expect(cartId, 'adding gave the company no cart').toBeTruthy();
      await visit(page, CHECKOUT);
      await expectBarFor(page, FIRST, rep!);

      // Switch company: the current one on top and marked, then the others.
      await page.getByTestId('sales-rep-switch').click();
      const panel = page.getByTestId('sales-rep-switch-panel');
      await expect(panel).toContainText(
        `Nuvarande företag: ${FIRST.name}. Välj ett annat kundföretag.`,
      );
      const current = panel.getByTestId('sales-rep-picker-current');
      await expect(current.locator('h3')).toHaveText('Aktuellt kundföretag', {
        timeout: PAGE_TIMEOUT,
      });
      await expect(current.locator('li')).toHaveCount(1);
      await expect(current.locator('li')).toContainText(FIRST.name);
      await expect(current.locator('li')).toContainText('Nuvarande');
      await expect(current.locator('button')).toHaveCount(0);
      await expect(
        panel.getByTestId('sales-rep-picker-all').locator('h3'),
      ).toHaveText('Övriga kundföretag');

      await pick(page, SECOND.name);
      await expectBarFor(page, SECOND, rep!);
      expect((await salesRepOf(page))?.sessionCompany?.name).toBe(SECOND.name);
    });

    test("signs out from the header's Log out, and the bar goes with it", async ({
      page,
      isMobile,
    }) => {
      outOfScope(
        isMobile,
        'mobile-project',
        'the header shows Log out from the desktop breakpoint',
      );
      await login(page, repCredentials.H);
      await loadedOn(page, PICKER);
      await pick(page, FIRST.name);

      // Scrolled, the header sits under the bar: Log out stays in reach.
      await visit(page, START);
      await page.evaluate(() => window.scrollTo(0, 1500));
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(0);
      const bar = await page.getByTestId('sales-rep-banner').boundingBox();
      const logout = page.getByTestId('topbar-logout');
      await expect(logout).toBeInViewport();
      const button = await logout.boundingBox();
      expect(bar, 'the bar is not shown').not.toBeNull();
      expect(
        button!.y,
        "the bar covers the header's Log out",
      ).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);

      await logout.click();
      await expect(page.getByTestId('sales-rep-banner')).toHaveCount(0);
      const me = await apiGet(page.request, '/api/auth/me');
      expect((await me.json()).user).toBeNull();
    });
  });

  test.describe('a rep buying for its own company', () => {
    outOfScopeWithoutRep('I');

    test('sees no bar', async ({ page }) => {
      await login(page, repCredentials.I);
      await loadedOn(page, PICKER);
      await openOwnCompany(page);

      expect((await salesRepOf(page))?.sessionCompany).toBeNull();
      await expect(page.getByTestId('sales-rep-banner')).toHaveCount(0);
      // The store's header keeps its place at the top.
      await expect(page.locator('header').first()).toHaveCSS('top', '0px');
    });
  });
});
