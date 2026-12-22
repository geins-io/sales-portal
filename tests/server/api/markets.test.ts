import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';
import { H3Error } from 'h3';

const { createExternalApiError } = await import('../../../server/utils/errors');
const mockGetChannel = vi.fn();

vi.mock('../../../server/services/channels', () => ({
  getChannel: (...args: unknown[]) => mockGetChannel(...args),
}));

type CacheOptions = {
  name?: string;
  getKey?: (event: H3Event) => string;
  swr?: boolean;
  maxAge?: number;
};
// The options of the channel-markets cache underneath the route.
let cacheOptions: CacheOptions = {};

vi.stubGlobal('defineCachedFunction', (fn: unknown, options: CacheOptions) => {
  cacheOptions = options;
  return fn;
});
const defineCached = vi.fn((fn: unknown) => fn);
vi.stubGlobal('defineCachedEventHandler', defineCached);
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);

const { default: marketsHandler } =
  await import('../../../server/api/markets.get');
const cachedHandlers = defineCached.mock.calls.length;
const handler = marketsHandler as unknown as (
  event: H3Event,
) => Promise<unknown>;

beforeEach(() => {
  vi.clearAllMocks();
});

function createEvent(hostname: string, accountName = 'acme'): H3Event {
  return {
    context: {
      tenant: {
        hostname,
        config: {
          hostname: 'acme.litium.test',
          accountName,
          channelSettings: { channelId: '1|se' },
        },
      },
    },
  } as unknown as H3Event;
}

const event = createEvent('acme.litium.test');

async function rejection(): Promise<H3Error> {
  const error: unknown = await handler(event).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof H3Error)) throw new Error('expected an H3Error');
  return error;
}

describe('GET /api/markets', () => {
  // Three Danish markets share the alias `dk`.
  it('answers one entry per market id, each with its own currency', async () => {
    mockGetChannel.mockResolvedValue({
      markets: [
        {
          id: 'DK|SEK',
          alias: 'dk',
          country: { code: 'DK', name: 'Denmark' },
          currency: { code: 'SEK' },
        },
        {
          id: 'DK|EUR',
          alias: 'dk',
          country: { code: 'DK', name: 'Denmark' },
          currency: { code: 'EUR' },
        },
        {
          id: 'DK|DKK',
          alias: 'dk',
          country: { code: 'DK', name: 'Denmark' },
          currency: { code: 'DKK' },
        },
      ],
    });

    await expect(handler(event)).resolves.toEqual([
      { id: 'DK|SEK', alias: 'dk', country: 'DK', currency: 'SEK' },
      { id: 'DK|EUR', alias: 'dk', country: 'DK', currency: 'EUR' },
      { id: 'DK|DKK', alias: 'dk', country: 'DK', currency: 'DKK' },
    ]);
  });

  // Nitro stores only what the cached channel read returns; a throw leaves
  // the cache empty, so the next request reads the channel again.
  it('throws a 502 when the channel read fails, so nothing is cached', async () => {
    // What getChannel throws: wrapServiceCall turns an SDK failure into this.
    mockGetChannel.mockRejectedValue(createExternalApiError('channels'));

    expect((await rejection()).statusCode).toBe(502);
  });

  it('throws a 502 when the channel has no markets, so nothing is cached', async () => {
    mockGetChannel.mockResolvedValue({ markets: [] });

    expect((await rejection()).statusCode).toBe(502);
  });

  it('answers null country and currency when the market carries none', async () => {
    mockGetChannel.mockResolvedValue({
      markets: [{ id: 'SE|SEK', alias: 'se' }],
    });

    await expect(handler(event)).resolves.toEqual([
      { id: 'SE|SEK', alias: 'se', country: null, currency: null },
    ]);
  });

  it('is not a cached handler', () => {
    expect(cachedHandlers).toBe(0);
  });

  it('reads the channel through a cache of an hour, stale-while-revalidate', () => {
    expect(cacheOptions).toMatchObject({
      name: 'channel-markets',
      swr: true,
      maxAge: 3600,
    });
  });

  it('shares one cache entry across the aliases of one storefront', () => {
    const key = cacheOptions.getKey?.(createEvent('acme.litium.test'));

    expect(key).toBeTruthy();
    expect(cacheOptions.getKey?.(createEvent('www.acme.litium.test'))).toBe(
      key,
    );
  });

  it('keeps storefronts apart', () => {
    expect(cacheOptions.getKey?.(createEvent('a.test', 'acme'))).not.toBe(
      cacheOptions.getKey?.(createEvent('a.test', 'other')),
    );
  });

  // Nitro stores the key unescaped, and a colon in it would become a storage
  // level: the key must be one flat segment.
  it('uses only word characters in the key', () => {
    expect(cacheOptions.getKey?.(event)).toMatch(/^\w+$/);
  });
});
