import { describe, it, expect, vi, beforeEach } from 'vitest';
import { computed } from 'vue';
import type { RouteLocationNormalized } from 'vue-router';

import guestMiddleware from '../../app/middleware/guest';

let mockIsAuthenticated = false;
let mockIsInitialized = true;
let mockLocaleCookie: string | null = 'en';
let mockMarketCookie: string | null = 'se';
let mockTenantLocale: string | undefined = undefined;
let mockTenantMarket: string | undefined = undefined;
const mockFetchUser = vi.fn();

vi.mock('~/composables/useTenant', () => ({
  useTenant: () => ({
    tenant: computed(() =>
      mockTenantLocale || mockTenantMarket
        ? { locale: mockTenantLocale, market: mockTenantMarket }
        : null,
    ),
  }),
}));

vi.mock('~/stores/auth', () => ({
  useAuthStore: () => ({
    get isAuthenticated() {
      return mockIsAuthenticated;
    },
    get isInitialized() {
      return mockIsInitialized;
    },
    fetchUser: mockFetchUser,
  }),
}));

const mockNavigateTo = vi.fn((to: string) => to);

vi.mock('#app/composables/router', () => ({
  navigateTo: (to: string) => mockNavigateTo(to),
  defineNuxtRouteMiddleware: (fn: (to: RouteLocationNormalized) => unknown) =>
    fn,
}));

vi.mock('#app/composables/cookie', () => ({
  useCookie: (name: string) => ({
    value:
      name === 'market'
        ? mockMarketCookie
        : name === 'locale'
          ? mockLocaleCookie
          : null,
  }),
}));

function createRoute(
  overrides: Partial<RouteLocationNormalized> = {},
): RouteLocationNormalized {
  return {
    path: '/login',
    name: 'login',
    params: {},
    query: {},
    hash: '',
    fullPath: '/login',
    matched: [],
    redirectedFrom: undefined,
    meta: {},
    ...overrides,
  };
}

// The middleware is typed as Nuxt's RouteMiddleware, which takes (to, from).
// Only `to` is read, so `from` mirrors it.
const run = (to: RouteLocationNormalized) => guestMiddleware(to, to);

describe('guest middleware', () => {
  beforeEach(() => {
    mockIsAuthenticated = false;
    mockIsInitialized = true;
    mockLocaleCookie = 'en';
    mockMarketCookie = 'se';
    mockTenantLocale = undefined;
    mockTenantMarket = undefined;
    mockFetchUser.mockReset();
    mockNavigateTo.mockClear();
  });

  it('allows unauthenticated users through', async () => {
    const result = await run(createRoute());
    expect(result).toBeUndefined();
  });

  it('redirects authenticated users to locale-prefixed home', async () => {
    mockIsAuthenticated = true;
    const result = await run(createRoute());
    expect(result).toBe('/se/en/');
  });

  it('redirects authenticated users to redirect query param when it has locale prefix', async () => {
    mockIsAuthenticated = true;
    const result = await run(
      createRoute({
        fullPath: '/login?redirect=/se/en/portal',
        query: { redirect: '/se/en/portal' },
      }),
    );
    expect(result).toBe('/se/en/portal');
  });

  it('falls back to the tenant config default locale when the cookie is absent', async () => {
    mockIsAuthenticated = true;
    mockLocaleCookie = null;
    mockTenantLocale = 'nb-NO';
    const result = await run(createRoute());
    expect(result).toBe('/se/nb/');
  });

  it('falls back to "sv" when both the cookie and the config default are absent', async () => {
    mockIsAuthenticated = true;
    mockLocaleCookie = null;
    mockTenantLocale = undefined;
    const result = await run(createRoute());
    expect(result).toBe('/se/sv/');
  });

  it('falls back to the tenant config default market when the cookie is absent', async () => {
    mockIsAuthenticated = true;
    mockMarketCookie = null;
    mockTenantMarket = 'dk';
    const result = await run(createRoute());
    expect(result).toBe('/dk/en/');
  });

  it('falls back to "se" when both the market cookie and the config default are absent', async () => {
    mockIsAuthenticated = true;
    mockMarketCookie = null;
    mockTenantMarket = undefined;
    const result = await run(createRoute());
    expect(result).toBe('/se/en/');
  });

  it('prefers the market cookie over the tenant config default market', async () => {
    mockIsAuthenticated = true;
    mockMarketCookie = 'no';
    mockTenantMarket = 'dk';
    const result = await run(createRoute());
    expect(result).toBe('/no/en/');
  });

  it('takes the locale from the URL, not the cookie, when they disagree', async () => {
    mockIsAuthenticated = true;
    mockLocaleCookie = 'sv';
    const result = await run(
      createRoute({
        path: '/se/nb/login',
        fullPath: '/se/nb/login',
        params: { market: 'se', locale: 'nb' },
      }),
    );
    expect(result).toBe('/se/nb/');
  });

  it('keeps the URL language on a cookieless deep link', async () => {
    mockIsAuthenticated = true;
    mockLocaleCookie = null;
    mockMarketCookie = null;
    mockTenantLocale = undefined;
    mockTenantMarket = undefined;
    const result = await run(
      createRoute({
        path: '/se/nb/login',
        fullPath: '/se/nb/login',
        params: { market: 'se', locale: 'nb' },
      }),
    );
    expect(result).toBe('/se/nb/');
  });

  it('recovers the pair from the path when the route carries no params', async () => {
    mockIsAuthenticated = true;
    mockLocaleCookie = null;
    mockMarketCookie = null;
    const result = await run(
      createRoute({ path: '/fi/da/login', fullPath: '/fi/da/login' }),
    );
    expect(result).toBe('/fi/da/');
  });

  it('honours a redirect query already on the URL market', async () => {
    // The market used for the prefix-match check comes from the same
    // resolution, so a URL-derived market keeps a matching redirect intact.
    mockIsAuthenticated = true;
    mockLocaleCookie = null;
    mockMarketCookie = null;
    const result = await run(
      createRoute({
        path: '/fi/da/login',
        fullPath: '/fi/da/login?redirect=/fi/da/portal',
        query: { redirect: '/fi/da/portal' },
        params: { market: 'fi', locale: 'da' },
      }),
    );
    expect(result).toBe('/fi/da/portal');
  });

  it('calls fetchUser when not initialized', async () => {
    mockIsInitialized = false;
    await run(createRoute());
    expect(mockFetchUser).toHaveBeenCalledOnce();
  });

  it('does not call fetchUser when already initialized', async () => {
    mockIsInitialized = true;
    await run(createRoute());
    expect(mockFetchUser).not.toHaveBeenCalled();
  });

  it.each([
    '/se/en/sales-rep/open?company=3&to=/se/en/portal',
    '/se/en/portal/orders?a=1#frag',
    '/se/en/search?f=1&f=2',
  ])(
    'hands %s to the router whole, query and hash included',
    async (redirect) => {
      mockIsAuthenticated = true;
      const result = await run(createRoute({ query: { redirect } }));
      expect(result).toBe(redirect);
    },
  );

  it('blocks open redirect to external URLs', async () => {
    mockIsAuthenticated = true;
    const result = await run(
      createRoute({ query: { redirect: '//evil.com' } }),
    );
    expect(result).toBe('/se/en/');
  });

  it('blocks open redirect with protocol', async () => {
    mockIsAuthenticated = true;
    const result = await run(
      createRoute({ query: { redirect: 'https://evil.com' } }),
    );
    expect(result).toBe('/se/en/');
  });
});
