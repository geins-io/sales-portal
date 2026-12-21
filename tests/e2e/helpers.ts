import {
  expect,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type PlaywrightWorkerArgs,
} from '@playwright/test';
import { test } from './fixtures';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import {
  BASE_URL,
  e2eCredentials,
  hasE2ECredentials,
  hasRepCredentials,
  PRODUCTION_BUILD,
  repCredentials,
  type TestRep,
} from './target';
import { purchaseCandidates, type StockedCandidate } from './product-choice';
import { signedOutSeesPrices } from './price-visibility';
import { apiGet } from './api-call';
import {
  QUOTE_LIST_MAX_TAKE,
  type QuoteListFilter,
} from '../../shared/constants/quote';

export { e2eCredentials, hasE2ECredentials, repCredentials, type TestRep };

/**
 * E2E Test Helpers
 *
 * Shared utilities for dynamic data discovery, common actions, and assertions.
 * Tests use real Geins API data — no hardcoded slugs.
 *
 * NOTE: Type-prefixed routing (ADR-015)
 * The server middleware redirects `/` to `/{market}/{locale}/` (e.g. `/se/sv/`).
 * When navigating to `/`, Playwright will follow the redirect automatically.
 * Category pages require a `/c/` prefix (e.g. `/c/material`), products require
 * `/p/` (e.g. `/p/product-name`). The menu API returns canonical URLs with
 * market/locale prefixes (e.g. `/se/sv/material`) which must be stripped and
 * have the correct type prefix added before navigation.
 */

// ---------- Declared scope ----------

/**
 * Every reason a test may legitimately not run, as a closed list. A skipped
 * test that carries none of these is "unknown" and fails the run
 * (tests/e2e/reporters/scope-reporter.ts). Adding a reason here is a reviewed
 * change; a bare `test.skip()` / `test.fixme()` in a spec is a lint error.
 *
 * - `no-credentials`: E2E_USERNAME / E2E_PASSWORD not set.
 * - `mobile-project`: the feature is desktop-only (hidden below `lg`).
 * - `dev-server`: the assertion needs the production build (CSP header).
 * - `fixture-missing`: the test account lacks the data (quotes, saved lists) —
 *   data the platform cannot produce yet, not a tenant nobody seeded.
 * - `tenant-config`: the tenant's configuration does not exercise this path
 *   (single locale, no CMS apply page). The dangerous one — "passes on the
 *   configured tenant" says nothing about other tenants. Deriving these from
 *   `/api/config` as assertions is a later step; until then the reporter lists
 *   every instance so they stay visible.
 * - `remote-target`: `E2E_REMOTE=1` — the target is a deployed environment on
 *   purpose, so preflight L0's locality check does not apply.
 * - `feature-hidden`: no template in the app renders the affordance, for any
 *   tenant — the backend and the component are still there, the markup that
 *   mounts it is not. Narrower than `tenant-config` (which is about one
 *   tenant's settings) and than `fixture-missing` (which is about data).
 * - `mutation-gate`: `E2E_ALLOW_ORDERS_FOR` does not name the tenant this
 *   origin resolves to, so the run places no order. The only reason here that
 *   describes a *choice* not to assert; the other eight describe an assertion
 *   that cannot be made.
 * - `browser-engine`: the browser engine, not the app, decides the outcome,
 *   and differently per platform, so no assertion holds on every runner.
 */
export type ScopeReason =
  | 'no-credentials'
  | 'mobile-project'
  | 'dev-server'
  | 'fixture-missing'
  | 'tenant-config'
  | 'remote-target'
  | 'feature-hidden'
  | 'mutation-gate'
  | 'browser-engine';

/**
 * Skip the current test — or, called at file/describe level, every test in
 * the block — as declared out of scope. The only sanctioned way to skip in
 * this suite. Playwright records it as a `skip` annotation whose description
 * starts with the reason; the reporter keys on that prefix, so it works both
 * inside a test and at describe level (where `test.info()` is unavailable).
 */
export function outOfScope(
  condition: boolean,
  reason: ScopeReason,
  detail: string,
): void {
  test.skip(condition, `${reason}: ${detail}`);
}

/**
 * Declares a rep spec out of scope when that rep's credentials are not set.
 * The one check every rep spec uses, at file, describe or test level.
 */
export function outOfScopeWithoutRep(rep: TestRep): void {
  outOfScope(
    !hasRepCredentials(rep),
    'no-credentials',
    `rep specs need E2E_USERNAME_${rep} / E2E_PASSWORD_${rep}`,
  );
}

/** Annotation type for a test that ran with part of its assertions off. */
export const SCOPE_NOTE_ANNOTATION = 'scope';

/**
 * Same declaration for a test that still runs but with part of its
 * assertions off (e.g. no CSP header on the dev server). Shows up in the
 * run summary; does not skip.
 */
export function noteOutOfScope(reason: ScopeReason, detail: string): void {
  test.info().annotations.push({
    type: SCOPE_NOTE_ANNOTATION,
    description: `${reason}: ${detail}`,
  });
}

/**
 * Whether this tenant shows prices to a signed-out visitor, read from
 * `/api/config`. Asserts the read: without the feature the rule shows prices,
 * so a broken or wrong-shaped read would turn a caller's assertions into a skip.
 */
export async function pricesShownSignedOut(page: Page): Promise<boolean> {
  const response = await apiGet(page.request, '/api/config');
  expect(response.ok(), '/api/config did not answer 200').toBe(true);
  const { features } = await response.json();
  expect(
    features?.priceVisibility,
    '/api/config carries no priceVisibility',
  ).toBeTruthy();
  return signedOutSeesPrices(features);
}

// ---------- Data Discovery ----------

export interface DiscoveredProduct {
  alias: string;
  skuId: number;
  name: string;
  /** Rendered on every product card, so it links a card to this API row. */
  articleNumber: string | null;
}

export interface DiscoveredCategory {
  alias: string;
  name: string;
}

interface RawProduct {
  productId?: number;
  skus?: { skuId: number }[];
  alias?: string;
  name?: string;
  articleNumber?: string | null;
  totalStock?: StockedCandidate['stock'];
}

type ListedProduct = DiscoveredProduct & StockedCandidate;

/**
 * Candidates with a usable alias and SKU. The `sort` makes the twenty rows the
 * same twenty every call: without it, four reads 2.5 seconds apart returned
 * four different sets from a catalogue of 98. Not `LATEST`, which orders on a
 * timestamp the response does not carry. The alias sort only breaks ties.
 */
async function fetchProductCandidates(page: Page): Promise<ListedProduct[]> {
  const response = await apiGet(page.request, '/api/product-lists/products', {
    params: { take: '20', filter: JSON.stringify({ sort: 'ALPHABETICAL' }) },
  });
  expect(response.ok()).toBe(true);

  const data = await response.json();
  const products: RawProduct[] = data.products ?? [];

  return products
    .filter(
      (p): p is RawProduct & { alias: string } => !!(p.skus?.length && p.alias),
    )
    .map((p) => ({
      alias: p.alias,
      skuId: p.skus![0]!.skuId,
      name: p.name ?? p.alias,
      articleNumber: p.articleNumber ?? null,
      productId: p.productId,
      skuCount: p.skus!.length,
      stock: p.totalStock,
    }))
    .sort((a, b) => a.alias.localeCompare(b.alias));
}

