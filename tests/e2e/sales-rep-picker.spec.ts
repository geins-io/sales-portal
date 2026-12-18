import { test, expect, type Page } from './fixtures';
import {
  expectNoConsoleErrors,
  login,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import {
  PORTAL,
  isSessionStart,
  loadedOn,
  openCompany,
  openOwnCompany,
} from './sales-rep';
import type {
  SalesRepCompaniesResponse,
  SalesRepCompany,
} from '../../shared/types/sales-rep';

/**
 * A rep who buys for no company picks which customer to work for. The
 * companies are read from the portal's own API first, so the spec holds
 * whatever the rep is granted, as long as it is more than one company.
 */

const PICKER = '/se/sv/sales-rep/choose-customer';
const OPEN = '/se/sv/sales-rep/open';
const START = /\/se\/sv\/?$/;
/** A Geins read the server allows 20 s. */
const PAGE_TIMEOUT = 20_000;

// Every test signs its rep in itself, in one fresh browser.
test.use({ storageState: { cookies: [], origins: [] } });

async function companiesOf(
  page: Page,
  search = '',
): Promise<SalesRepCompaniesResponse> {
  const query = search ? `?search=${encodeURIComponent(search)}` : '';
  const response = await apiGet(
    page.request,
    `/api/sales-rep/companies${query}`,
  );
  expect(response.ok(), '/api/sales-rep/companies did not answer 200').toBe(
    true,
  );
  return response.json();
}

/** Signed in on the picker, with the rep's first page of companies. */
async function onPicker(page: Page): Promise<SalesRepCompany[]> {
  await login(page, repCredentials.H);
  await loadedOn(page, PICKER);
  const { count, companies } = await companiesOf(page);
  expect(count, 'the test rep needs more than one company').toBeGreaterThan(1);
  await expect(page.getByTestId('sales-rep-picker-all')).toBeVisible({
    timeout: PAGE_TIMEOUT,
  });
  return companies;
}

const row = (page: Page, id: string) =>
  page.getByTestId('sales-rep-picker').locator(`[data-company-id="${id}"]`);

test.describe('Sales rep company picker', () => {
  outOfScopeWithoutRep('H');

  test('lists every company with its customer number, without an access badge', async ({
    page,
  }) => {
    const companies = await onPicker(page);

    await expect(
      page.getByTestId('sales-rep-picker-all').locator('h3'),
    ).toHaveText(new RegExp(`\\(${companies.length}\\)`));
    for (const company of companies) {
      const companyRow = row(page, company.id);
      await expect(companyRow).toContainText(company.name);
      if (company.customerNumber) {
        await expect(companyRow).toContainText(company.customerNumber);
      }
      if (company.district) {
        await expect(companyRow).toContainText(company.district.name);
      }
      await expect(companyRow.locator('[data-slot="badge"]')).toHaveCount(0);
    }
  });

  test('loads with the server and browser renders matching', async ({
    page,
  }) => {
    await onPicker(page);

    await expectNoConsoleErrors(page, async () => {
      await page.goto(PICKER);
    });
    await expect(page.getByTestId('sales-rep-picker-all')).toBeVisible({
      timeout: PAGE_TIMEOUT,
    });
  });

  test('searches by part of the customer number and by name', async ({
    page,
  }) => {
    const companies = await onPicker(page);
    const numbered = companies.find((c) => (c.customerNumber ?? '').length > 4);
    expect(
      numbered,
      'the test rep needs a company with a customer number',
    ).toBeTruthy();
    const search = page.getByTestId('sales-rep-picker-search');

    const part = numbered!.customerNumber!.slice(0, 4);
    await search.fill(part);
    const byNumber = await companiesOf(page, part);
    await expect(
      page.getByTestId('sales-rep-picker-results').locator('[data-company-id]'),
    ).toHaveCount(byNumber.count, { timeout: PAGE_TIMEOUT });
    await expect(row(page, numbered!.id)).toBeVisible();

    const word = numbered!.name.split(' ')[0]!.toLowerCase();
    await search.fill(word);
    await expect(row(page, numbered!.id)).toBeVisible({
      timeout: PAGE_TIMEOUT,
    });

    await search.fill('no company is called this');
    await expect(
      page.getByText('Inget företag matchar din sökning.'),
    ).toBeVisible({ timeout: PAGE_TIMEOUT });
  });

  test('picking a company opens its portal, and it is recently used on the picker', async ({
    page,
  }) => {
    const [, picked] = await onPicker(page);

    await openCompany(page, row(page, picked!.id));

    // Working for it, the picker shows it as the current company.
    await page.goto(PICKER);
    await waitForHydration(page);
    await expect(
      page
        .getByTestId('sales-rep-picker-current')
        .locator(`[data-company-id="${picked!.id}"]`),
    ).toBeVisible({ timeout: PAGE_TIMEOUT });
    await expect(
      page
        .getByTestId('sales-rep-picker-all')
        .locator(`[data-company-id="${picked!.id}"]`),
    ).toHaveCount(0);

    // Signed in again, it is among the recently used.
    await page.getByTestId('sales-rep-sign-out').first().click();
    await page.waitForURL((url) => !url.pathname.includes('/sales-rep/'));
    await onPicker(page);
    // The recent list is read in the browser, after the page has loaded.
    await expect(
      page
        .getByTestId('sales-rep-picker-recent')
        .locator(`[data-company-id="${picked!.id}"]`),
    ).toBeVisible({ timeout: PAGE_TIMEOUT });
    await expect(
      page
        .getByTestId('sales-rep-picker-all')
        .locator(`[data-company-id="${picked!.id}"]`),
    ).toHaveCount(0);
  });

  test('a direct link opens a company the rep reaches', async ({ page }) => {
    const [company] = await onPicker(page);

    const started = page.waitForResponse(isSessionStart);
    await page.goto(`${OPEN}?company=${company!.id}&to=${PORTAL}`);

    expect((await started).ok(), 'the session did not start').toBe(true);
    await loadedOn(page, PORTAL);
  });

  test('a direct link while signed out goes through sign-in and back to the link', async ({
    page,
    context,
  }) => {
    const [company] = await onPicker(page);
    await context.clearCookies();
    const link = `${OPEN}?company=${company!.id}&to=${PORTAL}`;

    await page.goto(link);
    await expect(page).toHaveURL(/\/se\/sv\/login\?redirect=/);
    await waitForHydration(page);
    await page.getByTestId('login-email').fill(repCredentials.H.username);
    await page.getByTestId('login-password').fill(repCredentials.H.password);
    const started = page.waitForResponse(isSessionStart);
    await page.getByTestId('login-submit').click();

    expect((await started).ok(), 'the session did not start').toBe(true);
    await loadedOn(page, PORTAL);
  });

  test('a direct link to another company says nothing about it', async ({
    page,
  }) => {
    const companies = await onPicker(page);

    await page.goto(`${OPEN}?company=999999999`);

    const unavailable = page.getByTestId('sales-rep-customer-unavailable');
    await expect(unavailable).toContainText(
      'Det här företaget finns inte bland dina kunder',
      { timeout: PAGE_TIMEOUT },
    );
    for (const company of companies) {
      await expect(page.locator('body')).not.toContainText(company.name);
    }
    await unavailable.getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`${PICKER}$`));
  });
});

test.describe('Sales rep company picker: a rep who also buys', () => {
  outOfScopeWithoutRep('I');

  test('is sent from a direct company link to the start page, at its own company', async ({
    page,
  }) => {
    await login(page, repCredentials.I);
    // A goto during the sign-in redirect's hydration is interrupted by a reload.
    await loadedOn(page, PICKER);
    await openOwnCompany(page);

    await page.goto(`${OPEN}?company=3`);

    await expect(page).toHaveURL(START);
  });
});
