import { test, expect, type Page } from './fixtures';
import {
  E2E_DATA_PREFIX,
  isConfigurable,
  login,
  outOfScope,
  outOfScopeWithoutRep,
  repCredentials,
  waitForHydration,
} from './helpers';
import { apiGet } from './api-call';
import { openQuoteMenu } from './quote-menu';
import { localeText } from './locale-text';
import { unitsAvailable, type StockedCandidate } from './product-choice';
import { PORTAL, loadedOn, workFor } from './sales-rep';

/**
 * A rep working for a customer makes a request draft the way a buyer does:
 * from a product page, then renames it, changes an amount, writes in its
 * thread and deletes it. The draft page shows no thread, so the message goes
 * through the route the thread writes with and is read back from it. Every
 * draft of the run is deleted afterwards, also when the test fails halfway.
 */

outOfScopeWithoutRep('H');

test.use({ storageState: { cookies: [], origins: [] } });
// A new draft goes through a cart of its own and can take a while.
test.describe.configure({ timeout: 240_000 });

const PICKER = '/se/sv/sales-rep/choose-customer';
const COMPANY = 'Sonora Lab AB';
const LIST_PATH = `${PORTAL}/quotations`;
const OFF = 'quotes and quoteRequests are not both on for this tenant';
const PAGE_TIMEOUT = 20_000;
const ADD_TIMEOUT = 90_000;
const SAVE_TIMEOUT = 8000;
/** The page's own cap on a save (20 s) plus the amount delay. */
const SAVE_ANSWER_TIMEOUT = 21_000;
/** How long the test presses "Skapa utkast" again after a Geins failure. */
const CREATE_BUDGET = 90_000;
/** Drafts an earlier run left behind; never one a run still uses. */
const STALE_AFTER = 60 * 60 * 1000;
const NAME_PART = '-rep-draft-';

/**
 * How the server answers a create Geins failed. The production build sends
 * the code only, never Geins's text, so the code is all there is to go by.
 */
function geinsFailed(status: number, body: string): boolean {
  if (status !== 502) return false;
  try {
    const { data } = JSON.parse(body) as { data?: { code?: string } };
    return data?.code === 'EXTERNAL_API_ERROR';
  } catch {
    return false;
  }
}

interface ListedDraft {
  id: string;
  name?: string;
  createdAt: string;
}

async function quoteRequestsOn(page: Page): Promise<boolean> {
  const response = await apiGet(page.request, '/api/config');
  expect(response.ok(), '/api/config did not answer 200').toBe(true);
  const { features } = await response.json();
  return (
    features?.quotes?.enabled === true &&
    features?.quoteRequests?.enabled === true
  );
}

async function listDrafts(page: Page): Promise<ListedDraft[]> {
  const response = await apiGet(
    page.request,
    '/api/quotes?tab=drafts&take=100',
  );
  if (!response.ok()) return [];
  return ((await response.json()) as { quotes?: ListedDraft[] }).quotes ?? [];
}

/**
 * Deletes this run's drafts, after a moment for a create that landed late,
 * and the rep's drafts an earlier run left. A leftover goes without a check:
 * the engines running side by side delete the same one at once.
 */
async function deleteDrafts(page: Page, names: string[]): Promise<void> {
  await page.waitForTimeout(3000);
  const now = Date.now();
  for (const draft of await listDrafts(page)) {
    if (draft.name && names.includes(draft.name)) {
      const answer = await page.request.delete(`/api/quotes/${draft.id}`);
      expect(answer.ok(), `draft ${draft.id} was left in Geins`).toBe(true);
    } else if (
      draft.name?.startsWith(E2E_DATA_PREFIX) &&
      draft.name.includes(NAME_PART) &&
      now - Date.parse(draft.createdAt) > STALE_AFTER
    ) {
      await page.request.delete(`/api/quotes/${draft.id}`);
    }
  }
}

/** A plain product with one SKU and stock for one. */
async function plainProduct(page: Page) {
  const response = await apiGet(page.request, '/api/product-lists/products', {
    params: { take: '50', filter: JSON.stringify({ sort: 'ALPHABETICAL' }) },
  });
  expect(response.ok()).toBe(true);
  const { products = [] } = (await response.json()) as {
    products?: {
      alias?: string;
      name?: string;
      totalStock?: StockedCandidate['stock'];
      configurable?: boolean;
      skus?: { skuId: number }[];
    }[];
  };
  for (const p of products) {
    if (p.configurable || p.skus?.length !== 1 || !p.alias || !p.name) continue;
    if (unitsAvailable(p.totalStock) < 1) continue;
    if (await isConfigurable(page, p.alias)) continue;
    return { alias: p.alias, skuId: p.skus[0]!.skuId, name: p.name };
  }
  throw new Error('no plain product with stock');
}

/**
 * "Skapa utkast" until Geins makes the draft: Geins fails some drafts made at
 * the same moment, which the engines running side by side do.
 */
