import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createError, type H3Event } from 'h3';

// The real category service runs: mocking it would put the mock boundary ABOVE
// the fetcher, and the fetcher's fallback is exactly what regressed here.
const mockGraphqlQuery = vi.fn();

vi.mock('../../../server/services/_sdk', () => ({
  getTenantSDK: vi.fn().mockResolvedValue({
    core: {
      geinsSettings: { channel: '1', locale: 'sv-SE', market: 'se', tld: 'se' },
      graphql: { query: mockGraphqlQuery },
    },
  }),
  getChannelVariables: vi.fn((_sdk, locale: string, market: string) => ({
    channelId: '1|se',
    languageId: locale,
    marketId: market,
  })),
  getRequestChannelVariables: vi.fn(),
}));

vi.mock('../../../server/services/graphql/loader', () => ({
  loadQuery: vi.fn((path: string) => `query:${path}`),
}));
vi.mock('../../../server/services/graphql/unwrap', () => ({
  unwrapGraphQL: vi.fn((r: unknown) => r),
}));

vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal('wrapServiceCall', async (fn: () => Promise<unknown>) => fn());
vi.stubGlobal('createError', createError);
vi.stubGlobal('getQuery', (event: { path?: string }) =>
  Object.fromEntries(new URLSearchParams(event.path?.split('?')[1])),
);
// Remembers its first answer for good, a harsher version of the category
// tree's 60 s cache: a list that reads through it never sees a new category.
vi.stubGlobal(
  'defineCachedFunction',
  <A extends unknown[], R>(
    fn: (...args: A) => Promise<R>,
    { name, getKey }: { name: string; getKey: (...args: A) => string },
  ) => {
    if (name !== 'category-tree') return fn;
    const kept = new Map<string, R>();
    return async (...args: A) => {
      const key = getKey(...args);
      if (!kept.has(key)) kept.set(key, await fn(...args));
      return kept.get(key);
    };
  },
);

const logError = vi.hoisted(() => vi.fn());
vi.mock('../../../server/utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: logError },
}));

const handler = (await import('../../../server/api/__sitemap__/urls'))
  .default as unknown as (event: H3Event) => Promise<{ loc: string }[]>;

let store = 0;
/** A store of its own per call: the list is kept per store. */
const storeWith = (
  markets: string[],
  locales: string[],
  { path = '/api/__sitemap__/urls' } = {},
) =>
  ({
    path,
    context: {
      tenant: {
        hostname: `store-${++store}.example`,
        config: { channelSettings: { markets, locales } },
      },
    },
  }) as unknown as H3Event;

let event: H3Event;

/** One market per alias, as Geins lists them for the channel. */
const channelOf = (...aliases: string[]) => ({
  markets: aliases.map((alias) => ({ id: alias.toUpperCase(), alias })),
});
const CHANNEL = channelOf('se', 'dk', 'dk-eur');

/** Answer the category-tree query per language; everything else is empty. */
const treePerLanguage = (trees: Record<string, unknown>) =>
  mockGraphqlQuery.mockImplementation(
    async (args: {
      queryAsString: string;
      variables: { languageId: string };
    }) =>
      args.queryAsString.includes('category-tree')
        ? (trees[args.variables.languageId] ?? [])
        : args.queryAsString.includes('channels/channel')
          ? CHANNEL
          : [],
  );

const CATEGORY = {
  categoryId: 1,
  parentCategoryId: 0,
  name: 'Epoxy',
  alias: 'epoxy',
  canonicalUrl: '/se/sv/c/epoxy',
};

/** Nested, with the routing prefix — the shape sonoralab returns. */
const NESTED_CATEGORY = {
  categoryId: 2,
  parentCategoryId: 1,
  name: 'Resin',
  alias: 'resin',
  canonicalUrl: '/se/sv/c/epoxy/resin',
};

/** Nested, WITHOUT the routing prefix — the shape some merchants return. */
const PREFIXLESS_CATEGORY = {
  categoryId: 3,
  parentCategoryId: 1,
  name: 'Hardener',
  alias: 'hardener',
  canonicalUrl: '/se/sv/epoxy/hardener',
};

beforeEach(() => {
  mockGraphqlQuery.mockReset();
  logError.mockReset();
  event = storeWith(['se'], ['sv-SE', 'fi-FI']);
});