/**
 * Whether `/p/<alias>` renders the configurator instead of the ordinary PDP.
 *
 * The list payload carries `configurable` too, but this still asks
 * `/api/products/<alias>` per candidate: that is the route `/p/<alias>` itself
 * reads. The first candidate alphabetically is a configurable product on the
 * team tenant, and the configurator page has no gallery, no product heading
 * and no tabs — so a spec about the ordinary PDP that takes the first row finds
 * none of them.
 *
 * Not cached: the answer depends on the caller's session, since the feature
 * carries an access rule, and a cache would hand the anonymous run what the
 * signed-in one resolved.
 */
export async function isConfigurable(
  page: Page,
  alias: string,
): Promise<boolean> {
  const response = await apiGet(page.request, `/api/products/${alias}`);
  if (!response.ok()) return false;
  return (await response.json())?.configurable === true;
}

/** A product with a valid SKU. Use `discoverPurchasableProduct` to buy. */
export async function discoverProduct(page: Page): Promise<DiscoveredProduct> {
  const candidates = await fetchProductCandidates(page);
  expect(
    candidates.length,
    'no product with a SKU and alias found',
  ).toBeGreaterThan(0);

  for (const candidate of candidates) {
    if (!(await isConfigurable(page, candidate.alias))) return candidate;
  }

  throw new Error(
    `Every candidate is a configurable product (tried: ${candidates
      .map((c) => c.alias)
      .join(', ')}), so no ordinary product page can be reached.`,
  );
}

// ---------- Prices ----------

/** The unit price an API response carries, as numbers rather than copy. */
export interface ApiPrice {
  exVat: number;
  incVat: number;
  vat: number;
}

/**
 * The unit price `/api/products/<alias>` returns, as numbers.
 *
 * Uses the caller's browser context, so the signed-in and the anonymous run
 * each get what that caller is actually served. Every field is asserted to be
 * a finite number before it is returned: a helper that hands back `undefined`
 * turns the assertions built on it into a comparison of two undefineds, which
 * passes.
 */
export async function fetchProductPrice(
  page: Page,
  alias: string,
): Promise<ApiPrice> {
  const response = await apiGet(page.request, `/api/products/${alias}`);
  expect(response.ok(), `/api/products/${alias} did not answer 200`).toBe(true);

  // `/api/products/<alias>` returns the product object itself, not a wrapper.
  const unitPrice = (await response.json())?.unitPrice;

  const price: ApiPrice = {
    exVat: unitPrice?.sellingPriceExVat,
    incVat: unitPrice?.sellingPriceIncVat,
    vat: unitPrice?.vat,
  };

  for (const [field, value] of Object.entries(price)) {
    expect(
      Number.isFinite(value),
      `unitPrice.${field} for "${alias}" is not a number: ${JSON.stringify(value)}`,
    ).toBe(true);
  }

  return price;
}

/**
 * The `market` / `locale` pair a locale-prefixed URL carries, in the shape the
 * product APIs take. `/se/sv/products` → `{ market: 'se', locale: 'sv' }`.
 *
 * Asserts the prefix rather than falling back to sending nothing. On an
 * unprefixed page the grid still sends both — `useLocaleMarket` reads the
 * market from a cookie, the tenant, then a hardcoded `'se'`, and the locale
 * from i18n state, none of it from the route — so a silent `{}` here would
 * read a different catalogue than the page while the completeness assertion
 * passed anyway. `page.goto` follows the server-side redirect to the prefixed
 * path, so this holds today; the assertion is what keeps it holding.
 */
function localeQueryFrom(url: string): Record<string, string> {
  const [market, locale] = new URL(url).pathname.split('/').filter(Boolean);
  const isCode = (v?: string) => !!v && /^[a-z]{2}$/.test(v);
  expect(
    isCode(market) && isCode(locale),
    `expected a locale-prefixed URL like /se/sv/…, got ${url}. Read the ` +
      `catalogue after navigating, or it is read for a different market and ` +
      `locale than the page used.`,
  ).toBe(true);
  return { market: market!, locale: locale! };
}

/** One row of the product-list endpoint, with the fields a price test needs. */
export interface ProductListRow {
  alias: string;
  articleNumber: string;
  exVat: number;
}

/** Rows per request; `ProductListSchema` caps `take` at 100. */
const CATALOGUE_PAGE = 100;

/**
 * Every priced catalogue row from `/api/product-lists/products`, for a caller
 * that picks products by a property and then addresses them by alias.
 *
 * Paged, so sorted: unsorted, the endpoint orders differently on every call,
 * and three paged reads of a 149-product catalogue saw 109, 111 and 146
 * distinct products. The read asserts it saw `count` distinct products, so a
 * page that shifts under it fails here instead of quietly dropping products.
 *
 * Requires a locale-prefixed URL and sends its market and locale along, as the
 * grid does, so the rows come from the same catalogue the page shows.
 */
export async function fetchProductCatalogue(
  page: Page,
): Promise<ProductListRow[]> {
  const seen = new Map<number, ProductListRow | null>();
  let count: number;
  let skip = 0;
  do {
    const response = await apiGet(page.request, '/api/product-lists/products', {
      params: {
        take: String(CATALOGUE_PAGE),
        skip: String(skip),
        filter: JSON.stringify({ sort: 'ALPHABETICAL' }),
        ...localeQueryFrom(page.url()),
      },
    });
    expect(
      response.ok(),
      '/api/product-lists/products did not answer 200',
    ).toBe(true);

    const body = await response.json();
    count = body?.count ?? 0;
    const products: {
      productId: number;
      alias?: string;
      articleNumber?: string;
      unitPrice?: { sellingPriceExVat?: number };
    }[] = body?.products ?? [];
    if (products.length === 0) break;

    for (const p of products) {
      const exVat = p.unitPrice?.sellingPriceExVat;
      seen.set(
        p.productId,
        p.alias && p.articleNumber && Number.isFinite(exVat)
          ? { alias: p.alias, articleNumber: p.articleNumber, exVat: exVat! }
          : null,
      );
    }
    skip += CATALOGUE_PAGE;
  } while (skip < count);

  expect(
    seen.size,
    `read ${seen.size} distinct products of a catalogue of ${count}`,
  ).toBe(count);
  return [...seen.values()].filter((row) => row !== null);
}

