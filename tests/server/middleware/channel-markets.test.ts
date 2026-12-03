import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

const getCookieMock = vi.fn();
const getQueryMock = vi.fn();
const mockGetChannelMarkets = vi.fn();
const mockWarn = vi.fn();

vi.stubGlobal('getCookie', getCookieMock);
vi.stubGlobal('getQuery', getQueryMock);
vi.stubGlobal('defineEventHandler', (fn: (e: H3Event) => unknown) => fn);

vi.mock('../../../server/utils/channel-markets', () => ({
  getChannelMarkets: (...args: unknown[]) => mockGetChannelMarkets(...args),
}));
vi.mock('../../../server/utils/logger', () => ({
  logger: { warn: (...args: unknown[]) => mockWarn(...args) },
}));

const DK = [
  { id: 'DK|SEK', alias: 'dk' },
  { id: 'DK|DKK', alias: 'dk' },
];

function makeEvent(path: string, markets?: string[]): H3Event {
  return {
    path,
    context: markets
      ? { tenant: { config: { channelSettings: { markets } } } }
      : { tenant: {} },
  } as unknown as H3Event;
}

let handler: (event: H3Event) => Promise<unknown>;

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  getCookieMock.mockReturnValue(undefined);
  getQueryMock.mockReturnValue({});
  mockGetChannelMarkets.mockResolvedValue(DK);
  const mod = await import('../../../server/middleware/00.channel-markets');
  handler = mod.default as (event: H3Event) => Promise<unknown>;
});

describe('channel markets middleware', () => {
  it('puts the channel markets on a page request', async () => {
    const event = makeEvent('/dk/da/', ['se', 'dk']);

    await handler(event);

    expect(event.context.channelMarkets).toEqual(DK);
  });

  it('leaves them unset when the channel read fails, and does not throw', async () => {
    mockGetChannelMarkets.mockRejectedValue(new Error('channels'));
    const event = makeEvent('/dk/da/', ['se', 'dk']);

    await expect(handler(event)).resolves.toBeUndefined();

    expect(event.context.channelMarkets).toBeUndefined();
    expect(mockWarn).toHaveBeenCalled();
  });

  it('skips a request without a tenant config', async () => {
    const event = makeEvent('/dk/da/');

    await handler(event);

    expect(mockGetChannelMarkets).not.toHaveBeenCalled();
  });

  it('skips a tenant config without channel settings', async () => {
    const event = {
      path: '/dk/da/',
      context: { tenant: { config: {} } },
    } as unknown as H3Event;

    await handler(event);

    expect(mockGetChannelMarkets).not.toHaveBeenCalled();
  });

  it.each(['/_nuxt/app.js', '/robots.txt', '/favicon.ico'])(
    'skips %s',
    async (path) => {
      await handler(makeEvent(path, ['se', 'dk', 'dk']));

      expect(mockGetChannelMarkets).not.toHaveBeenCalled();
    },
  );

  describe('on an /api request', () => {
    it('loads them when the call names a market', async () => {
      getQueryMock.mockReturnValue({ market: 'DK|DKK' });
      const event = makeEvent('/api/products/x', ['se', 'dk']);

      await handler(event);

      expect(event.context.channelMarkets).toEqual(DK);
    });

    it('loads them when the browser holds a market-id cookie', async () => {
      getCookieMock.mockImplementation((_e: H3Event, name: string) =>
        name === 'market-id' ? 'DK|DKK' : undefined,
      );
      const event = makeEvent('/api/cart', ['se', 'dk']);

      await handler(event);

      expect(event.context.channelMarkets).toEqual(DK);
    });

    it('loads them when two markets share an alias', async () => {
      const event = makeEvent('/api/cart', ['se', 'dk', 'dk']);

      await handler(event);

      expect(event.context.channelMarkets).toEqual(DK);
    });

    // Every alias names exactly one market, so the alias already is one.
    it('skips the read when nothing asks for a market id', async () => {
      await handler(makeEvent('/api/health', ['se', 'dk']));

      expect(mockGetChannelMarkets).not.toHaveBeenCalled();
    });
  });
});
