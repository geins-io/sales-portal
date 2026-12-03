import { describe, it, expect, vi } from 'vitest';
import type { H3Event } from 'h3';
import { sendPageLocaleWithApiCalls } from '../../../server/utils/page-locale-fetch';

// A page request whose render calls our own /api routes through event.$fetch
// (useFetch, internalFetch and useRequestFetch all do during SSR).
function pageRequest(marketId?: string) {
  const $fetch = vi.fn(async () => 'ok');
  const event = {
    $fetch,
    context: {
      resolvedLocaleMarket: marketId
        ? { market: 'dk', locale: 'en', localeBcp47: 'en-GB', marketId }
        : undefined,
    },
  } as unknown as H3Event;
  sendPageLocaleWithApiCalls(event, 'en');
  return { event, $fetch };
}

describe('sendPageLocaleWithApiCalls', () => {
  it("adds the page's locale to a call to an /api route", async () => {
    const { event, $fetch } = pageRequest();

    await event.$fetch('/api/orders/products', { query: { page: 2 } });

    expect($fetch).toHaveBeenCalledWith('/api/orders/products', {
      query: { locale: 'en', page: 2 },
    });
  });

  it('adds it to a call without options', async () => {
    const { event, $fetch } = pageRequest();

    await event.$fetch('/api/cart');

    expect($fetch).toHaveBeenCalledWith('/api/cart', {
      query: { locale: 'en' },
    });
  });

  it('adds it to a call that names only its market, which it leaves alone', async () => {
    const { event, $fetch } = pageRequest();

    await event.$fetch('/api/products', { query: { market: 'no' } });

    expect($fetch).toHaveBeenCalledWith('/api/products', {
      query: { locale: 'en', market: 'no' },
    });
  });

  it.each([
    ['in its query option', '/api/products', { query: { locale: 'sv' } }],
    ['in its params option', '/api/products', { params: { locale: 'sv' } }],
    ['in its URL', '/api/products?market=se&locale=sv#top', undefined],
  ])(
    'leaves a call that names its own locale %s as it is',
    async (_case, url, init) => {
      const { event, $fetch } = pageRequest();

      await event.$fetch(url, init);

      expect($fetch).toHaveBeenCalledWith(url, init);
    },
  );

  it.each([
    ['a page path', '/se/en/portal'],
    ['an asset', '/_nuxt/entry.js'],
    ['another site', 'https://example.test/api/x'],
    ['a path that only starts like the api', '/apis/x'],
  ])('leaves a call to %s as it is', async (_case, url) => {
    const { event, $fetch } = pageRequest();

    await event.$fetch(url, { method: 'GET' });

    expect($fetch).toHaveBeenCalledWith(url, { method: 'GET' });
  });

  describe('with a market id for the page', () => {
    it('adds it next to the locale', async () => {
      const { event, $fetch } = pageRequest('DK|DKK');

      await event.$fetch('/api/cart');

      expect($fetch).toHaveBeenCalledWith('/api/cart', {
        query: { locale: 'en', market: 'DK|DKK' },
      });
    });

    it.each([
      [
        'in its query option',
        { query: { market: 'DK|EUR' } },
        { query: { locale: 'en', market: 'DK|EUR' } },
      ],
      [
        'in its params option',
        { params: { market: 'DK|EUR' } },
        { params: { market: 'DK|EUR' }, query: { locale: 'en' } },
      ],
    ])('keeps a market the call names %s', async (_case, init, expected) => {
      const { event, $fetch } = pageRequest('DK|DKK');

      await event.$fetch('/api/cart', init);

      expect($fetch).toHaveBeenCalledWith('/api/cart', expected);
    });

    it('leaves a call that names both in its URL as it is', async () => {
      const { event, $fetch } = pageRequest('DK|DKK');
      const url = '/api/cart?locale=sv&market=DK%7CEUR';

      await event.$fetch(url, undefined);

      expect($fetch).toHaveBeenCalledWith(url, undefined);
    });

    it('reads the id when the call is made', async () => {
      const { event, $fetch } = pageRequest('DK|SEK');
      event.context.resolvedLocaleMarket!.marketId = 'DK|DKK';

      await event.$fetch('/api/cart');

      expect($fetch).toHaveBeenCalledWith('/api/cart', {
        query: { locale: 'en', market: 'DK|DKK' },
      });
    });
  });

  it('passes a Request object through untouched', async () => {
    const { event, $fetch } = pageRequest();
    const request = new Request('http://localhost/api/cart');

    await event.$fetch(request as unknown as string);

    expect($fetch).toHaveBeenCalledWith(request, undefined);
  });
});
