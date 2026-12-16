import { test, expect, type Page } from '../fixtures';
import {
  addToCart,
  login,
  outOfScope,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from '../helpers';
import { apiGet } from '../api-call';
import { loadedOn, openCompany } from '../sales-rep';
import { ALLOW_ORDERS_FOR, BASE_URL } from '../target';
import type { SalesRepProfile } from '../../../shared/types/sales-rep';

/**
 * A rep places an order for a customer, with a contact person and without,
 * and the confirmation says who placed it for whom and where the confirmation
 * went, also after a reload. Each run places TWO REAL ORDERS on the tenant
 * under test, under the same locks as `order-placement.spec.ts`: this
 * project only, no retries, and only when `E2E_ALLOW_ORDERS_FOR` names the
 * tenant the origin resolves to.
 */

outOfScope(
  ALLOW_ORDERS_FOR === '',
  'mutation-gate',
  'E2E_ALLOW_ORDERS_FOR is unset, so this run places no order (set it to the tenant name the target resolves to)',
);
outOfScopeWithoutRep('H');

// Every test signs its rep in itself, in one fresh browser.
test.use({
  storageState: { cookies: [], origins: [] },
  placesRealOrder: true,
});

const PICKER = '/se/sv/sales-rep/choose-customer';
const CUSTOMER = 'Sonora Lab AB';
const PRODUCT = 'kopparror-12-mm-5-m-en-1057';
const PAGE_TIMEOUT = 20000;
/** As long as the confirmation itself waits for an order (`useAwaitedOrder`). */
const ORDER_VISIBLE_BUDGET_MS = 120000;

async function salesRepOf(page: Page): Promise<SalesRepProfile> {
  const response = await apiGet(page.request, '/api/auth/me');
  expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
  return (await response.json()).salesRep;
}

/**
 * Places an order in a session for {@link CUSTOMER}, naming the first contact
 * person when `withContact`, and answers the contact's name and the order.
 */
async function placeOrder(
  page: Page,
  withContact: boolean,
): Promise<{ contact: string | null; publicId: string }> {
  const config = await apiGet(page.request, '/api/config');
  const tenantId = (await config.json())?.tenantId;
  expect(
    tenantId,
    `E2E_ALLOW_ORDERS_FOR names "${ALLOW_ORDERS_FOR}" but ${BASE_URL} resolved to "${tenantId}". ` +
      'Refusing to place a real order on a tenant nobody opted in to.',
  ).toBe(ALLOW_ORDERS_FOR);

  await login(page, repCredentials.H);
  await loadedOn(page, PICKER);
  await openCompany(
    page,
    page
      .getByTestId('sales-rep-picker')
      .locator('button[data-company-id]', { hasText: CUSTOMER })
      .first(),
  );

  await addToCart(page, PRODUCT);
  await page.goto('/se/sv/checkout');
  await waitForHydration(page);
  await expect(page.getByTestId('checkout-order-summary')).toBeVisible({
    timeout: PAGE_TIMEOUT,
  });

  await page
    .getByTestId('checkout-customer-order-number')
    .fill(
      `E2E rep order ${withContact ? 'with' : 'without'} contact, do not deliver`,
    );
  let contact: string | null = null;
  if (withContact) {
    await page.getByTestId('checkout-sales-rep-contact-id').click();
    const option = page.getByRole('option').nth(1);
    contact = (await option.innerText()).trim();
    await option.click();
    await expect(page.getByTestId('checkout-sales-rep-contact-id')).toHaveText(
      contact,
    );
  }

  await page.locator('#checkout-terms-checkbox').click();
  const button = page.getByTestId('place-order-button');
  await expect(button).toBeEnabled({ timeout: PAGE_TIMEOUT });
  const [created] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/checkout/create-order') &&
        r.request().method() === 'POST',
      { timeout: PAGE_TIMEOUT },
    ),
    button.click(),
  ]);
  expect(
    created.ok(),
    `POST /api/checkout/create-order answered ${created.status()}`,
  ).toBe(true);
  const { orderId, publicId } = (await created.json()) as {
    orderId?: string;
    publicId?: string;
  };
  expect(publicId, 'create-order returned no publicId').toBeTruthy();
  test.info().annotations.push({
    type: 'measurement',
    description: `placed order ${orderId} (publicId ${publicId}) ${withContact ? 'with' : 'without'} a contact`,
  });

  await page.waitForURL(/order-confirmation/, { timeout: PAGE_TIMEOUT });
  await waitForHydration(page);
  return { contact, publicId: publicId! };
}

/** The rep's session reads the order it placed, within the platform's budget. */
async function expectReadable(page: Page, publicId: string): Promise<void> {
  await expect
    .poll(
      async () =>
        (await apiGet(page.request, `/api/orders/${publicId}`)).status(),
      { timeout: ORDER_VISIBLE_BUDGET_MS, intervals: [2500] },
    )
    .toBe(200);
}

/**
 * Opens the order's page and answers the lines of its additional
 * information, in order.
 */
async function additionalInfoOf(page: Page, publicId: string) {
  await page.goto(`/se/sv/portal/orders/${publicId}`);
  await waitForHydration(page);
  const box = page.getByTestId('order-additional-info');
  await expect(box).toBeVisible({ timeout: PAGE_TIMEOUT });
  return box.locator('p[data-testid]');
}

test.describe.serial('A rep places an order for a customer', () => {
  test('with a contact person, who gets the confirmation', async ({ page }) => {
    const { contact, publicId } = await placeOrder(page, true);
    const rep = await salesRepOf(page);
    const expected =
      `Lagd av ${rep.name}, ${rep.organization.name}, för ${CUSTOMER}. ` +
      `Orderbekräftelsen har skickats till ${contact}, med kopia till dig.`;

    // At once, before the order is readable.
    const line = page.getByTestId('confirmation-sales-rep-placed-by');
    await expect(line).toHaveText(expected);
    await expectReadable(page, publicId);

    await page.reload();
    await waitForHydration(page);
    await expect(line).toHaveText(expected);

    // The order's page ends its additional information with both.
    const lines = await additionalInfoOf(page, publicId);
    await expect(lines.nth(-2)).toHaveAttribute(
      'data-testid',
      'additional-placed-by',
    );
    await expect(lines.nth(-2)).toHaveText(
      `Lagd av: ${rep.name}, ${rep.organization.name}`,
    );
    await expect(lines.nth(-1)).toHaveAttribute(
      'data-testid',
      'additional-chosen-contact',
    );
    await expect(lines.nth(-1)).toHaveText(`Vald kontaktperson: ${contact}`);
  });

  test('without a contact person, the rep gets it', async ({ page }) => {
    const { publicId } = await placeOrder(page, false);
    const rep = await salesRepOf(page);
    const expected =
      `Lagd av ${rep.name}, ${rep.organization.name}, för ${CUSTOMER}. ` +
      'Orderbekräftelsen har skickats till dig.';

    const line = page.getByTestId('confirmation-sales-rep-placed-by');
    await expect(line).toHaveText(expected);
    await expectReadable(page, publicId);

    await page.reload();
    await waitForHydration(page);
    await expect(line).toHaveText(expected);

    // The order's page is as any other order's.
    const lines = await additionalInfoOf(page, publicId);
    await expect(lines.first()).toBeVisible();
    await expect(page.getByTestId('additional-placed-by')).toHaveCount(0);
    await expect(page.getByTestId('additional-chosen-contact')).toHaveCount(0);
  });
});
