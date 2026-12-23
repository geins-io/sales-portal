import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { H3Event } from 'h3';

// Mock Nitro auto-imports used by the middleware.
const getCookieMock = vi.fn();
const getHeaderMock = vi.fn();
const sendRedirectMock = vi.fn();
const setCookieMock = vi.fn();

vi.stubGlobal('getCookie', getCookieMock);
vi.stubGlobal('setCookie', setCookieMock);
vi.stubGlobal('getHeader', getHeaderMock);
vi.stubGlobal('sendRedirect', sendRedirectMock);
vi.stubGlobal('defineEventHandler', (fn: (e: H3Event) => unknown) => fn);

// Mock the load-user helper so tests never touch the Geins SDK.
const loadUserMock = vi.fn();
vi.mock('../../../server/utils/load-user', () => ({
  loadUserForToken: loadUserMock,
}));

vi.mock('#shared/constants/storage', () => ({
  COOKIE_NAMES: {
    AUTH_TOKEN: 'auth_token',
    REFRESH_TOKEN: 'refresh_token',
    TENANT_ID: 'tenant_id',
    LOCALE: 'locale',
    MARKET: 'market',
    MARKET_ID: 'market-id',
    CART_ID: 'cart_id',
    PREVIEW_MODE: 'preview_mode',
    SPOOFED_BY: 'geins-spoofed-by',
  },
}));

interface EventOpts {
  path?: string;
  accept?: string | null;
  authCookie?: string | null;
  tenantId?: string;
  channel?: string;
  tld?: string;
  localeMarket?: { market: string; locale: string } | null;
  /** The market id middleware 00 resolved for the URL. */
  marketId?: string;
}

function makeEvent(opts: EventOpts = {}): H3Event {
  const cookies: Record<string, string | undefined> = {
    auth_token: opts.authCookie ?? undefined,
  };
  const headers: Record<string, string | undefined> = {
    accept: opts.accept === null ? undefined : (opts.accept ?? 'text/html'),
  };
  getCookieMock.mockImplementation(
    (_event: unknown, name: string) => cookies[name],
  );
  getHeaderMock.mockImplementation(
    (_event: unknown, name: string) => headers[name.toLowerCase()],
  );
  return {
    path: opts.path ?? '/se/sv/portal',
    context: {
      tenant:
        opts.tenantId === undefined &&
        opts.channel === undefined &&
        opts.tld === undefined
          ? {
              tenantId: 'alpha',
              config: {
                channelSettings: { channelId: '1|se' },
              },
            }
          : {
              tenantId: opts.tenantId ?? 'alpha',
              config: {
                channelSettings: {
                  channelId: `${opts.channel ?? '1'}|${opts.tld ?? 'se'}`,
                },
              },
            },
      localeMarket:
        opts.localeMarket === null
          ? undefined
          : (opts.localeMarket ?? { market: 'se', locale: 'sv' }),
      resolvedLocaleMarket:
        opts.localeMarket === null
          ? undefined
          : {
              ...(opts.localeMarket ?? { market: 'se', locale: 'sv' }),
              localeBcp47: 'sv-SE',
              marketId: opts.marketId,
            },
    },
  } as unknown as H3Event;
}

/** Markets by alias (`se`) or by id (`SE|EUR`); an alias gets a made-up id. */
function makeUser(markets: string[], channelId = '1|se') {
  return {
    availableChannels: [
      {
        channelId,
        availableMarkets: markets.map((m) =>
          m.includes('|')
            ? { id: m, alias: m.split('|')[0]!.toLowerCase() }
            : { id: `${m.toUpperCase()}|XXX`, alias: m },
        ),
      },
    ],
  };
}

function marketIdWrites() {
  return setCookieMock.mock.calls
    .filter(([, name]) => name === 'market-id')
    .map(([, , value]) => value);
}

async function importHandler() {
  const mod = await import('../../../server/middleware/01.buyer-market');
  return mod.default as (event: H3Event) => Promise<unknown>;
}

// Load the real module graph (Sentry, @geins/types, the Geins SDK) once while
// the file is collected: cold, it takes seconds, and inside a test it runs
// against the 5 s test timeout on a busy or slow runner.
await importHandler();