/**
 * The number inside a rendered price, ignoring currency and separators.
 *
 * Never compare formatted price strings. The same amount reaches the DOM as
 * two different strings depending on which path ran: `PriceDisplay` prefers
 * the API's pre-formatted value ("600 kr") and falls back to `formatPrice`,
 * an `Intl.NumberFormat` currency format ("600,00 kr" with a non-breaking
 * space). Asserting the string asserts which path ran, not what the price is.
 *
 * Throws on text with no digits rather than returning `NaN`, which compares
 * false against everything and would read as a wrong price instead of a
 * missing element.
 *
 * Assumes the sv-SE convention the app formats in: comma decimal mark, space
 * thousands separator. A locale that groups with periods would need this to
 * know which separator it is looking at.
 */
export function parsePrice(text: string): number {
  const digits = text.replace(/[^\d,.]/g, '');
  if (!/\d/.test(digits)) {
    throw new Error(`no number in rendered price: ${JSON.stringify(text)}`);
  }
  // Comma is the decimal mark in sv-SE; the thousands separator is a space,
  // already dropped above.
  return Number.parseFloat(digits.replace(',', '.'));
}

/** Reads a rendered price off the page and returns it as a number. */
export async function readPrice(locator: Locator): Promise<number> {
  await expect(locator).toBeVisible({ timeout: 15000 });
  return parsePrice((await locator.innerText()).trim());
}

/**
 * Memoised per worker and quantity — probing costs a page load + hydration
 * wait each, and a product found for one unit may not have three.
 */
const purchasableProductCache = new Map<number, DiscoveredProduct>();

/** PDPs probed before giving up. */
const PURCHASE_PROBES = 3;

/**
 * A product the caller can buy `quantity` of. The list carries stock, so
 * candidates without enough are dropped before any PDP is opened (see
 * `purchaseCandidates`); the PDP is still probed because a session without
 * order access gets no add-to-cart button whatever the stock.
 */
export async function discoverPurchasableProduct(
  page: Page,
  quantity = 1,
): Promise<DiscoveredProduct> {
  const cached = purchasableProductCache.get(quantity);
  if (cached) return cached;

  const listed = await fetchProductCandidates(page);
  expect(
    listed.length,
    'no product with a SKU and alias found',
  ).toBeGreaterThan(0);
  const candidates = purchaseCandidates(listed, quantity);

  const tried: string[] = [];
  const configurable: string[] = [];

  for (const candidate of candidates) {
    if (tried.length >= PURCHASE_PROBES) break;
    // A configurable product has no add-to-cart button, so trying one spends
    // an attempt to learn what one request already answers.
    if (await isConfigurable(page, candidate.alias)) {
      configurable.push(candidate.alias);
      continue;
    }
    tried.push(candidate.alias);

    await page.goto(`/p/${candidate.alias}`);
    await page.waitForLoadState('load');
    await waitForHydration(page);

    const visible = await page
      .locator('[data-testid="add-to-cart-button"]')
      .first()
      .isVisible()
      .catch(() => false);

    if (visible) {
      purchasableProductCache.set(quantity, candidate);
      return candidate;
    }
  }

  // Every probed PDP hydrated: `waitForHydration` throws otherwise.
  const seen =
    `${candidates.length} listed with stock for ${quantity}; ` +
    `configurable, so not opened: ${configurable.join(', ') || 'none'}; ` +
    `opened, hydrated, no add-to-cart button: ${tried.join(', ') || 'none'}.`;
  throw new Error(
    tried.length === 0
      ? `No purchasable product: every candidate with stock is configurable. ${seen}`
      : `No purchasable product: no opened PDP rendered add-to-cart. ${seen} ` +
          `A session without order access gets no button whatever the stock, so ` +
          `check that it is signed in where orderPlacement needs it.`,
  );
}

/**
 * Strip the Geins market/locale prefix from a canonical URL.
 * Menu API returns URLs like `/se/sv/material` — we strip `/se/sv/` to get `/material`.
 * This is a simplified version of shared/utils/menu.ts `stripGeinsPrefix` for E2E use
 * (Playwright tests can't import Nuxt aliases).
 */
