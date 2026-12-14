import { test, expect, type Page } from './fixtures';
import {
  E2E_DATA_PREFIX,
  addToCart,
  e2eCredentials,
  login,
  outOfScope,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { openCompany } from './sales-rep';
import type { Company } from '../../shared/types/company';
import type { Quote } from '../../shared/types/quote';

/**
 * The send page of a rep's quotation request, without sending: the bar names
 * the customer, the sender card asks for a contact, the send is refused until
 * one is chosen, and the chosen contact is saved on the draft at once. The
 * draft is deleted afterwards, also when the test fails halfway. Sending is
 * proved in `orders/sales-rep-quote-request.spec.ts`, behind the order gate.
 */

outOfScopeWithoutRep('H');

test.use({ storageState: { cookies: [], origins: [] } });
// A new draft goes through a cart of its own and can take a while.
test.describe.configure({ timeout: 240_000 });

const PICKER = '/se/sv/sales-rep/choose-customer';
const CUSTOMER = 'Sonora Lab AB';
/** FAST-TRA-SPA-4050, a plain product with one SKU. */
const PRODUCT = 'spanskivsskruv-4-0x50-pozidriv-elforzinkad-200-pack';
const PAGE_TIMEOUT = 20_000;
const GEINS_TIMEOUT = 90_000;
/** How long the test asks for the draft again after a Geins failure. */
const CREATE_BUDGET = 90_000;
/** Drafts an earlier run left behind; never one a run still uses. */
const STALE_AFTER = 60 * 60 * 1000;
const NAME_PART = 'rep-request-page-';
const OFF = 'quotes and quoteRequests are not both on for this tenant';

async function quoteRequestsOn(page: Page): Promise<boolean> {
  const response = await apiGet(page.request, '/api/config');
  expect(response.ok(), '/api/config did not answer 200').toBe(true);
  const { features } = await response.json();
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
  if (!buyer) {
    throw new Error(`the primary test buyer is no active buyer of ${CUSTOMER}`);
  }
  const name = [buyer.firstName, buyer.lastName].filter(Boolean).join(' ');
  return { id: buyer.id, name: name || buyer.id };
}

/**
 * The cart made into a request draft, asked again while Geins fails it: Geins
 * fails some drafts made at the same moment, which the engines running side by
 * side do. The production build answers such a failure with the code alone.
 */
async function createDraft(page: Page, name: string): Promise<Quote> {
  const deadline = Date.now() + CREATE_BUDGET;
  for (;;) {
    const response = await page.request.post('/api/quotes/requests', {
      data: { name },
      timeout: GEINS_TIMEOUT,
    });
    if (response.ok())
      return ((await response.json()) as { quote: Quote }).quote;
    const body = await response.text();
    const geinsFailed =
      response.status() === 502 && body.includes('EXTERNAL_API_ERROR');
    expect(
      geinsFailed && Date.now() < deadline,
      `the draft was not made: ${response.status()} ${body.slice(0, 300)}`,
    ).toBe(true);
    await page.waitForTimeout(3000);
  }
}

/** Drafts of this spec an earlier run left; a run in progress keeps its own. */
async function deleteStaleDrafts(page: Page): Promise<void> {
  const response = await apiGet(
    page.request,
    '/api/quotes?tab=drafts&take=100',
  );
  if (!response.ok()) return;
  const { quotes = [] } = (await response.json()) as {
    quotes?: { id: string; name?: string; createdAt: string }[];
  };
  for (const draft of quotes) {
    if (
      draft.name?.startsWith(`${E2E_DATA_PREFIX}${NAME_PART}`) &&
      Date.now() - Date.parse(draft.createdAt) > STALE_AFTER
    ) {
      await page.request.delete(`/api/quotes/${draft.id}`);
    }
  }
}

test('A rep is asked for a contact on the send page, which is saved on the draft', async ({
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
  await deleteStaleDrafts(page);
  const contact = await testBuyer(page);

  await addToCart(page, PRODUCT);
  const draft = await createDraft(
    page,
    `${E2E_DATA_PREFIX}${NAME_PART}${Date.now()}`,
  );

  try {
    const released: string[] = [];
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        new URL(request.url()).pathname.endsWith('/release')
      ) {
        released.push(request.url());
      }
    });

    await page.goto(`/se/sv/portal/quotations/${draft.id}/request`);
    await waitForHydration(page);
    await expect(page.getByTestId('quote-request-banner')).toContainText(
      `Du skickar en offertförfrågan för ${CUSTOMER}`,
      { timeout: PAGE_TIMEOUT },
    );
    const sender = page.getByTestId('checkout-sales-rep-orderer');
    await expect(sender).toContainText('Avsändare');
    const field = page.getByTestId('checkout-sales-rep-contact-id');
    await expect(field).toHaveText('Välj kontaktperson');

    // No contact yet: the page asks for one and sends nothing.
    const button = page.getByTestId('place-order-button');
    await expect(button).toHaveText(`Skicka förfrågan för ${CUSTOMER}`);
    await button.click();
    await expect(
      page.getByTestId('checkout-sales-rep-contact-error'),
    ).toHaveText('Välj en kontaktperson hos kunden.');

    // Choosing the contact saves it on the draft at once.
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
    expect(saved.status(), 'saving the contact').toBe(200);
    await expect(field).toHaveText(contact.name);
    await expect(
      page.getByTestId('checkout-sales-rep-contact-error'),
    ).toHaveCount(0);

    await page.reload();
    await waitForHydration(page);
    await expect(field).toHaveText(contact.name, { timeout: PAGE_TIMEOUT });
    expect(released, 'the page sent the request').toEqual([]);
  } finally {
    // A draft that names a contact can still be deleted.
    const deleted = await page.request.delete(`/api/quotes/${draft.id}`);
    expect(deleted.ok(), `draft ${draft.id} was left in Geins`).toBe(true);
  }
});
