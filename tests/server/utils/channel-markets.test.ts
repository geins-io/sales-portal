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
let cacheOptions: CacheOptions = {};

vi.stubGlobal('defineCachedFunction', (fn: unknown, options: CacheOptions) => {
  cacheOptions = options;
  return fn;
});

const { getChannelMarkets } =
  await import('../../../server/utils/channel-markets');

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
  const error: unknown = await getChannelMarkets(event).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof H3Error)) throw new Error('expected an H3Error');
  return error;
}

describe('getChannelMarkets', () => {
  it('answers every market by id, in channel order', async () => {
    mockGetChannel.mockResolvedValue({
      markets: [
        { id: 'DK|SEK', alias: 'dk', currency: { code: 'SEK' } },
        { id: 'DK|DKK', alias: 'dk', currency: { code: 'DKK' } },
      ],
    });

    await expect(getChannelMarkets(event)).resolves.toEqual([
      expect.objectContaining({ id: 'DK|SEK', currencyCode: 'SEK' }),
      expect.objectContaining({ id: 'DK|DKK', currencyCode: 'DKK' }),
    ]);
  });

  // Nitro stores only what the function returns; a throw leaves the cache
  // empty, so the next request reads the channel again.
  it('throws when the channel read fails, so nothing is cached', async () => {
    mockGetChannel.mockRejectedValue(createExternalApiError('channels'));

    expect((await rejection()).statusCode).toBe(502);
  });

  it('throws a 502 when the channel has no markets, so nothing is cached', async () => {
    mockGetChannel.mockResolvedValue({ markets: [] });

    expect((await rejection()).statusCode).toBe(502);
  });

  it('caches for an hour, stale-while-revalidate, under its own name', () => {
    expect(cacheOptions).toMatchObject({
      name: 'channel-markets',
      swr: true,
      maxAge: 3600,
    });
  });

  it('shares one cache entry across the aliases of one storefront', () => {
    const key = cacheOptions.getKey?.(createEvent('acme.litium.test'));

    expect(key).toMatch(/^\w+$/);
    expect(cacheOptions.getKey?.(createEvent('www.acme.litium.test'))).toBe(
      key,
    );
  });

  it('keeps storefronts apart', () => {
    expect(cacheOptions.getKey?.(createEvent('a.test', 'acme'))).not.toBe(
      cacheOptions.getKey?.(createEvent('a.test', 'other')),
    );
  });
});