describe('sitemap urls', () => {
  it('publishes a category for every locale that has a tree', async () => {
    treePerLanguage({ 'sv-SE': [CATEGORY], 'fi-FI': [CATEGORY] });

    const locs = (await handler(event)).map((e) => e.loc);

    expect(locs).toContain('/se/sv/c/epoxy');
    expect(locs).toContain('/se/fi/c/epoxy');
  });

  it('publishes NOTHING for a locale with no tree of its own', async () => {
    // The category tree is shared with the breadcrumb. When that fetcher fell
    // back to the default language, one tenant's sitemap grew by 80 URLs:
    // Swedish aliases advertised under its fi and nb prefixes. The breadcrumb
    // falls back in its own caller so this endpoint stays honest about what is
    // published.
    treePerLanguage({ 'sv-SE': [CATEGORY] });

    const locs = (await handler(event)).map((e) => e.loc);

    expect(locs).toContain('/se/sv/c/epoxy');
    expect(locs).not.toContain('/se/fi/c/epoxy');
    // The locale's own root entry is unaffected — only its categories go.
    expect(locs).toContain('/se/fi/');
  });

  it('publishes a nested category at its full path, not its bare alias', async () => {
    treePerLanguage({ 'sv-SE': [CATEGORY, NESTED_CATEGORY] });

    const locs = (await handler(event)).map((e) => e.loc);

    expect(locs).toContain('/se/sv/c/epoxy/resin');
    expect(locs).not.toContain('/se/sv/c/resin');
  });

  it('publishes the full path when the canonical carries no type prefix', async () => {
    treePerLanguage({ 'sv-SE': [CATEGORY, PREFIXLESS_CATEGORY] });

    const locs = (await handler(event)).map((e) => e.loc);

    expect(locs).toContain('/se/sv/c/epoxy/hardener');
    expect(locs).not.toContain('/se/sv/c/hardener');
  });

  it("prefixes the loop's market and locale, not the canonical's own", async () => {
    // A tree fetched for one market carries canonicals in that market's own
    // prefix (measured: /fi/sv/... for the fi market, /se/de/... for a de-DE
    // tree). The sitemap enumerates market x locale itself, so the canonical's
    // own prefix must never leak into the loc.
    treePerLanguage({
      'fi-FI': [{ ...CATEGORY, canonicalUrl: '/se/sv/c/epoxy/resin' }],
    });

    const locs = (await handler(event)).map((e) => e.loc);

    expect(locs).toContain('/se/fi/c/epoxy/resin');
    expect(locs).not.toContain('/se/sv/c/epoxy/resin');
  });
});

// A channel can list `dk` three times. URLs carry the alias, so one pass per alias
// is enough, under the market Geins serves for it: the first in channel order.
describe('a channel whose markets share an alias', () => {
  let sharedEvent: H3Event;

  beforeEach(() => {
    sharedEvent = storeWith(['se', 'dk', 'dk'], ['sv-SE']);
    mockGraphqlQuery.mockImplementation(
      async (args: { queryAsString: string }) =>
        args.queryAsString.includes('channels/channel')
          ? {
              markets: [
                { id: 'SE|SEK', alias: 'se' },
                { id: 'DK|SEK', alias: 'dk' },
                { id: 'DK|DKK', alias: 'dk' },
              ],
            }
          : [],
    );
  });

  it('lists each alias once', async () => {
    const roots = (await handler(sharedEvent)).filter((e) =>
      /^\/\w\w\/\w\w\/$/.test(e.loc),
    );

    expect(roots.map((e) => e.loc)).toEqual(['/se/sv/', '/dk/sv/']);
  });

  it("reads each alias once, as its first market's id", async () => {
    await handler(sharedEvent);

    const markets = mockGraphqlQuery.mock.calls
      .map(
        ([args]) =>
          args as { queryAsString: string; variables?: { marketId?: string } },
      )
      .filter((a) => a.queryAsString.includes('brands'))
      .map((a) => a.variables?.marketId);
    expect(markets).toEqual(['SE|SEK', 'DK|SEK']);
  });
});