describe('server/middleware/01.buyer-market', () => {
  beforeEach(() => {
    vi.resetModules();
    getCookieMock.mockReset();
    getHeaderMock.mockReset();
    sendRedirectMock.mockReset();
    setCookieMock.mockReset();
    loadUserMock.mockReset();
    sendRedirectMock.mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('skips a rep-only login, whose user read Geins refuses', async () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const repOnly = `${part({ alg: 'HS256' })}.${part({ SalesRepId: '2' })}.sig`;
    const handler = await importHandler();
    await handler(makeEvent({ authCookie: repOnly }));
    expect(loadUserMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('still checks a rep who also buys for their own company', async () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const repBuyer = `${part({ alg: 'HS256' })}.${part({ SalesRepId: '3', MemberId: '4' })}.sig`;
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    await handler(makeEvent({ authCookie: repBuyer }));
    expect(loadUserMock).toHaveBeenCalledTimes(1);
  });

  it("checks a rep's customer session as a buyer, and stays put when Geins lists no markets", async () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const session = `${part({ alg: 'HS256' })}.${part({ SalesRepId: '2', MemberId: '3', SalesRepSession: 'True' })}.sig`;
    // Measured on prod: getUser in a session answers availableChannels [].
    loadUserMock.mockResolvedValue({ availableChannels: [] });
    const handler = await importHandler();
    await handler(makeEvent({ authCookie: session }));
    expect(loadUserMock).toHaveBeenCalledTimes(1);
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('a) skips when no auth cookie', async () => {
    const handler = await importHandler();
    const event = makeEvent({ authCookie: null });
    await handler(event);
    expect(loadUserMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('b) skips API paths', async () => {
    const handler = await importHandler();
    const event = makeEvent({
      path: '/api/foo',
      authCookie: 'tok',
    });
    await handler(event);
    expect(loadUserMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('c) skips asset paths (favicon, _nuxt, dotted)', async () => {
    const handler = await importHandler();
    for (const path of [
      '/_nuxt/x.js',
      '/favicon.ico',
      '/robots.txt',
      '/sitemap.xml',
      '/healthz',
      '/__nuxt_loading',
    ]) {
      sendRedirectMock.mockClear();
      loadUserMock.mockClear();
      await handler(makeEvent({ path, authCookie: 'tok' }));
      expect(loadUserMock).not.toHaveBeenCalled();
      expect(sendRedirectMock).not.toHaveBeenCalled();
    }
  });

  it('d) skips when accept lacks text/html', async () => {
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      accept: 'application/json',
    });
    await handler(event);
    expect(loadUserMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('e) no redirect when URL market is allowed', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      localeMarket: { market: 'se', locale: 'sv' },
    });
    await handler(event);
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('reads the rotated token when the session middleware refreshed this request', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: null,
      path: '/no/sv/portal',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    (event.context as unknown as Record<string, unknown>).session = {
      status: 'active',
      tokens: { authToken: 'rotated', refreshToken: 'rotated-refresh' },
    };
    await handler(event);
    expect(loadUserMock).toHaveBeenCalledWith(event, 'rotated');
    expect(sendRedirectMock).toHaveBeenCalledWith(event, '/se/sv/portal', 302);
  });

  it('f) redirects to allowed market preserving rest path', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/no/sv/portal',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    await handler(event);
    expect(sendRedirectMock).toHaveBeenCalledWith(event, '/se/sv/portal', 302);
  });

  // A tenant without market and locale lists sets localeMarket only.
  it('keeps a buyer on their alias when the page market is unresolved', async () => {
    loadUserMock.mockResolvedValue(makeUser(['SE|SEK']));
    const handler = await importHandler();
    const event = makeEvent({ authCookie: 'tok' });
    (event.context as { resolvedLocaleMarket?: unknown }).resolvedLocaleMarket =
      undefined;

    await expect(handler(event)).resolves.toBeUndefined();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('redirects a market root to the root of the allowed market', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/no/sv/',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    await handler(event);
    expect(sendRedirectMock).toHaveBeenCalledWith(event, '/se/sv/', 302);
  });

  it('keeps the query in the redirect', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/no/sv/portal?tab=orders',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    await handler(event);
    expect(sendRedirectMock).toHaveBeenCalledWith(
      event,
      '/se/sv/portal?tab=orders',
      302,
    );
  });

  it('g) preserves deeper rest path segments', async () => {
    loadUserMock.mockResolvedValue(makeUser(['fi', 'se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/no/sv/c/foo/bar',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    await handler(event);
    expect(sendRedirectMock).toHaveBeenCalledWith(
      event,
      '/fi/sv/c/foo/bar',
      302,
    );
  });

  it('percent-encodes the decoded path in the redirect target', async () => {
    loadUserMock.mockResolvedValue(makeUser(['fi', 'se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/no/sv/p/stol-åäö',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    await handler(event);
    expect(sendRedirectMock).toHaveBeenCalledWith(
      event,
      '/fi/sv/p/stol-%C3%A5%C3%A4%C3%B6',
      302,
    );
  });

  it('h) fail-open: lookup error means no redirect', async () => {
    loadUserMock.mockRejectedValue(new Error('boom'));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/no/sv/portal',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    await handler(event);
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('i) cache hit: later requests do not call loadUserForToken', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    await handler(
      makeEvent({
        authCookie: 'tok-cache',
        path: '/no/sv/portal',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    await handler(
      makeEvent({
        authCookie: 'tok-cache',
        path: '/no/sv/other',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    await handler(
      makeEvent({
        authCookie: 'tok-cache',
        path: '/no/sv/third',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    expect(loadUserMock).toHaveBeenCalledTimes(1);
    expect(sendRedirectMock).toHaveBeenCalledTimes(3);
  });

  it('j) cache TTL: re-invokes lookup after expiry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-22T00:00:00Z'));
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    await handler(
      makeEvent({
        authCookie: 'tok-ttl',
        path: '/no/sv/portal',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    expect(loadUserMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(31_000);

    await handler(
      makeEvent({
        authCookie: 'tok-ttl',
        path: '/no/sv/portal',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    expect(loadUserMock).toHaveBeenCalledTimes(2);
  });

  it('k) multi-tenant isolation: same token, different tenant means separate lookup', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    await handler(
      makeEvent({
        authCookie: 'shared-tok',
        tenantId: 'alpha',
        path: '/no/sv/portal',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    await handler(
      makeEvent({
        authCookie: 'shared-tok',
        tenantId: 'beta',
        path: '/no/sv/portal',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    expect(loadUserMock).toHaveBeenCalledTimes(2);
  });

  it('skips when neither a tenant nor a channel is known', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/no/sv/portal',
      localeMarket: { market: 'no', locale: 'sv' },
    });
    event.context.tenant = { hostname: 'shop.example.com' };
    await handler(event);
    expect(loadUserMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('still checks the buyer when only the tenant or only the channel is known', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    await handler(makeEvent({ authCookie: 'tok', channel: '', tld: '' }));
    expect(loadUserMock).toHaveBeenCalledTimes(1);

    const noTenantId = makeEvent({ authCookie: 'tok' });
    delete noTenantId.context.tenant.tenantId;
    await handler(noTenantId);
    expect(loadUserMock).toHaveBeenCalledTimes(2);
  });

  it('looks the buyer up once per channel of the tenant', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    await handler(makeEvent({ authCookie: 'tok', channel: '1', tld: 'se' }));
    await handler(makeEvent({ authCookie: 'tok', channel: '1', tld: 'no' }));
    expect(loadUserMock).toHaveBeenCalledTimes(2);
  });

  it('asks again on the next request when Geins listed no markets', async () => {
    loadUserMock.mockResolvedValue({ availableChannels: [] });
    const handler = await importHandler();
    await handler(makeEvent({ authCookie: 'tok' }));
    await handler(makeEvent({ authCookie: 'tok' }));
    expect(loadUserMock).toHaveBeenCalledTimes(2);
  });

  it('l) LRU cap: 5001st insertion evicts the first entry', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    // 5001 distinct tokens force eviction of first entry.
    for (let i = 0; i < 5001; i++) {
      await handler(
        makeEvent({
          authCookie: `tok-${i}`,
          path: '/no/sv/portal',
          localeMarket: { market: 'no', locale: 'sv' },
        }),
      );
    }
    expect(loadUserMock).toHaveBeenCalledTimes(5001);

    // Re-request the first key, which should now be a cache miss (evicted).
    loadUserMock.mockClear();
    await handler(
      makeEvent({
        authCookie: 'tok-0',
        path: '/no/sv/portal',
        localeMarket: { market: 'no', locale: 'sv' },
      }),
    );
    expect(loadUserMock).toHaveBeenCalledTimes(1);
  });

  it('evicts the least recently used entry, not the oldest one', async () => {
    loadUserMock.mockResolvedValue(makeUser(['se']));
    const handler = await importHandler();
    for (let i = 0; i < 5000; i++) {
      await handler(makeEvent({ authCookie: `tok-${i}` }));
    }
    await handler(makeEvent({ authCookie: 'tok-0' }));
    await handler(makeEvent({ authCookie: 'tok-5000' }));

    loadUserMock.mockClear();
    await handler(makeEvent({ authCookie: 'tok-0' }));
    expect(loadUserMock).not.toHaveBeenCalled();
    await handler(makeEvent({ authCookie: 'tok-1' }));
    expect(loadUserMock).toHaveBeenCalledTimes(1);
  });

  describe('the market id', () => {
    // A buyer allowed on SE|SEK only; SE|EUR shares the alias `se`.
    it("narrows the URL's market to the buyer's, without a redirect", async () => {
      loadUserMock.mockResolvedValue(makeUser(['SE|SEK']));
      const handler = await importHandler();
      const event = makeEvent({ authCookie: 'tok', marketId: 'SE|EUR' });

      await handler(event);

      expect(sendRedirectMock).not.toHaveBeenCalled();
      expect(event.context.resolvedLocaleMarket?.marketId).toBe('SE|SEK');
      expect(marketIdWrites()).toEqual(['SE|SEK']);
    });

    it("keeps a market id that is one of the buyer's", async () => {
      loadUserMock.mockResolvedValue(makeUser(['DK|DKK', 'DK|EUR']));
      const handler = await importHandler();
      const event = makeEvent({
        authCookie: 'tok',
        path: '/dk/sv/portal',
        localeMarket: { market: 'dk', locale: 'sv' },
        marketId: 'DK|EUR',
      });

      await handler(event);

      expect(event.context.resolvedLocaleMarket?.marketId).toBe('DK|EUR');
      expect(marketIdWrites()).toEqual([]);
    });

    it("takes the buyer's first market of the alias, in the buyer's order", async () => {
      loadUserMock.mockResolvedValue(makeUser(['DK|DKK', 'DK|EUR']));
      const handler = await importHandler();
      const event = makeEvent({
        authCookie: 'tok',
        path: '/dk/sv/portal',
        localeMarket: { market: 'dk', locale: 'sv' },
        marketId: 'DK|SEK',
      });

      await handler(event);

      expect(event.context.resolvedLocaleMarket?.marketId).toBe('DK|DKK');
      expect(marketIdWrites()).toEqual(['DK|DKK']);
    });

    it("sets the buyer's first market id with the redirect", async () => {
      loadUserMock.mockResolvedValue(makeUser(['DK|DKK', 'SE|SEK']));
      const handler = await importHandler();
      const event = makeEvent({
        authCookie: 'tok',
        path: '/no/sv/portal',
        localeMarket: { market: 'no', locale: 'sv' },
      });

      await handler(event);

      expect(sendRedirectMock).toHaveBeenCalledWith(
        event,
        '/dk/sv/portal',
        302,
      );
      expect(marketIdWrites()).toEqual(['DK|DKK']);
    });

    it('leaves the market id alone when Geins lists no markets', async () => {
      loadUserMock.mockResolvedValue({ availableChannels: [] });
      const handler = await importHandler();
      const event = makeEvent({ authCookie: 'tok', marketId: 'SE|EUR' });

      await handler(event);

      expect(event.context.resolvedLocaleMarket?.marketId).toBe('SE|EUR');
      expect(marketIdWrites()).toEqual([]);
    });
  });

  it('skips when localeMarket context is missing (unprefixed)', async () => {
    const handler = await importHandler();
    const event = makeEvent({
      authCookie: 'tok',
      path: '/',
      localeMarket: null,
    });
    await handler(event);
    expect(loadUserMock).not.toHaveBeenCalled();
    expect(sendRedirectMock).not.toHaveBeenCalled();
  });
});

// While the Merchant API moves to one alias per market (`dk`, `dk-eur`), the
// buyer's list, the channel markets and the tenant config can disagree on a
// market's alias. The guard must neither send the buyer away from a URL that
// already renders their market, nor to an alias middleware 00 rejects: 00
// would send them back, and the two would redirect in a circle.
describe('01.buyer-market while aliases change', () => {
  const channel = (pairs: Array<[string, string]>) =>
    pairs.map(([id, alias]) => ({
      id,
      alias,
      countryCode: 'DK',
      countryName: null,
      currencyCode: id.split('|')[1]!,
    }));

  function driftEvent(opts: {
    path: string;
    market: string;
    marketId?: string;
    markets: string[];
    channelMarkets?: ReturnType<typeof channel>;
  }): H3Event {
    const event = makeEvent({
      authCookie: 'tok',
      path: opts.path,
      localeMarket: { market: opts.market, locale: 'sv' },
      marketId: opts.marketId,
    });
    const ctx = event.context as unknown as {
      tenant: { config: { channelSettings: Record<string, unknown> } };
      channelMarkets?: unknown;
    };
    ctx.tenant.config.channelSettings.markets = opts.markets;
    ctx.channelMarkets = opts.channelMarkets;
    return event;
  }

  const buyerOn = (markets: Array<{ id: string; alias: string }>) => ({
    availableChannels: [{ channelId: '1|se', availableMarkets: markets }],
  });

  beforeEach(() => {
    vi.resetModules();
    getCookieMock.mockReset();
    getHeaderMock.mockReset();
    sendRedirectMock.mockReset();
    setCookieMock.mockReset();
    loadUserMock.mockReset();
  });

  it('renders the buyer market on a URL whose alias the channel gives it', async () => {
    loadUserMock.mockResolvedValue(
      buyerOn([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );
    const handler = await importHandler();
    const event = driftEvent({
      path: '/dk/sv/portal',
      market: 'dk',
      marketId: 'DK|DKK',
      markets: ['dk'],
      channelMarkets: channel([
        ['DK|DKK', 'dk'],
        ['DK|EUR', 'dk'],
      ]),
    });

    await handler(event);

    expect(sendRedirectMock).not.toHaveBeenCalled();
    expect(marketIdWrites()).toEqual(['DK|EUR']);
    expect(
      (
        event.context as unknown as {
          resolvedLocaleMarket: { marketId: string };
        }
      ).resolvedLocaleMarket.marketId,
    ).toBe('DK|EUR');
  });

  it('redirects to the alias the tenant lists, not the buyer list one', async () => {
    loadUserMock.mockResolvedValue(
      buyerOn([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );
    const handler = await importHandler();

    await handler(
      driftEvent({
        path: '/se/sv/portal',
        market: 'se',
        markets: ['se', 'dk'],
        channelMarkets: channel([
          ['SE|SEK', 'se'],
          ['DK|EUR', 'dk'],
        ]),
      }),
    );

    expect(sendRedirectMock).toHaveBeenCalledWith(
      expect.anything(),
      '/dk/sv/portal',
      302,
    );
  });

  it('does not redirect to an alias the tenant does not list', async () => {
    loadUserMock.mockResolvedValue(
      buyerOn([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );
    const handler = await importHandler();

    await handler(
      driftEvent({
        path: '/se/sv/portal',
        market: 'se',
        markets: ['se', 'dk'],
      }),
    );

    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('redirects to dk-eur once the tenant lists it', async () => {
    loadUserMock.mockResolvedValue(
      buyerOn([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );
    const handler = await importHandler();

    await handler(
      driftEvent({
        path: '/se/sv/portal',
        market: 'se',
        markets: ['se', 'dk', 'dk-eur'],
      }),
    );

    expect(sendRedirectMock).toHaveBeenCalledWith(
      expect.anything(),
      '/dk-eur/sv/portal',
      302,
    );
  });

  it('renders a buyer whose own list still has the old alias on dk-eur', async () => {
    loadUserMock.mockResolvedValue(buyerOn([{ id: 'DK|EUR', alias: 'dk' }]));
    const handler = await importHandler();

    await handler(
      driftEvent({
        path: '/dk-eur/sv/portal',
        market: 'dk-eur',
        marketId: 'DK|EUR',
        markets: ['dk', 'dk-eur'],
        channelMarkets: channel([
          ['DK|DKK', 'dk'],
          ['DK|EUR', 'dk-eur'],
        ]),
      }),
    );

    expect(sendRedirectMock).not.toHaveBeenCalled();
  });

  it('does not redirect to a channel alias the tenant does not list', async () => {
    loadUserMock.mockResolvedValue(
      buyerOn([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );
    const handler = await importHandler();

    await handler(
      driftEvent({
        path: '/se/sv/portal',
        market: 'se',
        markets: ['se'],
        channelMarkets: channel([
          ['SE|SEK', 'se'],
          ['DK|EUR', 'dk'],
        ]),
      }),
    );

    expect(sendRedirectMock).not.toHaveBeenCalled();
  });
});
