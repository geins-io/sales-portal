import { test, expect, type Page } from './fixtures';
import {
  expectNoConsoleErrors,
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { PORTAL, loadedOn, openCompany, openOwnCompany } from './sales-rep';
import type { SalesRepProfile } from '../../shared/types/sales-rep';

/**
 * A rep's order confirmation says who placed it for whom and offers the next
 * step; a rep at its own company sees the buyer's confirmation. Opens the
 * confirmation of an order the company already has: no order is placed here
 * (the `orders` project places one, with and without a contact).
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const CONFIRMATION = '/se/sv/order-confirmation';
const CUSTOMER = 'Sonora Lab AB';
/** The key the checkout saves a rep's order under (`sales-rep-placed-order.ts`). */
const PLACED_ORDERS_KEY = 'sales-rep-placed-orders';

// Every test signs its rep in itself, in one fresh browser.
test.use({ storageState: { cookies: [], origins: [] } });

async function salesRepOf(page: Page): Promise<SalesRepProfile> {
  const response = await apiGet(page.request, '/api/auth/me');
  expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
  const rep = (await response.json())?.salesRep;
  expect(rep, 'signed in as no rep').toBeTruthy();
  return rep;
}

/** An order the signed-in session can read: its public id and number. */
async function anExistingOrder(
  page: Page,
): Promise<{ publicId: string; id: string }> {
  const response = await apiGet(page.request, '/api/orders', {
    params: { take: 5 },
  });
  expect(response.ok(), '/api/orders did not answer 200').toBe(true);
  const order = ((await response.json())?.orders ?? []).find(
    (o: { publicId?: string }) => o.publicId,
  );
  expect(order, 'the company has no order to confirm').toBeTruthy();
  return { publicId: order.publicId, id: String(order.id) };
}

async function openConfirmation(
  page: Page,
  order: { publicId: string; id: string },
): Promise<void> {
  await page.goto(
    `${CONFIRMATION}?orderId=${order.publicId}&orderNumber=${order.id}`,
  );
  await waitForHydration(page);
  await expect(page.getByTestId('order-confirmation')).toBeVisible();
}

test.describe('Order confirmation for a sales rep', () => {
  test.describe('in a customer session', () => {
    outOfScopeWithoutRep('H');

    test('says who placed it for whom, and offers to go on or switch', async ({
      page,
    }) => {
      test.slow();
      await login(page, repCredentials.H);
      await loadedOn(page, PICKER);
      await openCompany(
        page,
        page
          .getByTestId('sales-rep-picker')
          .locator('button[data-company-id]', { hasText: CUSTOMER })
          .first(),
      );
      const rep = await salesRepOf(page);
      const order = await anExistingOrder(page);
      const placedBy = `Lagd av ${rep.name}, ${rep.organization.name}, för ${CUSTOMER}.`;

      await expectNoConsoleErrors(page, () => openConfirmation(page, order));
      const line = page.getByTestId('confirmation-sales-rep-placed-by');
      // Opened here, not from the checkout: nothing says where it went.
      await expect(line).toHaveText(placedBy);
      await expect(page.getByTestId('view-order-cta')).toBeVisible();
      await expect(page.getByTestId('back-to-store')).toHaveCount(0);

      // As the checkout saves it, then reloaded: the saved part is read after
      // hydration, so the server render and the browser's agree.
      await page.evaluate(
        ([key, publicId]) =>
          sessionStorage.setItem(
            key!,
            JSON.stringify({
              [publicId!]: {
                customer: 'Sonora Lab AB',
                contact: 'Test Kontakt',
              },
            }),
          ),
        [PLACED_ORDERS_KEY, order.publicId],
      );
      await expectNoConsoleErrors(page, async () => {
        await page.reload();
      });
      await expect(line).toHaveText(
        `${placedBy} Orderbekräftelsen har skickats till Test Kontakt, med kopia till dig.`,
      );

      await page.getByTestId('confirmation-switch-company').click();
      const panel = page.getByTestId('sales-rep-switch-panel');
      await expect(panel).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();

      const goOn = page.getByTestId('confirmation-continue-for');
      await expect(goOn).toHaveText(`Fortsätt för ${CUSTOMER}`);
      await goOn.click();
      await expect(page).toHaveURL(/\/se\/sv\/?$/);
    });
  });

  test.describe('buying for their own company', () => {
    outOfScopeWithoutRep('I');

    test("sees the buyer's confirmation", async ({ page }) => {
      test.slow();
      await login(page, repCredentials.I);
      await loadedOn(page, PICKER);
      // The start page reads the own company once hydrated. Leaving before it
      // answers cuts the read, and WebKit reports that as a page error.
      const startPageRead = page.waitForResponse(
        (response) =>
          response.url().includes('/api/sales-rep/own-company') &&
          response.request().method() === 'GET' &&
          new URL(response.request().frame().url()).pathname === PORTAL,
      );
      await openOwnCompany(page);
      await startPageRead;
      const order = await anExistingOrder(page);

      await expectNoConsoleErrors(page, () => openConfirmation(page, order));
      await expect(page.getByTestId('back-to-store')).toBeVisible();
      await expect(
        page.getByTestId('confirmation-sales-rep-placed-by'),
      ).toHaveCount(0);
      await expect(page.getByTestId('confirmation-switch-company')).toHaveCount(
        0,
      );
    });
  });
});
