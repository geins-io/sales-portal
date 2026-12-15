import { test, expect, type Page } from './fixtures';
import {
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { PORTAL, loadedOn, openOwnCompany, workFor } from './sales-rep';
import { PAGE_TIMEOUT } from './portal-shared';
import type { OrderListPage } from '../../shared/types/commerce';
import type { QuoteListPage } from '../../shared/types/quote';
import type { SalesRepProfile } from '../../shared/types/sales-rep';

/**
 * A rep working for a customer lands on a start page of its own: the rep and
 * its sales organisation, and its own newest orders and quotations there,
 * with none of the buyer's parts. Read only: the company is one where the rep
 * has placed more than five of each.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const COMPANY = 'Sonora Lab AB';
const LATEST = 5;

test.use({ storageState: { cookies: [], origins: [] } });

async function read<T>(page: Page, path: string): Promise<T> {
  const response = await apiGet(page.request, path);
  expect(response.ok(), `${path} did not answer 200`).toBe(true);
  return (await response.json()) as T;
}

test.describe('A rep working for a customer', () => {
  outOfScopeWithoutRep('H');

  test('lands on its own start page: itself, its newest orders and quotations, no buyer parts', async ({
    page,
  }) => {
    // Room for the quotation rounds below to retry.
    test.slow();
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    await workFor(page, COMPANY);

    const { salesRep } = await read<{ salesRep?: SalesRepProfile }>(
      page,
      '/api/auth/me',
    );
    expect(salesRep?.name, 'the rep has no name').toBeTruthy();

    // The welcome card names the rep and its organisation, and nothing else.
    const welcome = page.getByTestId('portal-welcome');
    await expect(welcome.locator('h2')).toHaveText(
      `Välkommen ${salesRep!.name}!`,
    );
    await expect(welcome).toContainText(salesRep!.email);
    await expect(welcome).toContainText(
      `Säljare, ${salesRep!.organization.name}`,
    );
    await expect(welcome).not.toContainText('Kundnr');
    await expect(welcome.locator('a, button')).toHaveCount(0);

    // None of the buyer's parts.
    for (const id of [
      'portal-hero',
      'overview-stats',
      'overview-lists-row',
      'purchased-products-grid',
      'purchased-products-empty',
    ]) {
      await expect(page.getByTestId(id), id).toHaveCount(0);
    }

    // The newest orders, as the Orders tab reads them.
    const orders = await read<OrderListPage>(
      page,
      `/api/orders?skip=0&take=${LATEST}`,
    );
    expect(
      orders.total,
      `the rep placed no more than ${LATEST} orders for ${COMPANY}`,
    ).toBeGreaterThan(LATEST);
    const orderSection = page.getByTestId('sales-rep-orders');
    await expect(
      orderSection.locator('[data-testid="order-row"]:visible'),
    ).toHaveCount(LATEST, { timeout: PAGE_TIMEOUT });
    expect(
      await orderSection
        .locator('[data-testid="order-row"]:visible')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-id'))),
    ).toEqual(orders.orders.map(({ id }) => String(id)));

    // The newest quotations of any status, as the Quotations tab reads them.
    // Other specs make and delete this rep's drafts there in parallel, so the
    // page and the read are compared from one round, retried as a pair.
    const quoteRows = page
      .getByTestId('sales-rep-quotations')
      .locator('[data-testid="quote-summary-row"]:visible');
    // On mobile the row is the link; above, a link in its last cell.
    const quoteLinks = quoteRows.locator('xpath=descendant-or-self::a');
    let newest = '';
    let firstRound = true;
    await expect(async () => {
      if (!firstRound) {
        await page.reload();
        await waitForHydration(page);
      }
      firstRound = false;
      await expect(quoteRows).toHaveCount(LATEST);
      const shown = await quoteLinks.evaluateAll((links) =>
        links.map((link) => link.getAttribute('href')),
      );
      const quotes = await read<QuoteListPage>(
        page,
        `/api/quotes?tab=all&skip=0&take=${LATEST}`,
      );
      expect(
        quotes.total,
        `the rep made no more than ${LATEST} quotations for ${COMPANY}`,
      ).toBeGreaterThan(LATEST);
      expect(shown).toEqual(
        quotes.quotes.map(({ id }) => `${PORTAL}/quotations/${id}`),
      );
      newest = shown[0]!;
    }).toPass({ timeout: PAGE_TIMEOUT * 3 });

    // A row opens the quotation.
    await quoteLinks.and(page.locator(`[href="${newest}"]`)).click();
    await loadedOn(page, newest);
  });

  test('keeps its own welcome card on the Quotations tab, which speaks only of drafts and requests', async ({
    page,
  }) => {
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    await workFor(page, COMPANY);

    await page.goto(`${PORTAL}/quotations`);
    await loadedOn(page, `${PORTAL}/quotations`);
    await expect(
      page.getByText('Fortsätt med dina utkast och följ dina förfrågningar.'),
    ).toBeVisible({ timeout: PAGE_TIMEOUT });
    await expect(page.getByText('svara på offerter')).toHaveCount(0);

    // The tabs change only what is under them: the rep's card, no CMS area.
    const welcome = page.getByTestId('portal-welcome');
    await expect(welcome).toContainText('Säljare, ');
    await expect(welcome).not.toContainText('Kundnr');
    await expect(welcome.locator('a, button')).toHaveCount(0);
    await expect(page.getByTestId('portal-hero')).toHaveCount(0);
  });
});

test.describe('A rep buying at its own company', () => {
  outOfScopeWithoutRep('I');

  test("has the buyer's start page", async ({ page }) => {
    await login(page, repCredentials.I);
    await loadedOn(page, PICKER);
    await openOwnCompany(page);

    await page.goto(PORTAL);
    await waitForHydration(page);
    await expect(page.getByTestId('overview-stats')).toBeVisible({
      timeout: PAGE_TIMEOUT,
    });
    await expect(page.getByTestId('sales-rep-orders')).toHaveCount(0);
    await expect(page.getByTestId('portal-welcome')).toContainText('Kundnr');
  });
});
