import { test, expect, type Page } from '../fixtures';
import {
  E2E_DATA_PREFIX,
  addToCart,
  e2eCredentials,
  login,
  outOfScope,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from '../helpers';
import { apiGet } from '../api-call';
import { openCompany } from '../sales-rep';
import { ALLOW_ORDERS_FOR, BASE_URL } from '../target';
import type { Company } from '../../../shared/types/company';
import type { Quote } from '../../../shared/types/quote';

/**
 * A rep sends a quotation request for a customer, naming a contact person:
 * the page refuses to send without one, saves the chosen one at once, and
 * the sent request names that contact. Each run SENDS ONE REAL REQUEST on the
 * tenant under test, which cannot be taken back, so it runs under the same
 * locks as the order specs: this project only, no retries, and only when
 * `E2E_ALLOW_ORDERS_FOR` names the tenant the origin resolves to. The contact
 * is the primary test buyer, so the request lands in a test account.
 */

outOfScope(
  ALLOW_ORDERS_FOR === '',
  'mutation-gate',
  'E2E_ALLOW_ORDERS_FOR is unset, so this run sends no request (set it to the tenant name the target resolves to)',
);
outOfScopeWithoutRep('H');

test.use({ storageState: { cookies: [], origins: [] } });
// A request draft goes through a cart of its own and can take a while.
test.describe.configure({ timeout: 240_000 });

const PICKER = '/se/sv/sales-rep/choose-customer';
const CUSTOMER = 'Sonora Lab AB';
const PRODUCT = 'kopparror-12-mm-5-m-en-1057';
const PAGE_TIMEOUT = 20_000;
const GEINS_TIMEOUT = 90_000;
const OFF = 'quotes and quoteRequests are not both on for this tenant';

async function quoteRequestsOn(page: Page): Promise<boolean> {
  const response = await apiGet(page.request, '/api/config');
  expect(response.ok(), '/api/config did not answer 200').toBe(true);
  const { features, tenantId } = await response.json();
  expect(
    tenantId,
    `E2E_ALLOW_ORDERS_FOR names "${ALLOW_ORDERS_FOR}" but ${BASE_URL} resolved to "${tenantId}". ` +
      'Refusing to send a real request on a tenant nobody opted in to.',
  ).toBe(ALLOW_ORDERS_FOR);
  return (
    features?.quotes?.enabled === true &&
    features?.quoteRequests?.enabled === true
  );
}

/** The customer's buyer the primary test login is, with the name the field shows. */
async function testBuyer(page: Page): Promise<{ id: string; name: string }> {
  const response = await apiGet(page.request, '/api/portal/company');
  expect(response.ok(), '/api/portal/company did not answer 200').toBe(true);
  const { company } = (await response.json()) as { company: Company };
  const wanted = e2eCredentials.username.toLowerCase();
  const buyer = company.buyers?.find(
    (b) => b.active && b.id.toLowerCase() === wanted,
  );
  expect(
    buyer,
    `the primary test buyer is no active buyer of ${CUSTOMER}`,
  ).toBeDefined();
  if (!buyer) throw new Error('no test buyer');
  const name = [buyer.firstName, buyer.lastName].filter(Boolean).join(' ');
  return { id: buyer.id, name: name || buyer.id };
}

async function readQuote(page: Page, id: string): Promise<Quote> {
  const response = await apiGet(page.request, `/api/quotes/${id}`);
  expect(response.ok(), `/api/quotes/${id} did not answer 200`).toBe(true);
  return ((await response.json()) as { quote: Quote }).quote;
}

test('A rep sends a quotation request naming a contact person', async ({
  page,
}) => {
  await login(page, repCredentials.H);
  await expect(page).toHaveURL(new RegExp(`${PICKER}$`));
  outOfScope(!(await quoteRequestsOn(page)), 'tenant-config', OFF);
  await waitForHydration(page);
  await openCompany(
    page,
    page
      .getByTestId('sales-rep-picker')
      .locator('button[data-company-id]', { hasText: CUSTOMER })
      .first(),
  );
  const contact = await testBuyer(page);

  await addToCart(page, PRODUCT);
  const name = `${E2E_DATA_PREFIX}rep-request-contact ${Date.now()}`;
  const created = await page.request.post('/api/quotes/requests', {
    data: { name },
    timeout: GEINS_TIMEOUT,
  });
  expect(
    created.ok(),
    `POST /api/quotes/requests answered ${created.status()}`,
  ).toBe(true);
  const { quote: draft } = (await created.json()) as { quote: Quote };
  let sent = false;

  try {
    await page.goto(`/se/sv/portal/quotations/${draft.id}/request`);
    await waitForHydration(page);
    const button = page.getByTestId('place-order-button');
    await expect(button).toHaveText(`Skicka förfrågan för ${CUSTOMER}`, {
      timeout: PAGE_TIMEOUT,
    });

    // No contact yet: the page asks for one and sends nothing.
    let released = 0;
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        new URL(request.url()).pathname === `/api/quotes/${draft.id}/release`
      ) {
        released += 1;
      }
    });
    await button.click();
    await expect(
      page.getByTestId('checkout-sales-rep-contact-error'),
    ).toHaveText('Välj en kontaktperson hos kunden.');
    expect(released).toBe(0);

    // Choosing the contact saves it on the draft at once.
    const field = page.getByTestId('checkout-sales-rep-contact-id');
    await field.click();
    const [saved] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === `/api/quotes/${draft.id}/request` &&
          r.request().method() === 'PATCH',
        { timeout: GEINS_TIMEOUT },
      ),
      page.getByRole('option', { name: contact.name, exact: true }).click(),
    ]);
    expect(saved.ok(), `saving the contact answered ${saved.status()}`).toBe(
      true,
    );
    await expect(field).toHaveText(contact.name);
    await expect(
      page.getByTestId('checkout-sales-rep-contact-error'),
    ).toHaveCount(0);

    const [release] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === `/api/quotes/${draft.id}/release` &&
          r.request().method() === 'POST',
        { timeout: GEINS_TIMEOUT },
      ),
      button.click(),
    ]);
    expect(release.ok(), `the send answered ${release.status()}`).toBe(true);
    sent = true;
    await page.waitForURL(new RegExp(`/quotations/${draft.id}/sent$`), {
      timeout: PAGE_TIMEOUT,
    });

    const quote = await readQuote(page, draft.id);
    test.info().annotations.push({
      type: 'measurement',
      description: `sent request ${quote.quoteNumber} naming the primary test buyer`,
    });
    expect(quote.status).toBe('requested');
    expect(quote.customer?.id?.toLowerCase()).toBe(contact.id.toLowerCase());
  } finally {
    // A draft the test did not get to send is deleted; a sent one stays.
    if (!sent) await page.request.delete(`/api/quotes/${draft.id}`);
  }
});
