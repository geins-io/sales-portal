import { expect, type Locator, type Page, type Response } from './fixtures';
import { waitForHydration } from './helpers';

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
