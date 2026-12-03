import { describe, it, expect, vi } from 'vitest';
import {
  withPageLocale,
  sendPageLocaleWithFetch,
  withPageIdentity,
} from '../../app/utils/page-locale-fetch';

const page = {
  origin: 'https://shop.test',
  pathname: '/se/en/portal/products',
};

describe('withPageLocale', () => {
  it("adds the locale of the page's URL to a call to an /api route", () => {
    expect(withPageLocale('/api/orders/products', page)).toBe(
      '/api/orders/products?locale=en',
    );
  });

  it('keeps the query and hash the call already has', () => {
    expect(withPageLocale('/api/search/products?q=pipe#top', page)).toBe(
      '/api/search/products?q=pipe&locale=en#top',
    );
  });

  it('adds them to an absolute URL of the same site, and to a URL object', () => {
    expect(withPageLocale('https://shop.test/api/cart', page)).toBe(
      'https://shop.test/api/cart?locale=en',
    );
    const url = withPageLocale(new URL('https://shop.test/api/cart'), page);
    expect(String(url)).toBe('https://shop.test/api/cart?locale=en');
  });

  it.each([
    ['another site', 'https://other.test/api/cart'],
    ['a page path', '/se/en/portal'],
    ['an asset', '/_nuxt/entry.js'],
    ['a path that only starts like the api', '/apis/cart'],
    ['a call that names its locale', '/api/products/by-ids?ids=1&locale=sv'],
  ])('leaves %s as it is', (_case, input) => {
    expect(withPageLocale(input, page)).toBe(input);
  });

  it('adds it to a call that names only its market, which it leaves alone', () => {
    expect(withPageLocale('/api/products/by-ids?ids=1&market=no', page)).toBe(
      '/api/products/by-ids?ids=1&market=no&locale=en',
    );
  });

  it('leaves a call as it is when the page has no market and locale in its URL', () => {
    expect(withPageLocale('/api/cart', { ...page, pathname: '/' })).toBe(
      '/api/cart',
    );
  });

  it('passes a Request object through untouched', () => {
    const request = new Request('https://shop.test/api/cart');
    expect(withPageLocale(request, page)).toBe(request);
  });
});

describe('withPageLocale and the market id of the page', () => {
  const dkPage = {
    ...page,
    pathname: '/dk/en/',
    market: { id: 'DK|DKK', alias: 'dk' },
  };

  it('adds the market id next to the locale', () => {
    expect(withPageLocale('/api/cart', dkPage)).toBe(
      '/api/cart?locale=en&market=DK%7CDKK',
    );
  });

  it('keeps a market the call names itself', () => {
    expect(withPageLocale('/api/cart?market=DK%7CEUR', dkPage)).toBe(
      '/api/cart?market=DK%7CEUR&locale=en',
    );
  });

  it('keeps a locale the call names itself, and still adds the market', () => {
    expect(withPageLocale('/api/cart?locale=sv', dkPage)).toBe(
      '/api/cart?locale=sv&market=DK%7CDKK',
    );
  });

  it('adds no market while the market id is unknown', () => {
    expect(withPageLocale('/api/cart', { ...dkPage, market: null })).toBe(
      '/api/cart?locale=en',
    );
  });

  it('returns a call that names both as the very same value', () => {
    const url = new URL('https://shop.test/api/cart?locale=sv&market=DK%7CEUR');

    expect(withPageLocale(url, dkPage)).toBe(url);
  });

  it("adds the URL's alias when the market id was resolved for another alias", () => {
    expect(
      withPageLocale('/api/cart', { ...dkPage, pathname: '/de/en/' }),
    ).toBe('/api/cart?locale=en&market=de');
  });

  it('adds nothing on a page without a prefix', () => {
    expect(withPageLocale('/api/cart', { ...dkPage, pathname: '/' })).toBe(
      '/api/cart',
    );
  });
});

