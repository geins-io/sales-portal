import { test, expect, type Page } from './fixtures';
import { outOfScope, routerPush, waitForHydration } from './helpers';
import { apiGet } from './api-call';

/**
 * Markets that share an alias (`DK|SEK`, `DK|DKK`) share the URL. Each one is
 * still a row of its own in the market switcher, and picking it keeps the URL
 * while the page, its API calls and their prices move to that market. The
 * choice lives in the `market-id` cookie, so it must survive both a client
 * navigation and a full reload.
 *
 * Signed out. Runs only on a tenant where two markets share an alias.
 */

interface StoreMarket {
  id: string;
  alias: string;
  currency: string | null;
}

interface Target {
  alias: string;
  locale: string;
  first: StoreMarket;
  second: StoreMarket;
  markets: StoreMarket[];
}

async function sharedAliasTarget(page: Page): Promise<Target | null> {
  const configResponse = await apiGet(page.request, '/api/config');
  expect(configResponse.ok(), 'GET /api/config must succeed').toBe(true);
  const config = await configResponse.json();
  const marketsResponse = await apiGet(page.request, '/api/markets');
  expect(marketsResponse.ok(), 'GET /api/markets must succeed').toBe(true);
  const markets: StoreMarket[] = await marketsResponse.json();

  for (const m of markets) {
    const sameAlias = markets.filter(
      (o) => o.alias === m.alias && o.currency && o.currency !== m.currency,
    );
    if (m.currency && sameAlias.length > 0) {
      return {
        alias: m.alias,
        locale: String(config?.locale ?? config?.availableLocales?.[0] ?? '')
          .split('-')[0]!
          .toLowerCase(),
        first: m,
        second: sameAlias[0]!,
        markets,
      };
    }
  }
  return null;
}

/** A cookie's value as the server reads it: `market-id` is sent encoded. */
async function cookie(page: Page, name: string): Promise<string | undefined> {
  const value = (await page.context().cookies()).find(
    (c) => c.name === name,
  )?.value;
  return value === undefined ? undefined : decodeURIComponent(value);
}

/** The currency of the first listed product, as the page's own call answers. */
async function listCurrency(page: Page, marketId?: string): Promise<string> {
  const response = await apiGet(page.request, '/api/product-lists/products', {
    params: { take: 1, ...(marketId ? { market: marketId } : {}) },
  });
  expect(response.ok(), 'GET /api/product-lists/products').toBe(true);
  const body = await response.json();
  return body?.products?.[0]?.unitPrice?.currency?.code ?? '';
}

async function pick(page: Page, marketId: string): Promise<void> {
  await page.getByTestId('market-switcher-trigger').click();
  await Promise.all([
    page.waitForEvent('load'),
    page.locator(`[data-market-id="${marketId}"]`).click(),
  ]);
  await waitForHydration(page);
}

test.describe('Markets that share an alias', () => {
  test('each one can be picked, and stays picked', async ({ page }) => {
    const target = await sharedAliasTarget(page);
    outOfScope(
      target === null,
      'tenant-config',
      'no two markets share an alias',
    );
    const { alias, locale, first, second, markets } = target!;

    await page.goto(`/${alias}/${locale}/`);
    await waitForHydration(page);
    expect(await cookie(page, 'market-id')).toBe(first.id);
    await expect(page.getByTestId('market-switcher-trigger')).toHaveText(
      `${alias.toUpperCase()} (${first.currency})`,
    );

    await pick(page, second.id);
    await expect(page).toHaveURL(new RegExp(`/${alias}/${locale}/`));
    expect(await cookie(page, 'market-id')).toBe(second.id);
    expect(await cookie(page, 'market')).toBe(alias);
    await expect(page.getByTestId('market-switcher-trigger')).toHaveText(
      `${alias.toUpperCase()} (${second.currency})`,
    );

    // A client navigation keeps the market: its calls name the market id.
    const productLink = page
      .locator(`main a[href^="/${alias}/${locale}/p/"]`)
      .first();
    await expect(
      productLink,
      'the start page must link a product',
    ).toBeAttached();
    const listCall = page.waitForRequest(
      (r) => r.url().includes('/api/') && r.url().includes('market='),
    );
    await productLink.dispatchEvent('click');
    const call = new URL((await listCall).url());
    expect(call.searchParams.get('market')).toBe(second.id);
    await waitForHydration(page);

    // A full reload keeps it too.
    await page.reload();
    await waitForHydration(page);
    expect(await cookie(page, 'market-id')).toBe(second.id);
    await expect(page.getByTestId('market-switcher-trigger')).toHaveText(
      `${alias.toUpperCase()} (${second.currency})`,
    );

    // A client navigation to another alias drops the id, which holds only for
    // the alias it was resolved for: the calls name the new alias instead.
    const other = markets.find((m) => m.alias !== alias && m.currency);
    if (other) {
      const otherCall = page.waitForRequest(
        (r) => r.url().includes('/api/') && r.url().includes('market='),
      );
      await routerPush(page, `/${other.alias}/${locale}/`);
      const sent = new URL((await otherCall).url()).searchParams.get('market');
      expect(sent).toBe(other.alias);
      expect(await listCurrency(page, sent!)).toBe(
        markets.find((m) => m.alias === other.alias)!.currency,
      );
      await page.waitForLoadState('networkidle');
    }

    // The same call answers each market in its own currency.
    expect(await listCurrency(page, first.id)).toBe(first.currency);
    expect(await listCurrency(page, second.id)).toBe(second.currency);

    await pick(page, first.id);
    expect(await cookie(page, 'market-id')).toBe(first.id);
  });
});
