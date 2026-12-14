import { test, expect, type Page } from './fixtures';
import { login, outOfScopeWithoutRep, repCredentials } from './helpers';
import { apiGet } from './api-call';
import { PORTAL, loadedOn, workFor } from './sales-rep';
import { QUOTE_LIST_PAGE_SIZE } from '../../shared/constants/quote';
import type { QuoteListPage } from '../../shared/types/quote';
import type { SalesRepProfile } from '../../shared/types/sales-rep';

/**
 * A rep working for a customer follows up its quotations but does not answer
 * them: Geins refuses accept, reject and finalize in a customer session. The
 * company is one with a sent request and an offer it could order at once.
 */

outOfScopeWithoutRep('H');

const PICKER = '/se/sv/sales-rep/choose-customer';
const COMPANY = 'Sonora Lab AB';
const ANSWERS = ['quote-withdraw', 'decline-btn', 'accept-btn'];
/** A quotation the merchant sent the rep at the company; its status may change. */
const MERCHANT_SENT = '2612-2-0762-00';
const TABS = ['all', 'drafts', 'requests', 'quotations'];

test.use({ storageState: { cookies: [], origins: [] } });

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

/** What `path` answers the session, as JSON. */
async function readJson<T>(page: Page, path: string): Promise<T> {
  const response = await apiGet(page.request, path);
  expect(response.ok(), `${path} did not answer 200`).toBe(true);
  return (await response.json()) as T;
}

/** The list's rows in the layout the screen shows: the table or the cards. */
function shownRows(page: Page) {
  return page.getByTestId('quotation-row').filter({ visible: true });
}

/** One look at `tab`: what the page shows and what the API answers now. */
async function lookAt(page: Page, path: string, tab: string) {
  await page.goto(path);
  await loadedOn(page, path);
  const button = page.getByTestId(`quotations-filter-${tab}`);
  if (tab !== 'all') {
    const listRead = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/quotes' && url.searchParams.get('tab') === tab
      );
    });
    await button.click();
    await listRead;
  }
  await expect(button).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('quotations-loading')).toBeHidden();
  const [{ counts }, read] = await Promise.all([
    readJson<{ counts: Record<string, number> }>(page, '/api/quotes/counts'),
    readJson<QuoteListPage>(
      page,
      `/api/quotes?tab=${tab}&take=${QUOTE_LIST_PAGE_SIZE}`,
    ),
  ]);
  const shown = {
    count: Number(
      await page.getByTestId(`quotations-filter-count-${tab}`).textContent(),
    ),
    rows: await shownRows(page).count(),
  };
  return {
    read,
    agree:
      counts[tab] === read.total &&
      shown.count === read.total &&
      shown.rows === Math.min(read.total, QUOTE_LIST_PAGE_SIZE),
    seen: { count: counts[tab], total: read.total, shown },
  };
}

test.describe('A rep working for a customer', () => {
  test('lists only its own quotations there, each tab counting its rows', async ({
    page,
  }) => {
    // Other specs add and delete this rep's drafts here as it runs, so each
    // tab is looked at again until the page and the API agree.
    test.slow();
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    await workFor(page, COMPANY);
    const { salesRep } = await readJson<{ salesRep: SalesRepProfile }>(
      page,
      '/api/auth/me',
    );
    const listPath = `${PORTAL}/quotations`;

    for (const tab of TABS) {
      let look: Awaited<ReturnType<typeof lookAt>> | undefined;
      await expect
        .poll(
          async () => {
            look = await lookAt(page, listPath, tab);
            return look.agree ? 'agree' : look.seen;
          },
          { message: `the ${tab} tab counts its rows`, timeout: 60_000 },
        )
        .toBe('agree');
      for (const quote of look!.read.quotes) {
        expect(quote.ownerName, `${quote.quoteNumber} is not the rep's`).toBe(
          salesRep.name,
        );
      }
    }

    // The quotation the merchant sent is found under its tab.
    const sent = await readJson<QuoteListPage>(
      page,
      `/api/quotes?tab=quotations&search=${MERCHANT_SENT}`,
    );
    expect(sent.quotes.map((quote) => quote.quoteNumber)).toContain(
      MERCHANT_SENT,
    );
    await page.getByTestId('quotations-search').fill(MERCHANT_SENT);
    await expect(
      shownRows(page).filter({ hasText: MERCHANT_SENT }),
    ).toBeVisible();
  });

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
