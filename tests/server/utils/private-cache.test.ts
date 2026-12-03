import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

// The response headers of a fake event, as h3 keeps them.
let headers: Record<string, string | string[] | number | undefined>;
vi.stubGlobal(
  'getResponseHeader',
  (_event: H3Event, name: string) => headers[name.toLowerCase()],
);
vi.stubGlobal(
  'setResponseHeader',
  (_event: H3Event, name: string, value: string) => {
    headers[name.toLowerCase()] = value;
  },
);

let query: Record<string, unknown>;
vi.stubGlobal('getQuery', () => query);

const { setPrivateCache, varyByMarketCookies } =
  await import('../../../server/utils/private-cache');

const EVENT = {} as H3Event;

describe('setPrivateCache', () => {
  beforeEach(() => {
    headers = {};
  });

  it('lets only this browser keep the answer, for the given seconds', () => {
    setPrivateCache(EVENT, 300);

    expect(headers['cache-control']).toBe(
      'private, max-age=300, must-revalidate',
    );
  });

  it('keeps it only for the same cookies: another sign-in or company asks again', () => {
    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('Cookie');
  });

  it('adds Cookie to a Vary already set, keeping what is there', () => {
    headers.vary = 'host, accept-encoding';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('host, accept-encoding, Cookie');
  });

  it('reads a Vary set as several values', () => {
    headers.vary = ['host', 'accept-encoding'];

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('host, accept-encoding, Cookie');
  });

  it('adds Cookie once, whatever its case', () => {
    headers.vary = 'accept-encoding, cookie';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('accept-encoding, cookie');
  });

  it('leaves a Vary of * as it is: nothing is reused anyway', () => {
    headers.vary = '*';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('*');
  });

  it('skips empty entries in a Vary already set', () => {
    headers.vary = 'host, , accept-encoding,';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('host, accept-encoding, Cookie');
  });
});

// An anonymous answer is cached by URL. A page's call names its market id,
// so the URL differs per market; any other call takes the market from the
// `market` and `market-id` cookies, and the cache must key on them.
describe('varyByMarketCookies', () => {
  const channelMarkets = [
    { id: 'DK|SEK', alias: 'dk' },
    { id: 'DK|DKK', alias: 'dk' },
  ];
  const event = (markets: unknown = channelMarkets) =>
    ({ context: { channelMarkets: markets } }) as unknown as H3Event;

  beforeEach(() => {
    headers = { vary: 'accept-encoding' };
    query = {};
  });

  it('leaves Vary alone when the call names a channel market id', () => {
    query = { market: 'DK|DKK' };

    varyByMarketCookies(event());

    expect(headers.vary).toBe('accept-encoding');
  });

  it.each([
    ['names no market', {}],
    ['names an alias', { market: 'dk' }],
    ['names an id the channel lacks', { market: 'DK|USD' }],
  ])('varies on Cookie when the call %s', (_case, q) => {
    query = q;

    varyByMarketCookies(event());

    expect(headers.vary).toBe('accept-encoding, Cookie');
  });

  it('varies on Cookie when the channel markets are unknown', () => {
    query = { market: 'DK|DKK' };

    varyByMarketCookies(event(null));

    expect(headers.vary).toBe('accept-encoding, Cookie');
  });

  // A first visit sends no cookies at all; its answer is the default
  // market's, and a later visitor with a market-id must not get it.
  it('varies on Cookie for a request without cookies', () => {
    headers = {};

    varyByMarketCookies(event());

    expect(headers.vary).toBe('Cookie');
  });
});