async function createDraft(page: Page, name: string): Promise<void> {
  const deadline = Date.now() + CREATE_BUDGET;
  for (let attempt = 1; ; attempt++) {
    const answer = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/quotes/drafts' &&
        r.request().method() === 'POST',
      { timeout: ADD_TIMEOUT },
    );
    await page.getByTestId('rename-draft-submit').click();
    const response = await answer;
    if (response.ok()) return;
    const body = await response.text();
    expect(
      geinsFailed(response.status(), body),
      `the draft was not made: ${response.status()} ${body.slice(0, 300)}`,
    ).toBe(true);
    await expect(page.getByTestId('rename-draft-failed')).toBeVisible();
    const late = (await listDrafts(page)).some((d) => d.name === name);
    expect(late, `${name} landed after Geins answered it failed`).toBe(false);
    expect(Date.now() < deadline, `no draft within ${CREATE_BUDGET} ms`).toBe(
      true,
    );
    await page.waitForTimeout(2000 * attempt);
  }
}

/** Make a change that saves the draft, and wait for Geins to take it. */
async function savedAfter(
  page: Page,
  id: string,
  change: () => Promise<unknown>,
): Promise<void> {
  const [answer] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        new URL(response.url()).pathname === `/api/quotes/${id}/request`,
      { timeout: SAVE_ANSWER_TIMEOUT },
    ),
    change(),
  ]);
  expect(answer.ok(), `the draft save answered ${answer.status()}`).toBe(true);
  await expect(page.getByTestId('quote-save-state')).toHaveText(
    await localeText(page, 'portal.quotations.draft.saved'),
    { timeout: SAVE_TIMEOUT },
  );
}

test('A rep makes a request draft for a customer, edits it, writes in its thread and deletes it', async ({
  page,
}, testInfo) => {
  await login(page, repCredentials.H);
  await loadedOn(page, PICKER);
  await workFor(page, COMPANY);
  outOfScope(!(await quoteRequestsOn(page)), 'tenant-config', OFF);

  const run = process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_RUN_ID}.${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`
    : `local${process.ppid}`;
  const repeat = testInfo.repeatEachIndex ? `-${testInfo.repeatEachIndex}` : '';
  const name = `${E2E_DATA_PREFIX}${run}-${testInfo.project.name}${NAME_PART}${Date.now()}${repeat}`;
  const renamed = `${name}-edited`;
  const product = await plainProduct(page);

  try {
    // From the product page, a new draft named in the dialog.
    await page.goto(`/p/${product.alias}`);
    await waitForHydration(page);
    const menu = page.getByTestId('add-to-quote-button');
    await expect(menu).toBeVisible({ timeout: PAGE_TIMEOUT });
    await openQuoteMenu(page);
    await page.getByTestId('add-to-quote-new').click();
    await page.getByTestId('rename-draft-input').fill(name);
    await createDraft(page, name);
    const notice = page.getByTestId('add-to-quote-confirmation');
    await expect(notice).toContainText(name, { timeout: ADD_TIMEOUT });
    await notice.getByTestId('add-to-quote-view').click();
    await page.waitForURL(new RegExp(`${LIST_PATH}/[^/]+$`), {
      timeout: PAGE_TIMEOUT,
    });
    const id = new URL(page.url()).pathname.split('/').pop()!;
    // A table row on a wide screen, a card on a phone.
    const row = page
      .getByTestId('quote-item-row')
      .or(page.getByTestId('quote-item-card'))
      .filter({ hasText: product.name, visible: true });
    await expect(row).toBeVisible({ timeout: PAGE_TIMEOUT });

    // Rename from the ⋯ menu, then change the amount.
    await page.getByTestId('quote-more').click();
    await page.getByTestId('quote-rename').click();
    const nameField = page.getByTestId('quote-name-input');
    await nameField.fill(renamed);
    await savedAfter(page, id, () => nameField.press('Enter'));
    await expect(page.getByTestId('quote-title')).toHaveText(renamed);
    const amount = row.getByRole('spinbutton');
    await savedAfter(page, id, async () => {
      await amount.fill('3');
      await amount.press('Tab');
    });

    const read = await apiGet(page.request, `/api/quotes/${id}`);
    expect(read.ok(), `/api/quotes/${id} did not answer 200`).toBe(true);
    const { quote } = (await read.json()) as {
      quote: {
        name: string;
        status: string;
        lineItems: { skuId: number; quantity: number }[];
      };
    };
    expect(quote.status).toBe('request_draft');
    expect(quote.name).toBe(renamed);
    expect(quote.lineItems.map((l) => [l.skuId, l.quantity])).toEqual([
      [product.skuId, 3],
    ]);

    // The thread takes the rep's message.
    const text = `${name} message`;
    const written = await page.request.post(`/api/quotes/${id}/messages`, {
      data: { message: text },
    });
    expect(written.ok(), `the message answered ${written.status()}`).toBe(true);
    const thread = await apiGet(page.request, `/api/quotes/${id}/messages`);
    expect(thread.ok()).toBe(true);
    const { thread: log } = (await thread.json()) as {
      thread: { entries: { text?: string }[] };
    };
    expect(log.entries.map((entry) => entry.text)).toContain(text);

    // Delete from the ⋯ menu.
    await page.getByTestId('quote-more').click();
    await page.getByTestId('quote-delete').click();
    await page.getByTestId('delete-draft-confirm').click();
    await page.waitForURL(new RegExp(`${LIST_PATH}$`), {
      timeout: PAGE_TIMEOUT,
    });
    expect((await apiGet(page.request, `/api/quotes/${id}`)).status()).toBe(
      404,
    );
  } finally {
    await deleteDrafts(page, [name, renamed]);
  }
});
