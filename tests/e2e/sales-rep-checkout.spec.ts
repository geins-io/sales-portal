import { test, expect, type Page } from './fixtures';
import {
  addToCart,
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { loadedOn, openCompany, openOwnCompany } from './sales-rep';
import type { SalesRepProfile } from '../../shared/types/sales-rep';
import type { CompanyBuyer } from '../../shared/types/company';

/**
 * In a customer session the checkout says whom the order is for and who
 * places it; a rep who buys for their own company sees the buyer's checkout.
 * No order is placed.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const CHECKOUT = '/se/sv/checkout';
const CUSTOMER = { name: 'Sonora Lab AB', customerNumber: '888888' };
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

async function salesRepOf(page: Page): Promise<SalesRepProfile | null> {
  const response = await apiGet(page.request, '/api/auth/me');
  expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
  return (await response.json())?.salesRep ?? null;
}

/** Adds the product and opens the checkout; answers the cart id used. */
async function checkoutWithOneLine(page: Page): Promise<string> {
  await addToCart(page, PRODUCT);
  const cartId = (await page.context().cookies()).find(
    (c) => c.name === 'cart_id',
  )?.value;
  expect(cartId, 'adding gave no cart').toBeTruthy();
  await page.goto(CHECKOUT);
  await settledOn(page, CHECKOUT);
  await expect(page.getByTestId('checkout-heading')).toBeVisible();
  return cartId!;
}

test.describe('Checkout as a sales rep', () => {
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

  test.describe('in a customer session', () => {
    outOfScopeWithoutRep('H');

    test('names the customer, the rep as orderer, and the customer on the button', async ({
      page,
    }) => {
      test.slow();
      await login(page, repCredentials.H);
      await loadedOn(page, PICKER);
      await openCompany(
        page,
        page
          .getByTestId('sales-rep-picker')
          .locator('button[data-company-id]', { hasText: CUSTOMER.name })
          .first(),
      );
      const rep = await salesRepOf(page);
      expect(rep?.sessionCompany?.name).toBe(CUSTOMER.name);

      cartId = await checkoutWithOneLine(page);

      const notice = page.getByTestId('checkout-sales-rep-notice');
      await expect(notice).toContainText(
        `Du lägger order för ${CUSTOMER.name}`,
      );
      await expect(notice).toContainText(`Kundnr: ${CUSTOMER.customerNumber}`);
      // Above the heading, as the quotation pages' notices are.
      const noticeBox = await notice.boundingBox();
      const headingBox = await page
        .getByTestId('checkout-heading')
        .boundingBox();
      expect(noticeBox!.y).toBeLessThan(headingBox!.y);

      const orderer = page.getByTestId('checkout-sales-rep-orderer');
      await expect(orderer).toContainText('Beställare');
      await expect(orderer).toContainText(rep!.name);
      await expect(orderer).toContainText(`Säljare, ${rep!.organization.name}`);
      await expect(orderer).toContainText(rep!.email);
      await expect(page.getByTestId('company-buyer')).toHaveCount(0);

      // The contact person: none chosen, then the company's active buyers.
      const company = await apiGet(page.request, '/api/portal/company');
      expect(company.ok(), '/api/portal/company did not answer 200').toBe(true);
      const buyers: CompanyBuyer[] = (await company.json()).company.buyers;
      const active = buyers
        .filter((b) => b.active)
        .map(
          (b) => [b.firstName, b.lastName].filter(Boolean).join(' ') || b.id,
        );
      expect(
        active.length,
        `${CUSTOMER.name} needs an active buyer`,
      ).toBeGreaterThan(0);
      const contact = page.getByTestId('checkout-sales-rep-contact-id');
      await expect(contact).toHaveText('Ingen kontaktperson');
      await expect(orderer).toContainText(
        `Orderbekräftelsen går till kontaktpersonen, med kopia till dig (${rep!.email}).`,
      );
      await contact.click();
      await expect(page.getByRole('option')).toHaveText([
        'Ingen kontaktperson',
        ...active,
      ]);
      await page.keyboard.press('Escape');

      await expect(page.getByTestId('place-order-button')).toHaveText(
        `Lägg order för ${CUSTOMER.name}`,
      );
    });
  });

  test.describe('buying for their own company', () => {
    outOfScopeWithoutRep('I');

    test("sees the buyer's checkout", async ({ page }) => {
      test.slow();
      await login(page, repCredentials.I);
      await loadedOn(page, PICKER);
      await openOwnCompany(page);
      expect((await salesRepOf(page))?.sessionCompany).toBeNull();

      cartId = await checkoutWithOneLine(page);

      await expect(page.getByTestId('checkout-sales-rep-notice')).toHaveCount(
        0,
      );
      await expect(page.getByTestId('checkout-sales-rep-orderer')).toHaveCount(
        0,
      );
      await expect(page.getByTestId('company-buyer')).toBeVisible();
      await expect(page.getByTestId('place-order-button')).toHaveText(
        'Lägg order',
      );
    });
  });
});