describe('sendPageLocaleWithFetch', () => {
  it("sends every fetch through with the current page's locale, its options untouched", async () => {
    const original = vi.fn(async () => new Response('ok'));
    const target = { fetch: original as typeof fetch };
    let current = page;
    sendPageLocaleWithFetch(target, () => current);
    const init = { method: 'POST', body: '{}' };

    await target.fetch('/api/checkout/token', init);
    current = { ...page, pathname: '/se/sv/cart' };
    await target.fetch('/api/cart');

    expect(original.mock.calls).toEqual([
      ['/api/checkout/token?locale=en', init],
      ['/api/cart?locale=sv', undefined],
    ]);
  });
});

describe('withPageIdentity', () => {
  const ORIGIN = 'https://shop.test';
  const identity = () => 'p.c';
  const headerOf = (init: RequestInit | undefined) =>
    new Headers(init?.headers).get('x-portal-identity');

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'post'])(
    'sends the identity with a %s to our own /api/',
    (method) => {
      expect(
        headerOf(
          withPageIdentity('/api/cart/items', { method }, identity, ORIGIN),
        ),
      ).toBe('p.c');
    },
  );

  it('sends it with a write given as a URL', () => {
    expect(
      headerOf(
        withPageIdentity(
          new URL(`${ORIGIN}/api/cart/items`),
          { method: 'POST' },
          identity,
          ORIGIN,
        ),
      ),
    ).toBe('p.c');
  });

  it('sends it with the identity check, a GET', () => {
    expect(
      headerOf(
        withPageIdentity(
          '/api/auth/identity?locale=sv',
          undefined,
          identity,
          ORIGIN,
        ),
      ),
    ).toBe('p.c');
  });

  it.each([
    ['a GET', '/api/cart', { method: 'GET' }],
    ['a call without options', '/api/cart', undefined],
    ['another site', 'https://other.test/api/cart', { method: 'POST' }],
    ['a page path', '/se/sv/cart', { method: 'POST' }],
  ])('leaves %s as it is', (_label, input, init) => {
    expect(withPageIdentity(input, init, identity, ORIGIN)).toBe(init);
  });

  it.each(['HEAD', 'OPTIONS'])('leaves a %s as it is', (method) => {
    const init = { method };
    expect(withPageIdentity('/api/cart', init, identity, ORIGIN)).toBe(init);
  });

  it('leaves the call as it is while the identity is unknown', () => {
    const init = { method: 'POST' };
    expect(withPageIdentity('/api/cart/items', init, () => null, ORIGIN)).toBe(
      init,
    );
  });

  it('keeps the headers and options the call already has', () => {
    const init = {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json' },
    };
    const sent = withPageIdentity('/api/cart/items', init, identity, ORIGIN)!;
    expect(sent.body).toBe('{}');
    expect(new Headers(sent.headers).get('content-type')).toBe(
      'application/json',
    );
    expect(headerOf(sent)).toBe('p.c');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('passes a Request object through untouched', () => {
    const request = new Request(`${ORIGIN}/api/cart/items`, { method: 'POST' });
    const init = undefined;
    expect(withPageIdentity(request, init, identity, ORIGIN)).toBe(init);
  });
});

describe('withPageIdentity and a Request object', () => {
  it('leaves a Request with write options as it is', () => {
    const request = new Request('https://shop.test/api/cart/items');
    const init = { method: 'POST' };
    expect(
      withPageIdentity(request, init, () => 'p.c', 'https://shop.test'),
    ).toBe(init);
  });
});

describe('sendPageLocaleWithFetch with the page identity', () => {
  it('sends the locale and the identity together', async () => {
    const original = vi.fn(async () => new Response('ok'));
    const target = { fetch: original as typeof fetch };
    sendPageLocaleWithFetch(
      target,
      () => page,
      () => 'p.c',
    );

    await target.fetch('/api/cart/items', { method: 'POST' });

    const [input, init] = original.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(input).toBe('/api/cart/items?locale=en');
    expect(new Headers(init.headers).get('x-portal-identity')).toBe('p.c');
  });
});
