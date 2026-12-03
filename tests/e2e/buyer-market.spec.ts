import { test, expect, type Page } from './fixtures';
import {
  e2eCredentials,
  fillLoginForm,
  hasE2ECredentials,
  outOfScope,
  waitForHydration,
} from './helpers';
import { apiRoute, apiGet } from './api-call';
import { singleMarketBuyerCredentials, type SingleMarketBuyer } from './target';

/**
 * A signed-in buyer lands on one of their own markets, the ones Geins lists in
 * `getUser.availableChannels`, and the market switcher offers only those. The
 * landing reads the user and fails open, so a broken read leaves the buyer
 * where they started with nothing else visibly wrong; this spec is what
 * notices.
 *
 * The URL alone cannot tell: the deep-link guard (server/middleware/
 * 01.buyer-market.ts) also redirects a buyer allowed on one market only, so
 * the tests read the sign-in answer itself.
 */

interface StoreMarket {
  id: string;
  alias: string;
  currency: string | null;
}

interface SignIn {
  market?: string | null;
  marketId?: string | null;
  markets?: string[] | null;
}

interface Tenant {
  markets: StoreMarket[];
  aliases: string[];
  defaultMarket: string;
  locale: string;
}

async function readTenant(page: Page): Promise<Tenant> {
  const configResponse = await apiGet(page.request, '/api/config');
  expect(configResponse.ok(), 'GET /api/config must succeed').toBe(true);
  const config = await configResponse.json();
  const marketsResponse = await apiGet(page.request, '/api/markets');
  expect(marketsResponse.ok(), 'GET /api/markets must succeed').toBe(true);
  const aliases: string[] = config?.availableMarkets ?? [];
  return {
    markets: await marketsResponse.json(),
    aliases,
    defaultMarket: config?.market ?? aliases[0] ?? '',
    locale: String(config?.locale ?? config?.availableLocales?.[0] ?? '')
      .split('-')[0]!
      .toLowerCase(),
  };
}

function sharedAliases(markets: StoreMarket[]): string[] {
  const seen = new Map<string, number>();
  for (const m of markets) seen.set(m.alias, (seen.get(m.alias) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([alias]) => alias);
}

/** Signs in on `path` and answers what the sign-in itself returned. */
async function signInFrom(
  page: Page,
  path: string,
  credentials: { username: string; password: string },
): Promise<SignIn> {
  // The page navigates away right after sign-in, which discards the response
  // body, so it is read on the way through.
  let answer: SignIn = {};
  await page.route(apiRoute('/api/auth/login'), async (route) => {
    const response = await route.fetch();
    answer = await response.json();
    await route.fulfill({ response });
  });

  await page.goto(path);
  await waitForHydration(page);
  await fillLoginForm(page, credentials.username, credentials.password);
  const [login] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/auth/login') && r.request().method() === 'POST',
    ),
    page.locator('[data-testid="login-submit"]').click(),
  ]);
  expect(login.ok(), `sign-in answered HTTP ${login.status()}`).toBe(true);
  return answer;
}

/** A cookie's value as the server reads it: `market-id` is sent encoded. */
async function cookie(page: Page, name: string): Promise<string | undefined> {
  const value = (await page.context().cookies()).find(
    (c) => c.name === name,
  )?.value;
  return value === undefined ? undefined : decodeURIComponent(value);
}

function credentialsOf(buyer: SingleMarketBuyer) {
  const credentials = singleMarketBuyerCredentials[buyer];
  outOfScope(
    !credentials.username || !credentials.password,
    'no-credentials',
    `needs E2E_USERNAME_${buyer} / E2E_PASSWORD_${buyer}`,
  );
  return credentials;
}

test.describe('Buyer market on sign-in', () => {
  test('moves a buyer who signs in on a market not theirs to their own', async ({
    page,
  }) => {
    outOfScope(
      !hasE2ECredentials(),
      'no-credentials',
      'signing in needs E2E_USERNAME / E2E_PASSWORD',
    );
    const { aliases, defaultMarket, locale } = await readTenant(page);
    const startMarket = aliases.find((m) => m !== defaultMarket);
    outOfScope(!startMarket, 'tenant-config', 'the tenant serves one market');

    const answer = await signInFrom(
      page,
      `/${startMarket}/${locale}/login`,
      e2eCredentials,
    );
    outOfScope(
      !answer.markets,
      'tenant-config',
      'Geins lists no markets for the e2e buyer',
    );
    outOfScope(
      !answer.marketId,
      'tenant-config',
      `the e2e buyer may use market ${startMarket}`,
    );

    expect(answer.markets, 'the buyer lands on one of their markets').toContain(
      answer.marketId,
    );
    await expect(
      page,
      `the buyer must leave /${startMarket}/ for /${answer.market}/`,
    ).toHaveURL(new RegExp(`/${answer.market}/${locale}/`), { timeout: 20000 });
    expect(await cookie(page, 'market')).toBe(answer.market);
    expect(await cookie(page, 'market-id')).toBe(answer.marketId);
  });

  // Two markets share an alias, and buyer C may use only one of them. Signing
  // in from the other keeps the URL and moves the market id.
  test('moves a buyer between markets that share an alias', async ({
    page,
  }) => {
    const credentials = credentialsOf('C');
    const { markets, locale } = await readTenant(page);
    const shared = sharedAliases(markets);
    outOfScope(
      shared.length === 0,
      'tenant-config',
      'no two markets share an alias',
    );
    const alias = shared[0]!;
    const [own, other] = markets.filter((m) => m.alias === alias);

    // Start on the other market of the alias, as the switcher would leave it.
    await page.goto(`/${alias}/${locale}/`);
    await page.context().addCookies([
      {
        name: 'market-id',
        value: other!.id,
        url: new URL(page.url()).origin,
      },
    ]);
    const answer = await signInFrom(
      page,
      `/${alias}/${locale}/login`,
      credentials,
    );
    outOfScope(
      !answer.markets?.includes(own!.id) || answer.markets.includes(other!.id),
      'tenant-config',
      `buyer C must be allowed on ${own!.id} and not on ${other!.id}`,
    );

    expect(answer.market).toBe(alias);
    expect(answer.marketId).toBe(own!.id);
    await page.waitForURL((url) => !url.pathname.includes('/login'), {
      timeout: 20000,
    });
    await expect(page).toHaveURL(new RegExp(`/${alias}/${locale}/`));
    await waitForHydration(page);
    expect(await cookie(page, 'market-id')).toBe(own!.id);
    expect(await cookie(page, 'market')).toBe(alias);
    if (answer.markets!.length === 1) {
      await expect(page.getByTestId('market-switcher-trigger')).toHaveCount(0);
    }
  });

  test('shows a buyer with one market no market switcher', async ({ page }) => {
    const credentials = credentialsOf('J');
    const { markets, locale, defaultMarket } = await readTenant(page);
    // Buyer J belongs to a tenant whose aliases are unique.
    outOfScope(
      sharedAliases(markets).length > 0,
      'tenant-config',
      'two markets share an alias',
    );
    outOfScope(
      markets.length < 2,
      'tenant-config',
      'the tenant has one market',
    );

    const answer = await signInFrom(
      page,
      `/${defaultMarket}/${locale}/login`,
      credentials,
    );
    outOfScope(
      answer.markets?.length !== 1,
      'tenant-config',
      'buyer J is not set up with exactly one market',
    );

    await page.waitForURL((url) => !url.pathname.includes('/login'), {
      timeout: 20000,
    });
    await waitForHydration(page);
    await expect(page.getByTestId('market-switcher-trigger')).toHaveCount(0);
  });
});
