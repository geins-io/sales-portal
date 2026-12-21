import { test, expect, type Page } from './fixtures';
import { login, outOfScopeWithoutRep, repCredentials } from './helpers';
import { apiGet } from './api-call';
import { PORTAL, loadedOn, workFor } from './sales-rep';
import { PAGE_TIMEOUT } from './portal-shared';
import { ORDER_LIST_MAX_TAKE } from '../../shared/constants/order';

/**
 * A rep working for a customer sees on the Orders tab only the orders they
 * placed for it, read only: the company is one where the rep has placed
 * several.
 */

outOfScopeWithoutRep('H');

const PICKER = '/se/sv/sales-rep/choose-customer';
const COMPANY = 'Sonora Lab AB';
const ORDERS = `${PORTAL}/orders`;
/** The order a buyer of the company placed from one of the rep's quotations. */
const FROM_QUOTATION = { id: 1270, buyer: 'Sales Portal Test User 6 Testing' };

test.use({ storageState: { cookies: [], origins: [] } });

interface OrderListRead {
  orders: {
    id: number;
    publicId?: string;
    createdAt?: string | null;
    placedBy?: string | null;
  }[];
  total: number;
}

async function readList(page: Page, query: string): Promise<OrderListRead> {
  const response = await apiGet(page.request, `/api/orders?${query}`);
  expect(response.ok(), `/api/orders?${query} did not answer 200`).toBe(true);
  return (await response.json()) as OrderListRead;
}

/** Every page of the list `query` reads, joined, with the list's total. */
async function readAll(page: Page, query: string): Promise<OrderListRead> {
  const orders: OrderListRead['orders'] = [];
  for (let skip = 0; ; skip += ORDER_LIST_MAX_TAKE) {
    const read = await readList(
      page,
      `${query}${query && '&'}skip=${skip}&take=${ORDER_LIST_MAX_TAKE}`,
    );
    orders.push(...read.orders);
    if (read.orders.length === 0 || skip + read.orders.length >= read.total) {
      return { orders, total: read.total };
    }
  }
}

const idsOf = (read: OrderListRead) => read.orders.map(({ id }) => id);

test.describe('A rep working for a customer', () => {
  test('sees only their own orders on the Orders tab, counted, paged and searched, and a row opens the order', async ({
    page,
  }) => {
    await login(page, repCredentials.H);
    await loadedOn(page, PICKER);
    await workFor(page, COMPANY);

    const me = await apiGet(page.request, '/api/auth/me');
    expect(me.ok(), '/api/auth/me did not answer 200').toBe(true);
    const repName = ((await me.json()) as { salesRep?: { name?: string } })
      .salesRep?.name;
    expect(repName, 'the rep has no name').toBeTruthy();

    // Every row names the rep, but the order the buyer placed from the rep's
    // quotation, which names the buyer.
    const all = await readAll(page, '');
    expect(
      all.total,
      `the rep placed fewer than 3 orders for ${COMPANY}`,
    ).toBeGreaterThanOrEqual(3);
    expect(all.orders).toHaveLength(all.total);
    const names = new Map(all.orders.map(({ id, placedBy }) => [id, placedBy]));
    expect(
      names.get(FROM_QUOTATION.id),
      `order ${FROM_QUOTATION.id} does not name the buyer who placed it`,
    ).toBe(FROM_QUOTATION.buyer);
    names.delete(FROM_QUOTATION.id);
    expect(new Set(names.values())).toEqual(new Set([repName]));

    // Newest first, as the page says, so the first row is the newest.
    const placedAt = all.orders.map(({ createdAt }) => Date.parse(createdAt!));
    expect(placedAt.every(Number.isFinite), 'a row has no createdAt').toBe(
      true,
    );
    expect(placedAt).toEqual([...placedAt].sort((a, b) => b - a));

    // Two pages are the first rows of the whole list, in its order.
    const first = await readList(page, 'skip=0&take=2');
    const second = await readList(page, 'skip=2&take=2');
    expect([...idsOf(first), ...idsOf(second)]).toEqual(idsOf(all).slice(0, 4));
    expect(first.total).toBe(all.total);

    // "Only mine" is left out, not refused: the list is already their own.
    const mine = await readAll(page, 'mine=true');
    expect(idsOf(mine)).toEqual(idsOf(all));

    // A search for the newest order's number finds it, counted as it reads.
    const newest = all.orders[0]!;
    const number = String(newest.id);
    const searched = await readAll(page, `search=${number}`);
    expect(idsOf(searched)).toContain(newest.id);
    expect(searched.total).toBe(searched.orders.length);
    expect(searched.total).toBeLessThan(all.total);

    await page.goto(ORDERS);
    await loadedOn(page, ORDERS);
    await expect(page.getByTestId('portal-orders-table')).toBeVisible({
      timeout: PAGE_TIMEOUT,
    });
    await expect(page.getByTestId('orders-mine')).toHaveCount(0);
    const visibleRowIds = () =>
      page
        .locator('[data-testid="order-row"]:visible')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-id')));
    expect(await visibleRowIds()).toEqual(idsOf(all).slice(0, 20).map(String));

    await page.getByTestId('orders-search').fill(number);
    await expect
      .poll(visibleRowIds, { timeout: PAGE_TIMEOUT })
      .toEqual(idsOf(searched).slice(0, 20).map(String));

    await page
      .locator(
        `[data-testid="portal-orders-table"] a[href*="/portal/orders/${newest.publicId}"]:visible`,
      )
      .first()
      .click();
    await loadedOn(page, `${ORDERS}/${newest.publicId}`);
    await expect(page.getByTestId('order-detail')).toBeVisible({
      timeout: PAGE_TIMEOUT,
    });
  });
});
