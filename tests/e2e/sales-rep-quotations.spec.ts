import { test, expect, type Page } from './fixtures';
import { login, outOfScopeWithoutRep, repCredentials } from './helpers';
import { apiGet } from './api-call';
import { PORTAL, loadedOn, openCompany } from './sales-rep';
import type { SalesRepCompaniesResponse } from '../../shared/types/sales-rep';

/**
 * A rep working for a customer follows up its quotations but does not answer
 * them: Geins refuses accept, reject and finalize in a customer session. The
 * company is one with a sent request and an offer it could order at once.
 */

outOfScopeWithoutRep('H');

const PICKER = '/se/sv/sales-rep/choose-customer';
const COMPANY = 'Sonora Lab AB';
const ANSWERS = ['quote-withdraw', 'decline-btn', 'accept-btn'];

test.use({ storageState: { cookies: [], origins: [] } });

async function workFor(page: Page, name: string): Promise<void> {
  const response = await apiGet(page.request, '/api/sales-rep/companies');
  expect(response.ok(), '/api/sales-rep/companies did not answer 200').toBe(
    true,
  );
  const { companies } = (await response.json()) as SalesRepCompaniesResponse;
  const company = companies.find((c) => c.name === name);
  expect(company, `${name} is not one of the rep's companies`).toBeDefined();
  await openCompany(
    page,
    page
      .getByTestId('sales-rep-picker')
      .locator(`[data-company-id="${company!.id}"]`)
      .first(),
  );
}

/**
 * The id of the session company's first quotation in `status`; with
 * `orderable`, one that needs no confirmation, so a buyer could order it now.
 */
async function quotationIn(
  page: Page,
  status: string,
  orderable = false,
): Promise<string> {
  const response = await apiGet(page.request, '/api/quotes?tab=all&take=100');
  expect(response.ok(), '/api/quotes did not answer 200').toBe(true);
  const { quotes } = (await response.json()) as {
    quotes: Array<{ id: string; status: string }>;
  };
  for (const listed of quotes.filter((q) => q.status === status)) {
    if (!orderable) return listed.id;
    const read = await apiGet(page.request, `/api/quotes/${listed.id}`);
    if (!read.ok()) continue;
    const { quote } = (await read.json()) as {
      quote: { requiresConfirmation?: boolean };
    };
    if (!quote.requiresConfirmation) return listed.id;
  }
  throw new Error(
    `${COMPANY} has no ${orderable ? 'orderable ' : ''}${status} quotation`,
  );
}

test.describe('A rep working for a customer', () => {
  test('is offered no answer on a quotation and cannot open its order page', async ({
    page,
  }) => {
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    await workFor(page, COMPANY);

    for (const status of ['requested', 'pending']) {
      const id = await quotationIn(page, status, status !== 'requested');
      const viewPath = `${PORTAL}/quotations/${id}`;
      await page.goto(viewPath);
      await loadedOn(page, viewPath);
      await expect(page.getByTestId('quote-meta-status')).toBeVisible();
      for (const id of ANSWERS) {
        await expect(page.getByTestId(id), `${id} on ${status}`).toHaveCount(0);
      }
    }

    // A direct link to the order page lands back on the quotation.
    const viewPath = `${PORTAL}/quotations/${await quotationIn(page, 'pending', true)}`;
    await page.goto(`${viewPath}/order`);
    await loadedOn(page, viewPath);
    await expect(page.getByTestId('quote-order-page')).toHaveCount(0);
  });
});