function stripMarketLocalePrefix(path: string): string {
  return path.replace(/^\/[a-z]{2}\/[a-z]{2}(?:-[a-z]{2})?\//i, '/');
}

interface MenuEntry {
  type?: string;
  canonicalUrl?: string | null;
  title?: string | null;
  label?: string | null;
  children?: MenuEntry[] | null;
}

/**
 * Every category in the tenant's main menu, the top level first, then each
 * level below it. The menu is edited freely, so a test that needs something
 * of its category (add-to-cart cards, enough products) tries these in turn
 * rather than counting on the first one.
 *
 * Aliases carry the `/c/` type prefix (e.g. `c/material`) so tests can
 * navigate with `page.goto(`/${category.alias}`)`.
 */
export async function menuCategories(
  page: Page,
): Promise<DiscoveredCategory[]> {
  const menuResponse = await apiGet(page.request, '/api/cms/menu', {
    params: { menuLocationId: 'main' },
  });
  if (!menuResponse.ok()) return [];

  const categories: DiscoveredCategory[] = [];
  let level: MenuEntry[] = (await menuResponse.json())?.menuItems ?? [];
  while (level.length) {
    for (const item of level) {
      if (item.type !== 'category' || !item.canonicalUrl) continue;
      // Strip market/locale prefix (e.g. /se/sv/material → /material)
      // then add /c/ type prefix for category routing (ADR-015), unless the
      // menu already gives it (/se/sv/c/material).
      const stripped = stripMarketLocalePrefix(item.canonicalUrl);
      categories.push({
        alias: stripped.startsWith('/c/') ? stripped.slice(1) : `c${stripped}`,
        name: item.title || item.label || 'Category',
      });
    }
    level = level.flatMap((item) => item.children ?? []);
  }
  return categories;
}

/**
 * The first category in the tenant's main menu, measured stable over four
 * reads — unlike the product endpoint, this one needs no sort.
 */
export async function discoverCategory(
  page: Page,
): Promise<DiscoveredCategory> {
  const [first] = await menuCategories(page);
  if (!first) throw new Error('Could not discover any category from menu');
  return first;
}

// ---------- Authentication ----------

/** Session persisted by the preflight session layer. Specs read it through `signedInState`. */
export const STORAGE_STATE = 'playwright/.auth/user.json';

type StoredState = Exclude<
  BrowserContextOptions['storageState'],
  string | undefined
>;

/**
 * Renew the stored pair when its auth token has less than this left. Auth
 * tokens live 15 minutes and refresh tokens are single use: a context that
 * loads a page in the token's last 90 s rotates the pair for itself only, and
 * every context after it carries a consumed refresh token and renders as a
 * guest. The margin keeps a context's token outside those 90 s for
 * the longest test that reads the state (the orders project, 300 s).
 */
const RENEW_MARGIN_SECONDS = 7 * 60;

/** A lock older than this was left by a worker that died mid-renewal. */
const LOCK_STALE_MS = 30_000;
/** Longer than LOCK_STALE_MS, so a waiter outlives an abandoned lock. */
const LOCK_WAIT_MS = 45_000;
const LOCK_DIR = `${STORAGE_STATE}.lock`;

function secondsLeft(state: StoredState): number {
  const token = state.cookies.find((c) => c.name === 'auth_token')?.value;
  const payload = token?.split('.')[1];
  if (!payload) return Number.NEGATIVE_INFINITY;
  const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return Number(exp) - Math.floor(Date.now() / 1000);
}

async function readStoredState(): Promise<StoredState> {
  try {
    return JSON.parse(await readFile(STORAGE_STATE, 'utf8'));
  } catch (error) {
    throw new Error(
      `no stored session at ${STORAGE_STATE}; preflight L4 writes it`,
      { cause: error },
    );
  }
}

/**
 * Takes the renewal lock: an mkdir, so one worker process holds it. An
 * abandoned lock is renamed aside before it is removed, so two waiters cannot
 * both remove it. If two holders still overlap, the server answers the same
 * refresh token with the same pair for 10 s (`ROTATION_GRACE_MS`).
 */
async function acquireRenewalLock(): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const held = await stat(LOCK_DIR).catch(() => null);
    if (held && Date.now() - held.mtimeMs > LOCK_STALE_MS) {
      const aside = `${LOCK_DIR}.stale-${process.pid}-${Date.now()}`;
      if (
        await rename(LOCK_DIR, aside).then(
          () => true,
          () => false,
        )
      ) {
        await rm(aside, { recursive: true, force: true });
      }
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `stored session: waited ${LOCK_WAIT_MS / 1000} s for ${LOCK_DIR}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function renewStoredState(
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string | undefined,
  stored: StoredState,
): Promise<StoredState> {
  const request = await playwright.request.newContext({
    baseURL,
    storageState: stored,
    ignoreHTTPSErrors: PRODUCTION_BUILD,
  });
  try {
    const response = await request.post('/api/auth/refresh');
    if (!response.ok()) {
      throw new Error(
        `stored session could not be renewed: HTTP ${response.status()} ` +
          `from /api/auth/refresh (${secondsLeft(stored)} s left on its token)`,
      );
    }
    // A request context keeps no localStorage: the consent entry stays.
    const renewed = {
      ...stored,
      cookies: (await request.storageState()).cookies,
    };
    const partial = `${STORAGE_STATE}.${process.pid}.tmp`;
    await writeFile(partial, JSON.stringify(renewed, null, 2));
    await rename(partial, STORAGE_STATE);
    // Written first: the old refresh token is spent either way. A pair that
    // starts inside the margin would make every test renew, and the run would
    // end on the refresh rate limit instead of this cause.
    if (secondsLeft(renewed) < RENEW_MARGIN_SECONDS) {
      throw new Error(
        `stored session: a renewed token has ${secondsLeft(renewed)} s left, ` +
          `less than the ${RENEW_MARGIN_SECONDS} s renewal margin`,
      );
    }
    return renewed;
  } finally {
    await request.dispose();
  }
}

/**
 * The stored session, renewed first when it is close to expiry. Use it in
 * place of the file path:
 * ```ts
 * test.use({ storageState: signedInState });
 * ```
 * A function given to `test.use` is a fixture, so this runs before every
 * test's context is created. Playwright reads the fixtures it needs from the
 * destructured first parameter, which therefore has to stay destructured.
 * Contexts that already hold the previous pair keep working: an auth token
 * stays valid after its refresh token was rotated.
 */
export async function signedInState(
  {
    playwright,
    baseURL,
  }: {
    playwright: PlaywrightWorkerArgs['playwright'];
    baseURL: string | undefined;
  },
  use: (state: StoredState) => Promise<void>,
): Promise<void> {
  let state = await readStoredState();
  if (secondsLeft(state) < RENEW_MARGIN_SECONDS) {
    await acquireRenewalLock();
    try {
      // Another worker may have renewed while this one waited.
      state = await readStoredState();
      if (secondsLeft(state) < RENEW_MARGIN_SECONDS) {
        state = await renewStoredState(playwright, baseURL, state);
      }
    } finally {
      await rm(LOCK_DIR, { recursive: true, force: true });
    }
  }
  await use(state);
}

/** Sign in. Asserts the response so a bad credential fails here, not later. */
export async function login(
  page: Page,
  credentials = e2eCredentials,
): Promise<void> {
  await page.goto('/se/sv/login');
  await page.waitForLoadState('load');
  await waitForHydration(page);

  const emailInput = page.locator('[data-testid="login-email"]');
  await expect(emailInput).toBeVisible({ timeout: 20000 });

  await emailInput.fill(credentials.username);
  await page
    .locator('[data-testid="login-password"]')
    .fill(credentials.password);

  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/auth/login') && r.request().method() === 'POST',
      { timeout: 20000 },
    ),
    page.locator('[data-testid="login-submit"]').click(),
  ]);

  expect(
    response.ok(),
    `login failed for the configured E2E account (HTTP ${response.status()}) — ` +
      `check E2E_USERNAME / E2E_PASSWORD in .env`,
  ).toBe(true);

  // The login page redirects once the session cookie is set.
  await page.waitForURL((url) => !url.pathname.includes('/login'), {
    timeout: 20000,
  });
}

// ---------- Actions ----------

/**
 * Navigate to a product's PDP and add it to cart by clicking the add-to-cart button.
 *
 * `quantity` steps the PDP's quantity control before the click, so the cart
 * holds a known number rather than one of everything — the only way a line
 * sum (quantity x unit price) is a real multiplication.
 *
 * Because hydration mismatch patching can leave event handlers temporarily
 * unattached, we retry the click up to 3 times if the cart drawer doesn't open.
 */
export async function addToCart(
  page: Page,
  productAlias: string,
  quantity = 1,
) {
  await page.goto(`/p/${productAlias}`);
  await page.waitForLoadState('load');
  await waitForHydration(page);

  const addButton = page.locator('[data-testid="add-to-cart-button"]').first();
  await expect(addButton).toBeVisible({ timeout: 20000 });
  await expect(addButton).toBeEnabled({ timeout: 10000 });
  await addButton.scrollIntoViewIfNeeded();

  if (quantity > 1) {
    const field = page.locator('[data-testid="quantity-input"]').first();
    const amount = field.locator('input');
    const increment = field.locator('button:last-of-type');
    for (let step = 1; step < quantity; step++) {
      // A click on the disabled button waits for the test timeout; stop and
      // let the assertion below name the shortfall instead.
      if (await increment.isDisabled()) break;
      await increment.click();
    }
    // The control is capped at the SKU's stock, so a silent stop short of the
    // asked-for number would send a different quantity than the test asserts.
    await expect(
      amount,
      `the PDP quantity control did not reach ${quantity} for "${productAlias}" ` +
        `— stock caps it at its max`,
    ).toHaveValue(String(quantity));
  }

  const drawer = page.locator('[data-testid="cart-drawer"]');

  // `tap()` throws unless the context has `hasTouch`, hence the probe.
  const hasTouch = await page
    .evaluate(() => 'ontouchstart' in window || navigator.maxTouchPoints > 0)
    .catch(() => false);

  // Retry — hydration patching can leave the first interaction unhandled.
  // Record why each failed; swallowing them yields an opaque 60s timeout.
  const failures: string[] = [];

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Assert the response, not just the drawer — a server error otherwise
      // looks identical to a tap that never registered.
      const [response] = await Promise.all([
        page
          .waitForResponse(
            (r) =>
              r.url().includes('/api/cart/items') &&
              r.request().method() === 'POST',
            { timeout: 10000 },
          )
          .catch(() => null),
        // Capped so one hung action can't starve the retries.
        hasTouch
          ? addButton.tap({ timeout: 12000 })
          : addButton.click({ timeout: 12000 }),
      ]);

      if (response && !response.ok()) {
        failures.push(
          `attempt ${attempt + 1}: POST /api/cart/items returned HTTP ${response.status()}`,
        );
        continue;
      }
      if (!response) {
        failures.push(
          `attempt ${attempt + 1}: no POST to /api/cart/items within 10s ` +
            `(${hasTouch ? 'tap' : 'click'} did not reach the handler)`,
        );
        continue;
      }

      await drawer.waitFor({ state: 'visible', timeout: 5000 });
      return;
    } catch (error) {
      // Keep the actionability log — it names what blocked the action.
      failures.push(
        `attempt ${attempt + 1}: ` +
          (error as Error).message
            .split('\n')
            .filter((l) => l.trim())
            .slice(0, 24)
            .join('\n      '),
      );
    }
  }

  throw new Error(
    `addToCart failed for "${productAlias}" after 3 attempts ` +
      `(touch=${hasTouch}):\n  ${failures.join('\n  ')}`,
  );
}

/** The buyer's VAT choice, as the `vat_display` cookie carries it. */
export type VatSide = 'inc' | 'ex';

/**
 * Sets the buyer's VAT choice for the pages this test opens next.
 *
 * The choice is a cookie read during render, so it is set before navigating
 * rather than clicked. Explicit even where it repeats the stored session's
 * `ex`: an assertion on one side must not rest on what the session happens to
 * carry.
 */
export async function setVatDisplay(page: Page, side: VatSide) {
  await page
    .context()
    .addCookies([{ name: 'vat_display', value: side, url: BASE_URL }]);
}

/**
 * One cart line, in the numbers the cart APIs computed for it. Both VAT sides:
 * every surface follows the buyer's `vat_display` preference, so a rendered
 * amount is compared against the side the test chose.
 */
export interface ApiCartLine {
  /** Identifies the line against an order's, which is where the two are paired. */
  skuId: number;
  /** Rendered on the order detail page, so it pairs a screen row with an API row. */
  articleNumber: string;
  quantity: number;
  unitPriceExVat: number;
  unitPriceIncVat: number;
  totalPriceExVat: number;
  totalPriceIncVat: number;
}

/** The cart `/api/cart` reports, as numbers. */
export interface ApiCart {
  subTotalExVat: number;
  subTotalIncVat: number;
  totalExVat: number;
  totalIncVat: number;
  vat: number;
  /**
   * The shipping fee as the API formats it, `''` until a shipping option is
   * selected. A string rather than a number: before checkout there is no fee
   * to compare against, and the surfaces render a fallback instead.
   */
  shippingFeeFormatted: string;
  /** The same fee ex VAT, `''` in the same case. */
  shippingFeeExVatFormatted: string;
  discountIncVat: number;
  discountExVat: number;
  items: ApiCartLine[];
}

/**
 * The cart the server computed, read through the same endpoint the page uses.
 *
 * The cart is identified by the `cart_id` cookie (`shared/constants/storage.ts`),
 * not by the signed-in account, so this reads the caller's own cart and two
 * tests never see each other's. Every number is asserted finite before it is
 * returned: a helper that hands back `undefined` turns the assertions built on
 * it into a comparison of two undefineds, which passes.
 */
export async function fetchCart(page: Page): Promise<ApiCart> {
  const cartId = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'cart_id',
  )?.value;
  expect(
    cartId,
    'no cart_id cookie — nothing reached the cart, so there is no cart to read',
  ).toBeTruthy();

  const response = await apiGet(page.request, '/api/cart', {
    params: { cartId: cartId! },
  });
  expect(response.ok(), '/api/cart did not answer 200').toBe(true);

  const body = await response.json();
  const summary = body?.summary;

  const cart: ApiCart = {
    subTotalExVat: summary?.subTotal?.sellingPriceExVat,
    subTotalIncVat: summary?.subTotal?.sellingPriceIncVat,
    totalExVat: summary?.total?.sellingPriceExVat,
    totalIncVat: summary?.total?.sellingPriceIncVat,
    vat: summary?.total?.vat,
    shippingFeeFormatted: summary?.shipping?.feeIncVatFormatted ?? '',
    shippingFeeExVatFormatted: summary?.shipping?.feeExVatFormatted ?? '',
    discountIncVat: summary?.fixedAmountDiscountIncVat,
    discountExVat: summary?.fixedAmountDiscountExVat,
    items: (body?.items ?? []).map(
      (item: {
        skuId?: number;
        product?: { articleNumber?: string };
        quantity?: number;
        unitPrice?: { sellingPriceExVat?: number; sellingPriceIncVat?: number };
        totalPrice?: {
          sellingPriceExVat?: number;
          sellingPriceIncVat?: number;
        };
      }) => ({
        skuId: item.skuId,
        articleNumber: item.product?.articleNumber,
        quantity: item.quantity,
        unitPriceExVat: item.unitPrice?.sellingPriceExVat,
        unitPriceIncVat: item.unitPrice?.sellingPriceIncVat,
        totalPriceExVat: item.totalPrice?.sellingPriceExVat,
        totalPriceIncVat: item.totalPrice?.sellingPriceIncVat,
      }),
    ),
  };

  for (const [field, value] of Object.entries(cart)) {
    if (
      field === 'shippingFeeFormatted' ||
      field === 'shippingFeeExVatFormatted' ||
      field === 'items'
    )
      continue;
    expect(
      Number.isFinite(value),
      `cart summary ${field} is not a number: ${JSON.stringify(value)}`,
    ).toBe(true);
  }
  for (const fee of [
    cart.shippingFeeFormatted,
    cart.shippingFeeExVatFormatted,
  ]) {
    expect(
      typeof fee,
      'the shipping fee arrived as something other than a string',
    ).toBe('string');
  }
  expect(cart.items.length, '/api/cart reports no lines').toBeGreaterThan(0);
  for (const [index, line] of cart.items.entries()) {
    for (const [field, value] of Object.entries(line)) {
      if (field === 'articleNumber') {
        expect(
          value,
          `cart line ${index} carries no article number, so it cannot be paired with an order line`,
        ).toBeTruthy();
        continue;
      }
      expect(
        Number.isFinite(value),
        `cart line ${index} ${field} is not a number: ${JSON.stringify(value)}`,
      ).toBe(true);
    }
  }

  return cart;
}

/** One order line, in the numbers the orders API computed for it. */
export interface ApiOrderLine {
  /** Identifies the line against a cart's, which is where the two are paired. */
  skuId: number;
  /** Rendered in the article-number cell, so it pairs a screen row with this one. */
  articleNumber: string;
  quantity: number;
  unitPriceIncVat: number;
  totalPriceIncVat: number;
  unitPriceExVat: number;
  totalPriceExVat: number;
}

/**
 * One order as the orders API reports it, both VAT sides.
 *
 * The portal's order surfaces follow the buyer's VAT choice, so a rendered
 * amount is compared against the side the test chose. VAT itself is one
 * number in both modes.
 */
export interface ApiOrder {
  publicId: string;
  subTotalIncVat: number;
  subTotalExVat: number;
  totalIncVat: number;
  totalExVat: number;
  vat: number;
  /**
   * The shipping fee as the API formats it, `''` when no option was priced —
   * which is every order on the account today. A string rather than a number
   * for the same reason as the cart's: there is no fee to compare against and
   * the surface renders the empty string.
   */
  shippingFeeFormatted: string;
  /** The same fee ex VAT, `''` in the same case. */
  shippingFeeExVatFormatted: string;
  /** The order-level total, alongside the cart summary's. Both are sent today. */
  orderTotalIncVat: number | undefined;
  orderTotalExVat: number | undefined;
  items: ApiOrderLine[];
}

/** One order, read through the endpoint the detail page fetches. */
export async function fetchOrder(
  page: Page,
  publicId: string,
): Promise<ApiOrder> {
  const response = await apiGet(page.request, `/api/orders/${publicId}`);
  expect(response.ok(), `/api/orders/${publicId} did not answer 200`).toBe(
    true,
  );

  const order = (await response.json())?.order;
  const summary = order?.cart?.summary;

  const result: ApiOrder = {
    publicId,
    subTotalIncVat: summary?.subTotal?.sellingPriceIncVat,
    subTotalExVat: summary?.subTotal?.sellingPriceExVat,
    totalIncVat: summary?.total?.sellingPriceIncVat,
    totalExVat: summary?.total?.sellingPriceExVat,
    vat: summary?.total?.vat,
    shippingFeeFormatted: summary?.shipping?.feeIncVatFormatted ?? '',
    shippingFeeExVatFormatted: summary?.shipping?.feeExVatFormatted ?? '',
    orderTotalIncVat: order?.orderTotal?.sellingPriceIncVat,
    orderTotalExVat: order?.orderTotal?.sellingPriceExVat,
    items: (order?.cart?.items ?? []).map(
      (item: {
        skuId?: number;
        product?: { articleNumber?: string };
        quantity?: number;
        unitPrice?: { sellingPriceIncVat?: number; sellingPriceExVat?: number };
        totalPrice?: {
          sellingPriceIncVat?: number;
          sellingPriceExVat?: number;
        };
      }) => ({
        skuId: item.skuId,
        articleNumber: item.product?.articleNumber,
        quantity: item.quantity,
        unitPriceIncVat: item.unitPrice?.sellingPriceIncVat,
        totalPriceIncVat: item.totalPrice?.sellingPriceIncVat,
        unitPriceExVat: item.unitPrice?.sellingPriceExVat,
        totalPriceExVat: item.totalPrice?.sellingPriceExVat,
      }),
    ),
  };

  for (const field of [
    'subTotalIncVat',
    'subTotalExVat',
    'totalIncVat',
    'totalExVat',
    'vat',
  ] as const) {
    expect(
      Number.isFinite(result[field]),
      `order ${publicId} summary ${field} is not a number: ${JSON.stringify(result[field])}`,
    ).toBe(true);
  }
  for (const fee of [
    result.shippingFeeFormatted,
    result.shippingFeeExVatFormatted,
  ]) {
    expect(
      typeof fee,
      `order ${publicId} shipping fee arrived as something other than a string`,
    ).toBe('string');
  }
  expect(
    result.items.length,
    `order ${publicId} reports no lines`,
  ).toBeGreaterThan(0);
  for (const [index, line] of result.items.entries()) {
    for (const [field, value] of Object.entries(line)) {
      if (field === 'articleNumber') {
        expect(
          value,
          `order ${publicId} line ${index} carries no article number, so it cannot be paired with a cart line`,
        ).toBeTruthy();
        continue;
      }
      expect(
        Number.isFinite(value),
        `order ${publicId} line ${index} ${field} is not a number: ${JSON.stringify(value)}`,
      ).toBe(true);
    }
  }

  return result;
}

/**
 * Twelve, from the oldest end: of the 26 orders on the account the first with
 * several lines is 16th from the newest end and the first unrounded 18th, but
 * 2nd and 4th from the oldest. New orders arrive at the new end.
 */
const ORDERS_READ_IN_FULL = 12;

/**
 * Detail reads in flight at once. Upstream answers a detail read in 0.3–1.8 s
 * but now and then in 20–25 s; read one after another, every slow answer adds
 * to the test. Four lets one slow answer overlap the other reads instead of
 * adding to them, without putting a burst on upstream while the other workers
 * read too.
 */
const ORDER_READS_IN_FLIGHT = 4;

/**
 * `fn` over `items` with at most `limit` calls in flight. The results keep the
 * order of `items`, not the order the calls finish in.
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

/**
 * The oldest {@link ORDERS_READ_IN_FULL} orders the account owns, each read in
 * full, oldest first, {@link ORDER_READS_IN_FLIGHT} reads at a time.
 *
 * The list endpoint carries only the totals and no lines, so choosing
 * an order by what it contains means reading each one. It is deliberately not
 * memoised: an order placed during the run would make a cached list describe
 * a different account than the one on screen.
 *
 * The list is paged, newest first, so the oldest sit on its last page: a
 * first read gives the count, a second reads the oldest by `skip`. Sorted on
 * `createdAt` rather than the order the endpoint returns, which nothing
 * asserts.
 *
 * Pick from the result by property — most lines, a total that does not
 * terminate in two decimals — never by a fixed id. The account is reseeded
 * from time to time and a hardcoded order is a test that rots silently.
 */
export async function fetchOrders(
  page: Page,
  limit = ORDERS_READ_IN_FULL,
): Promise<ApiOrder[]> {
  const counted = await apiGet(page.request, '/api/orders', {
    params: { take: 1 },
  });
  expect(counted.ok(), '/api/orders did not answer 200').toBe(true);
  const { total } = (await counted.json()) as { total: number };
  expect(
    total,
    'the test account owns no orders, so there is nothing to compare against',
  ).toBeGreaterThan(0);

  const response = await apiGet(page.request, '/api/orders', {
    params: { skip: Math.max(0, total - limit), take: limit },
  });
  expect(response.ok(), '/api/orders did not answer 200').toBe(true);

  const orders: { publicId?: string; createdAt?: string }[] =
    (await response.json())?.orders ?? [];
  for (const order of orders) {
    expect(
      order.publicId,
      'an order arrived without a publicId, which is the key the detail endpoint takes',
    ).toBeTruthy();
    expect(
      order.createdAt,
      'an order arrived without a createdAt, so the oldest ones cannot be told apart',
    ).toBeTruthy();
  }

  const oldestFirst = [...orders].sort((a, b) =>
    (a.createdAt ?? '').localeCompare(b.createdAt ?? ''),
  );

  return mapWithConcurrency(oldestFirst, ORDER_READS_IN_FLIGHT, (order) =>
    fetchOrder(page, order.publicId!),
  );
}

/**
 * Fill the login form fields without submitting.
 */
export async function fillLoginForm(
  page: Page,
  email: string,
  password: string,
) {
  const emailInput = page.locator('[data-testid="login-email"]');
  const passwordInput = page.locator('[data-testid="login-password"]');

  await emailInput.fill(email);
  await passwordInput.fill(password);
}

/**
 * Fill the register form fields without submitting.
 */
export async function fillRegisterForm(
  page: Page,
  fields: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    company?: string;
    phone?: string;
  },
) {
  await page
    .locator('[data-testid="register-firstName"]')
    .fill(fields.firstName);
  await page.locator('[data-testid="register-lastName"]').fill(fields.lastName);
  await page.locator('[data-testid="register-email"]').fill(fields.email);
  await page.locator('[data-testid="register-password"]').fill(fields.password);
  if (fields.company) {
    await page.locator('[data-testid="register-company"]').fill(fields.company);
  }
  if (fields.phone) {
    await page.locator('[data-testid="register-phone"]').fill(fields.phone);
  }
}

// ---------- Assertions ----------

/**
 * Assert a data-testid element is visible on the page.
 */
export async function expectTestId(page: Page, testId: string) {
  await expect(page.locator(`[data-testid="${testId}"]`)).toBeVisible();
}

/**
 * Measured the only console output on the home page in dev (Chromium rejects
 * the COOP header over http) and none at all against the production build. The
 * entries dropped from this list — `favicon`, `404`, `Failed to load resource`,
 * `Content Security Policy` — caught nothing in either mode and all four name
 * real defects.
 */
const EXPECTED_CONSOLE_NOISE = ['Cross-Origin-Opener-Policy'];

/**
 * Assert an action produces no console errors, through hydration: `goto`
 * resolves at `domcontentloaded`, before the application runs. `pageerror` too,
 * which is how WebKit reports an uncaught exception.
 */
export async function expectNoConsoleErrors(
  page: Page,
  action: () => Promise<void>,
) {
  const errors: string[] = [];

  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  };
  const onPageError = (error: Error) => {
    errors.push(error.message);
  };

  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  try {
    await action();
    await waitForHydration(page);
  } finally {
    page.removeListener('console', onConsole);
    page.removeListener('pageerror', onPageError);
  }

  const critical = errors.filter(
    (e) => !EXPECTED_CONSOLE_NOISE.some((noise) => e.includes(noise)),
  );

  expect(
    critical,
    `console errors during the action:\n${critical.join('\n')}`,
  ).toHaveLength(0);
}

// ---------- Hydration ----------

/**
 * Wait for Nuxt/Vue to hydrate: mounted, then finished patching.
 *
 * The timeout belongs in the third argument — `waitForFunction(fn, arg,
 * options)`. Passed second it set no limit at all: `actionTimeout` is 0.
 */
export async function waitForHydration(page: Page, timeout = 15000) {
  await page.waitForFunction(
    () => {
      const nuxtRoot = document.getElementById('__nuxt');
      if (
        !nuxtRoot ||
        !(nuxtRoot as unknown as Record<string, unknown>).__vue_app__
      ) {
        return false;
      }
      const nuxtApp = (
        window as unknown as {
          useNuxtApp?: () => { isHydrating?: boolean } | undefined;
        }
      ).useNuxtApp?.();
      return nuxtApp?.isHydrating === false;
    },
    undefined,
    { timeout },
  );
}

/**
 * Goes to a page with the app's own router, so the page's reads run in the
 * browser, where `page.route` answers them; a `goto` reads them on the server.
 */
export async function routerPush(page: Page, to: string): Promise<void> {
  await page.evaluate((path) => {
    const app = (
      document.querySelector('#__nuxt') as unknown as {
        __vue_app__: {
          config: {
            globalProperties: { $router: { push: (to: string) => unknown } };
          };
        };
      }
    ).__vue_app__;
    return app.config.globalProperties.$router.push(path);
  }, to);
}

/** Loads `start`, then goes on to `to` in the app, as `routerPush` does. */
export async function openInApp(
  page: Page,
  start: string,
  to: string,
): Promise<void> {
  await page.goto(start);
  await page.waitForLoadState('load');
  await waitForHydration(page);
  await routerPush(page, to);
}

// ---------- Viewport ----------

export async function setMobileViewport(page: Page) {
  await page.setViewportSize({ width: 375, height: 667 });
}

export async function setDesktopViewport(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
}

// ---------- Quotes ----------

/** One quotation line, in the numbers the quotes API computed for it. */
export interface ApiQuoteLine {
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

/**
 * One quotation as `/api/quotes/<id>` reports it, on one VAT side.
 *
 * Every amount is the side asked for except `tax`, which is one number in both
 * modes. `tax` is the subtotal's VAT rather than a component of the total, so
 * subtotal + tax + shipping is not the total and must never be asserted as one.
 */
export interface ApiQuote {
  id: string;
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
  items: ApiQuoteLine[];
}

/** One quotation as the list endpoint reports it, alongside its rendered row. */
export interface ApiQuoteListItem {
  id: string;
  status: string;
  total: number;
}

/**
 * Starts the name of Geins data an e2e test creates, so a test that picks its
 * data from the shared account can skip what another spec is making or
 * deleting at the same moment.
 */
export const E2E_DATA_PREFIX = 'e2e-';

/** Whether a name marks data an e2e test created. */
export function isE2EData(name: string | null | undefined): boolean {
  return name?.startsWith(E2E_DATA_PREFIX) ?? false;
}

/**
 * The statuses of a quotation the seller has priced and sent. Drafts and
 * requests are the buyer's, and other specs create and delete them on the
 * same account while a run reads it.
 */
export const SENT_QUOTE_STATUSES = [
  'pending',
  'accepted',
  'confirmed',
  'finalized',
  'rejected',
  'canceled',
  'expired',
];

/** One quotation, read through the endpoint the detail page fetches. */
export async function fetchQuote(
  page: Page,
  id: string,
  side: VatSide,
): Promise<ApiQuote> {
  const response = await apiGet(page.request, `/api/quotes/${id}`);
  expect(response.ok(), `/api/quotes/${id} did not answer 200`).toBe(true);

  const quote = (await response.json())?.quote;
  const inc = side === 'inc';
  const result: ApiQuote = {
    id,
    subtotal: inc ? quote?.subtotal : quote?.subtotalExVat,
    tax: quote?.tax,
    shipping: inc ? quote?.shipping : quote?.shippingExVat,
    total: inc ? quote?.total : quote?.totalExVat,
    items: (quote?.lineItems ?? []).map(
      (item: {
        quantity?: number;
        unitPrice?: number;
        totalPrice?: number;
        unitPriceExVat?: number;
        totalPriceExVat?: number;
      }) => ({
        quantity: item.quantity,
        unitPrice: inc ? item.unitPrice : item.unitPriceExVat,
        totalPrice: inc ? item.totalPrice : item.totalPriceExVat,
      }),
    ),
  };

  for (const field of ['subtotal', 'tax', 'shipping', 'total'] as const) {
    expect(
      Number.isFinite(result[field]),
      `quotation ${id} ${field} is not a number: ${JSON.stringify(result[field])}`,
    ).toBe(true);
  }
  expect(
    result.items.length,
    `quotation ${id} reports no lines`,
  ).toBeGreaterThan(0);
  for (const [index, line] of result.items.entries()) {
    for (const [field, value] of Object.entries(line)) {
      expect(
        Number.isFinite(value),
        `quotation ${id} line ${index} ${field} is not a number: ${JSON.stringify(value)}`,
      ).toBe(true);
    }
  }

  return result;
}

type QuoteListScope = { tab?: QuoteListFilter };

/** One full page of `/api/quotes` from `skip`, or null when it was not read. */
async function quoteListPage<T>(
  page: Page,
  { tab }: QuoteListScope,
  skip: number,
): Promise<{ quotes: T[]; more: boolean } | null> {
  const response = await apiGet(page.request, '/api/quotes', {
    params: { ...(tab && { tab }), skip, take: QUOTE_LIST_MAX_TAKE },
  });
  if (!response.ok()) return null;
  const { quotes = [], total = 0 } = (await response.json()) as {
    quotes?: T[];
    total?: number;
  };
  return { quotes, more: quotes.length > 0 && skip + quotes.length < total };
}

/**
 * The quotations `/api/quotes` lists for the signed-in account, newest first,
 * a full page at a time: a quotation past the first page is still reached, and
 * a caller that stops early reads no further pages.
 */
export async function* listedQuotes<T extends { id: string }>(
  page: Page,
  scope: QuoteListScope = {},
): AsyncGenerator<T> {
  for (let skip = 0; ; skip += QUOTE_LIST_MAX_TAKE) {
    const read = await quoteListPage<T>(page, scope, skip);
    expect(read, '/api/quotes did not answer 200').not.toBeNull();
    if (!read) return;
    yield* read.quotes;
    if (!read.more) return;
  }
}

/** Every listed quotation, or null when a page could not be read: for clean-ups. */
export async function readListedQuotes<T extends { id: string }>(
  page: Page,
  scope: QuoteListScope = {},
): Promise<T[] | null> {
  const all: T[] = [];
  for (let skip = 0; ; skip += QUOTE_LIST_MAX_TAKE) {
    const read = await quoteListPage<T>(page, scope, skip);
    if (!read) return null;
    all.push(...read.quotes);
    if (!read.more) return all;
  }
}

/**
 * The quotations the signed-in account can read, as the list endpoint sends
 * them, less those an e2e spec created for itself. The list carries a total per quotation but no lines, so it is the
 * side to compare a list row against — the detail comes from `fetchQuote`.
 */
export async function fetchQuoteList(
  page: Page,
  side: VatSide,
): Promise<ApiQuoteListItem[]> {
  const listed = await Array.fromAsync(
    listedQuotes<{
      id: string;
      name?: string;
      status?: string;
      total?: number;
      totalExVat?: number;
    }>(page),
  );
  const quotes = listed
    .filter((quote) => !isE2EData(quote.name))
    .map((quote) => ({
      ...quote,
      total: side === 'inc' ? quote.total : quote.totalExVat,
    }));
  expect(
    quotes.length,
    'the test account can read no quotations, so there is nothing to compare against',
  ).toBeGreaterThan(0);

  return quotes.map((quote) => {
    expect(
      quote.id,
      'a quotation arrived without an id, which is the key the detail endpoint takes',
    ).toBeTruthy();
    expect(
      Number.isFinite(quote.total),
      `quotation ${quote.id} list total is not a number: ${JSON.stringify(quote.total)}`,
    ).toBe(true);
    return {
      id: quote.id!,
      status: quote.status ?? '',
      total: quote.total!,
    };
  });
}

/**
 * The oldest quotation the seller has sent that `matches` takes, read in full;
 * undefined when none does. Oldest first because the seeded quotations are the
 * oldest and new ones keep arriving on top of the newest-first list, so the
 * first match is the same every run and reads stop there.
 *
 * Never picked by a fixed id: the account is reseeded from time to time, so a
 * quotation is chosen by what it contains — the line whose unit price needs
 * more than two decimals, the one with a quantity above one.
 */
export async function findSentQuote(
  page: Page,
  side: VatSide,
  matches: (quote: ApiQuote) => boolean,
): Promise<ApiQuote | undefined> {
  for (const item of (await fetchQuoteList(page, side)).reverse()) {
    if (!SENT_QUOTE_STATUSES.includes(item.status)) continue;
    const quote = await fetchQuote(page, item.id, side);
    if (matches(quote)) return quote;
  }
  return undefined;
}

// ---------- Saved lists ----------

/** One product's two prices, as `/api/products/by-aliases` reports them. */
export interface ApiAliasPrice {
  alias: string;
  exVat: number;
  incVat: number;
}

/**
 * The products behind a saved list's aliases, read through the endpoint the
 * list page itself fetches.
 *
 * The endpoint drops an alias it cannot resolve instead of failing the batch
 * (`getProductsByAliases`), so the caller is told which aliases came back and
 * can hold the page to the same count — a list that silently lost a member
 * would otherwise show a lower total that still matches this sum.
 */
export async function fetchProductsByAliases(
  page: Page,
  aliases: string[],
): Promise<ApiAliasPrice[]> {
  const response = await apiGet(page.request, '/api/products/by-aliases', {
    params: { aliases: aliases.join(',') },
  });
  expect(response.ok(), '/api/products/by-aliases did not answer 200').toBe(
    true,
  );

  const products: {
    alias?: string;
    unitPrice?: { sellingPriceExVat?: number; sellingPriceIncVat?: number };
  }[] = (await response.json())?.products ?? [];

  return products.map((product) => {
    const price: ApiAliasPrice = {
      alias: product.alias ?? '',
      exVat: product.unitPrice?.sellingPriceExVat as number,
      incVat: product.unitPrice?.sellingPriceIncVat as number,
    };
    expect(price.alias, 'a product arrived without an alias').toBeTruthy();
    for (const field of ['exVat', 'incVat'] as const) {
      expect(
        Number.isFinite(price[field]),
        `${price.alias} ${field} is not a number: ${JSON.stringify(price[field])}`,
      ).toBe(true);
    }
    return price;
  });
}
