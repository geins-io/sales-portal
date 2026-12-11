import { test, expect, type Page } from './fixtures';
import {
  hasE2ECredentials,
  login,
  outOfScope,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { loadedOn, openCompany, openOwnCompany } from './sales-rep';
import { PAGE_TIMEOUT } from './portal-shared';

/**
 * Saved lists belong to who the page is for: a buyer, or a rep for one
 * company. In one browser, a rep who also buys (`I`) sees its own company's
 * lists only there, a customer's only in that customer's session, and the
 * next buyer to sign in sees neither.
 */

const LISTS = '/se/sv/portal/lists';
const PICKER = '/se/sv/sales-rep/choose-customer';
const START = '/se/sv/';
const CUSTOMER = 'Example Industri AB';

// One fresh browser: the lists live in its storage.
test.use({ storageState: { cookies: [], origins: [] } });

async function openLists(page: Page): Promise<void> {
  await page.goto(LISTS);
  await loadedOn(page, LISTS);
}

async function createList(page: Page, name: string): Promise<void> {
  await openLists(page);
  await page.getByTestId('saved-lists-create').click();
  await page.getByTestId('create-list-name').fill(name);
  await page.getByTestId('create-list-submit').click();
  await page.waitForURL(/\/portal\/saved-lists\/[\w-]+/, {
    timeout: PAGE_TIMEOUT,
  });
}

/** The names on the lists page, once it has rendered its table or its empty state. */
async function listNames(page: Page): Promise<string[]> {
  await openLists(page);
  await expect(
    page
      .getByTestId('saved-lists-table')
      .or(page.getByTestId('saved-lists-empty')),
  ).toBeVisible({ timeout: PAGE_TIMEOUT });
  return page.getByTestId('saved-list-row').allTextContents();
}

function named(names: string[], name: string): boolean {
  return names.some((text) => text.includes(name));
}

/** "Byt företag" for this viewport: the top bar's, or the menu's below lg. */
async function openSwitchPanel(page: Page, isMobile: boolean) {
  await page.goto(START);
  await loadedOn(page, START);
  if (isMobile) {
    await page.getByTestId('mobile-nav-trigger').click();
    await page.getByTestId('mobile-nav-switch-company').click();
  } else {
    await page.getByTestId('topbar-switch-company').click();
  }
  return page.getByTestId('sales-rep-switch-panel');
}

async function signOut(page: Page, isMobile: boolean): Promise<void> {
  if (isMobile) {
    await page.getByTestId('mobile-nav-trigger').click();
    await page.getByTestId('mobile-nav-logout').click();
  } else {
    await page.getByTestId('topbar-logout').click();
  }
  await page.waitForURL((url) => url.pathname === START);
  await waitForHydration(page);
}

test.describe('Saved lists in one browser, per identity', () => {
  outOfScopeWithoutRep('I');

  test('each identity sees only its own lists', async ({ page, isMobile }) => {
    test.slow();
    const stamp = Date.now();
    const ownList = `Own company ${stamp}`;
    const customerList = `Customer ${stamp}`;

    await login(page, repCredentials.I);
    await loadedOn(page, PICKER);
    await openOwnCompany(page);
    await createList(page, ownList);
    expect(named(await listNames(page), ownList)).toBe(true);

    // The same person for a customer is another identity.
    const panel = await openSwitchPanel(page, isMobile);
    await openCompany(
      page,
      panel.locator('button[data-company-id]', { hasText: CUSTOMER }).first(),
    );
    expect(named(await listNames(page), ownList)).toBe(false);
    await createList(page, customerList);

    // Back at the own company: its own list, not the customer's.
    await page.getByTestId('sales-rep-switch').click();
    await openOwnCompany(page, page.getByTestId('sales-rep-switch-panel'));
    const atOwn = await listNames(page);
    expect(named(atOwn, ownList)).toBe(true);
    expect(named(atOwn, customerList)).toBe(false);

    // The next buyer in this browser sees neither.
    await signOut(page, isMobile);
    await login(page);
    const buyers = await listNames(page);
    expect(named(buyers, ownList)).toBe(false);
    expect(named(buyers, customerList)).toBe(false);
  });
});

test.describe('Saved lists from before they had an owner', () => {
  outOfScope(
    !hasE2ECredentials(),
    'no-credentials',
    'needs a signed-in buyer (set E2E_USERNAME / E2E_PASSWORD in .env)',
  );

  test('stay with the buyer who signs in', async ({ page }) => {
    const name = `Before owners ${Date.now()}`;
    await page.goto(START);
    await waitForHydration(page);
    await page.evaluate((listName) => {
      const now = Date.now();
      localStorage.setItem(
        'geins-lists',
        JSON.stringify([
          {
            id: 'saved-before',
            name: listName,
            items: [],
            createdAt: now,
            updatedAt: now,
          },
        ]),
      );
    }, name);

    await login(page);
    expect(named(await listNames(page), name)).toBe(true);
    expect(
      await page.evaluate(() => localStorage.getItem('geins-lists')),
    ).toBeNull();
  });
});