describe('a channel with a country-currency market', () => {
  it.each(['/dk-eur/sv/c/epoxy', '/dk/sv/c/epoxy'])(
    'publishes /dk-eur/ without a doubled prefix from %s',
    async (canonicalUrl) => {
      treePerLanguage({ 'sv-SE': [{ ...CATEGORY, canonicalUrl }] });

      const locs = (await handler(storeWith(['dk', 'dk-eur'], ['sv-SE']))).map(
        (e) => e.loc,
      );

      expect(locs).toContain('/dk-eur/sv/c/epoxy');
      expect(locs.filter((loc) => loc.split('/').length > 5)).toEqual([]);
    },
  );
});

interface Read {
  queryAsString: string;
  variables?: { marketId?: string; languageId?: string };
}

/** Every read answers with one category and one brand, unless `fails` says so. */
const geins = (
  fails: (read: Read) => boolean = () => false,
  categories: unknown = [CATEGORY],
  brands: unknown = [{ alias: 'acme' }],
) =>
  mockGraphqlQuery.mockImplementation(async (read: Read) => {
    if (fails(read)) throw new Error('Geins is down');
    if (read.queryAsString.includes('category-tree')) return categories;
    if (read.queryAsString.includes('channels/channel')) return CHANNEL;
    return brands;
  });

describe('the complete list', () => {
  it('holds the root, the categories and the brands', async () => {
    geins();

    expect(await handler(storeWith(['se'], ['sv-SE']))).toEqual([
      { loc: '/se/sv/', changefreq: 'daily', priority: 1 },
      { loc: '/se/sv/c/epoxy', changefreq: 'weekly', priority: 0.8 },
      { loc: '/se/sv/b/acme', changefreq: 'weekly', priority: 0.6 },
    ]);
  });

  it('leaves out a category or a brand without an address', async () => {
    geins(undefined, [{ ...CATEGORY, canonicalUrl: null }], [{ alias: '' }]);

    const locs = (await handler(event)).map((e) => e.loc);

    expect(locs).toEqual(['/se/sv/', '/se/fi/']);
  });

  it('falls back to one root for settings without markets and locales', async () => {
    geins(undefined, null, null);
    const bare = storeWith([], []);
    bare.context.tenant.config = {};

    const locs = (await handler(bare)).map((e) => e.loc);

    expect(locs).toEqual(['/se/en/']);
  });
});

describe('a read that fails', () => {
  const oneMarket = (query: string) => (read: Read) =>
    read.queryAsString.includes(query) && read.variables?.marketId === 'DK';

  it.each([
    ['categories of one market', oneMarket('category-tree')],
    ['brands of one market', oneMarket('brands')],
    [
      'channel markets',
      (read: Read) => read.queryAsString.includes('channels/channel'),
    ],
  ])('makes the source an error, not a list: %s', async (_, fails) => {
    geins(fails);

    await expect(
      handler(storeWith(['se', 'dk'], ['sv-SE'])),
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('[sitemap]'),
      expect.any(Error),
      { storefront: expect.stringMatching(/^store-/) },
    );
  });

  it.each([
    ['categories', { odd: 1, shape: 2 }, []],
    ['brands', [CATEGORY], { odd: 1, shape: 2 }],
  ])('counts %s that are not a list as failed', async (_, tree, brands) => {
    geins(undefined, tree, brands);

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 502 });
  });

  it('counts null as none: Geins failures arrive as errors', async () => {
    geins(undefined, null, null);

    const locs = (await handler(event)).map((e) => e.loc);

    expect(locs).toEqual(['/se/sv/', '/se/fi/']);
  });
});

describe('a host that names no store', () => {
  it.each([
    ['unknown-tenant', 404],
    ['transport-failure', 503],
  ])('%s answers %i and reads nothing', async (resolution, statusCode) => {
    const unknown = {
      path: '/api/__sitemap__/urls',
      context: { tenant: { hostname: 'nobody.example', resolution } },
    } as unknown as H3Event;

    await expect(handler(unknown)).rejects.toMatchObject({ statusCode });
    expect(mockGraphqlQuery).not.toHaveBeenCalled();
  });
});

it('refuses a settings preview and reads nothing', async () => {
  geins();
  const preview = { ...event, path: '/api/__sitemap__/urls?preview=1' };

  await expect(handler(preview as H3Event)).rejects.toMatchObject({
    statusCode: 404,
  });
  expect(mockGraphqlQuery).not.toHaveBeenCalled();
});

