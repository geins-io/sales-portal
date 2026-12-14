import { expect, type Locator, type Page, type Response } from './fixtures';
import { apiGet } from './api-call';
import { waitForHydration } from './helpers';
import type { SalesRepCompaniesResponse } from '../../shared/types/sales-rep';

/** What more than one sales-rep spec hands a rep over to a customer with. */

export const PORTAL = '/se/sv/portal';

/** The request that starts working for a company. */
export function isSessionStart(response: Response): boolean {
  return (
    response.url().includes('/api/sales-rep/session') &&
    response.request().method() === 'POST'
  );
}

/**
 * Waits for the full page load onto `path`, as a goto does. A page's server
 * render waits on Geins reads that can take longer than the expect timeout.
 * Matches the pathname only: a direct link or a sign-in URL carries `path`
 * in its query and would pass before the page has loaded.
 */
export async function loadedOn(page: Page, path: string): Promise<void> {
  await page.waitForURL((url) => url.pathname === path);
  await waitForHydration(page);
}

/**
 * Opens `row` on a picker: the session starts, then `path` loads. Answers
 * the session start.
 */
export async function openCompany(
  page: Page,
  row: Locator,
  path = PORTAL,
): Promise<Response> {
  const [started] = await Promise.all([
    page.waitForResponse(isSessionStart),
    row.click(),
  ]);
  expect(started.ok(), 'the session did not start').toBe(true);
  await loadedOn(page, path);
  return started;
}

/** Opens the rep's company `name` on the picker the page is on. */
export async function workFor(page: Page, name: string): Promise<void> {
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

/** The request that goes to work at a rep's own company. */
export function isOwnCompanyStart(response: Response): boolean {
  return (
    response.url().includes('/api/sales-rep/own-company') &&
    response.request().method() === 'POST'
  );
}

/**
 * Opens "Ditt företag" on a picker: the own company's portal loads, with no
 * customer session.
 */
export async function openOwnCompany(page: Page, scope: Locator | Page = page) {
  // Also from the portal itself: the same URL loads again, and its pathname
  // alone would match the page being left.
  const loaded = page.waitForEvent('load');
  const [started] = await Promise.all([
    page.waitForResponse(isOwnCompanyStart),
    scope.getByTestId('sales-rep-pick-own').click(),
  ]);
  expect(started.ok(), 'going to the own company failed').toBe(true);
  await loaded;
  await loadedOn(page, PORTAL);
}