describe('the kept list', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const NEW_CATEGORY = { ...CATEGORY, canonicalUrl: '/se/sv/c/new' };
  const locsOf = async (e = event) => (await handler(e)).map((x) => x.loc);

  beforeEach(() => {
    vi.useFakeTimers();
    geins();
  });
  afterEach(() => {
    // lru-cache clears its remembered time on a timer; dropped, it would stay.
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('shows a new category on the first request after 10 minutes', async () => {
    await locsOf();
    geins(undefined, [CATEGORY, NEW_CATEGORY]);

    vi.advanceTimersByTime(9 * MINUTE);
    const reads = mockGraphqlQuery.mock.calls.length;
    expect(await locsOf()).not.toContain('/se/sv/c/new');
    expect(mockGraphqlQuery).toHaveBeenCalledTimes(reads);

    vi.advanceTimersByTime(2 * MINUTE);
    expect(await locsOf()).toContain('/se/sv/c/new');
  });

  it('serves the last complete list through failing reads, then the new one', async () => {
    const complete = await locsOf();
    geins(() => true);

    vi.advanceTimersByTime(11 * MINUTE);
    expect(await locsOf()).toEqual(complete);
    vi.advanceTimersByTime(11 * MINUTE);
    expect(await locsOf()).toEqual(complete);
    expect(logError).toHaveBeenCalledTimes(2);

    geins(undefined, [CATEGORY, NEW_CATEGORY]);
    expect(await locsOf()).toContain('/se/sv/c/new');
  });

  it('drops a list older than 24 hours until a read succeeds', async () => {
    const complete = await locsOf();
    geins(() => true);

    vi.advanceTimersByTime(24 * HOUR);
    expect(await locsOf()).toEqual(complete);
    vi.advanceTimersByTime(1);
    await expect(locsOf()).rejects.toMatchObject({ statusCode: 502 });

    geins();
    expect(await locsOf()).toEqual(complete);
  });

  /** Holds back every read until the returned function is called. */
  const stallGeins = (categories: unknown) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    geins(undefined, categories);
    const answer = mockGraphqlQuery.getMockImplementation()!;
    mockGraphqlQuery.mockImplementation(async (read: Read) => {
      await released;
      return answer(read);
    });
    return release;
  };

  it('answers a slow read from the kept list after 20 seconds, the next request from the new one', async () => {
    const complete = await locsOf();
    vi.advanceTimersByTime(11 * MINUTE);
    const release = stallGeins([CATEGORY, NEW_CATEGORY]);

    const answered = vi.fn();
    const slow = locsOf().then(answered);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(answered).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answered).toHaveBeenCalledWith(complete);
    await slow;

    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(await locsOf()).toContain('/se/sv/c/new');
  });

  it('waits for a slow read when no list is kept', async () => {
    const release = stallGeins([CATEGORY]);

    const answered = vi.fn();
    const slow = locsOf().then(answered);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(answered).not.toHaveBeenCalled();

    release();
    await slow;
    expect(answered).toHaveBeenCalledWith(
      expect.arrayContaining(['/se/sv/c/epoxy']),
    );
  });

  it('reads once for parallel requests', async () => {
    await locsOf();
    const oneRead = mockGraphqlQuery.mock.calls.length;
    vi.advanceTimersByTime(11 * MINUTE);

    await Promise.all([locsOf(), locsOf(), locsOf()]);

    expect(mockGraphqlQuery).toHaveBeenCalledTimes(2 * oneRead);
  });

  it('keeps stores apart', async () => {
    await locsOf();

    expect(await locsOf(storeWith(['dk'], ['sv-SE']))).toContain('/dk/sv/');
  });

  it('keeps the lists of 200 stores through a Geins failure', async () => {
    const store = (n: number) => {
      const one = storeWith(['se'], ['sv-SE']);
      one.context.tenant.hostname = `store-${n}.example`;
      return one;
    };
    const first = await locsOf(store(1));
    for (let n = 2; n <= 200; n++) await locsOf(store(n));
    geins(() => true);
    vi.advanceTimersByTime(11 * MINUTE);

    expect(await locsOf(store(1))).toEqual(first);
  });
});
