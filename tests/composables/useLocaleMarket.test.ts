import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref, computed } from 'vue';

// Mock dependencies
const mockSetLocale = vi.fn();
const mockNavigateTo = vi.fn();
const mockMarketCookieValue = ref<string | null>('se');
const mockMarketIdCookie = ref<string | null>(null);
const mockMarketIdState = ref<{ id: string; alias: string } | null>(null);
const cookieOptions: Record<string, unknown> = {};
const cookieFor = (name: string, options?: unknown) => {
  cookieOptions[name] = options;
  return name === 'market-id' ? mockMarketIdCookie : mockMarketCookieValue;
};
const stateFor = (key: string, init?: () => unknown) =>
  key === 'market-id' ? mockMarketIdState : ref(init?.());
const mockLocaleRef = ref('sv');
const mockRouteFullPath = ref('/se/sv/foder');
const mockRouteName = ref<string>('slug');
const mockRouteParams = ref<Record<string, unknown>>({});
const mockTenantMarket = ref('se');
const mockAvailableLocales = ref<string[]>(['sv', 'en']);
const mockAvailableMarkets = ref<string[]>(['se', 'no', 'dk']);

// Mock vue-i18n (Nuxt auto-imports useI18n from here)
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale: mockLocaleRef,
    setLocale: mockSetLocale,
  }),
}));

// Mock useTenant composable
vi.mock('~/composables/useTenant', () => ({
  useTenant: () => ({
    market: computed(() => mockTenantMarket.value),
    availableLocales: computed(() => mockAvailableLocales.value),
    availableMarkets: computed(() => mockAvailableMarkets.value),
  }),
}));

// Mock Nuxt router composables
vi.mock('#app/composables/router', () => ({
  useRoute: () => ({
    fullPath: mockRouteFullPath.value,
    path: mockRouteFullPath.value.split('?')[0],
    params: mockRouteParams.value,
    name: mockRouteName.value,
  }),
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
  abortNavigation: vi.fn(),
  addRouteMiddleware: vi.fn(),
  defineNuxtRouteMiddleware: vi.fn(),
  setPageLayout: vi.fn(),
  useRouter: vi.fn(),
}));

// Mock Nuxt cookie composable
vi.mock('#app/composables/cookie', () => ({
  useCookie: (name: string, options?: unknown) => cookieFor(name, options),
}));
vi.mock('#app/composables/state', () => ({
  useState: (key: string, init?: () => unknown) => stateFor(key, init),
}));

vi.mock('#shared/constants/storage', () => ({
  COOKIE_NAMES: {
    MARKET: 'market',
    MARKET_ID: 'market-id',
    LOCALE: 'locale',
  },
}));

// Stub Nuxt auto-imports as globals
vi.stubGlobal('navigateTo', mockNavigateTo);
vi.stubGlobal('computed', computed);
vi.stubGlobal('useRoute', () => ({
  fullPath: mockRouteFullPath.value,
  name: mockRouteName.value,
}));
vi.stubGlobal('useCookie', cookieFor);
vi.stubGlobal('useState', stateFor);
vi.stubGlobal('useI18n', () => ({
  locale: mockLocaleRef,
  setLocale: mockSetLocale,
}));
vi.stubGlobal('useTenant', () => ({
  market: computed(() => mockTenantMarket.value),
  availableLocales: computed(() => mockAvailableLocales.value),
  availableMarkets: computed(() => mockAvailableMarkets.value),
}));

describe('useLocaleMarket', () => {
  let useLocaleMarket: typeof import('../../app/composables/useLocaleMarket').useLocaleMarket;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();

    // Reset refs
    mockMarketCookieValue.value = 'se';
    mockMarketIdCookie.value = null;
    mockMarketIdState.value = null;
    mockLocaleRef.value = 'sv';
    mockRouteFullPath.value = '/se/sv/foder';
    mockRouteName.value = 'slug';
    mockRouteParams.value = {};
    mockTenantMarket.value = 'se';
    mockAvailableLocales.value = ['sv', 'en'];
    mockAvailableMarkets.value = ['se', 'no', 'dk'];

    // Re-stub globals after resetModules
    vi.stubGlobal('navigateTo', mockNavigateTo);
    vi.stubGlobal('computed', computed);
    vi.stubGlobal('useRoute', () => ({
      fullPath: mockRouteFullPath.value,
      path: mockRouteFullPath.value.split('?')[0],
      params: mockRouteParams.value,
      name: mockRouteName.value,
    }));
    vi.stubGlobal('useCookie', cookieFor);
    vi.stubGlobal('useState', stateFor);
    vi.stubGlobal('useI18n', () => ({
      locale: mockLocaleRef,
      setLocale: mockSetLocale,
    }));
    vi.stubGlobal('useTenant', () => ({
      market: computed(() => mockTenantMarket.value),
      availableLocales: computed(() => mockAvailableLocales.value),
      availableMarkets: computed(() => mockAvailableMarkets.value),
    }));

    const mod = await import('../../app/composables/useLocaleMarket');
    useLocaleMarket = mod.useLocaleMarket;
  });

  describe('localePath', () => {
    it('should prefix path with /{market}/{locale}', () => {
      const { localePath } = useLocaleMarket();
      expect(localePath('/foder')).toBe('/se/sv/foder');
    });

    it('should handle root path with trailing slash', () => {
      const { localePath } = useLocaleMarket();
      expect(localePath('/')).toBe('/se/sv/');
    });

    it('should handle nested paths', () => {
      const { localePath } = useLocaleMarket();
      expect(localePath('/p/category/product')).toBe(
        '/se/sv/p/category/product',
      );
    });

    it('should add leading slash if missing', () => {
      const { localePath } = useLocaleMarket();
      expect(localePath('contact')).toBe('/se/sv/contact');
    });

    // B13 regression — paths with UUIDs (hyphen-rich) must get a correct prefix
    it('should prefix paths whose later segments contain UUIDs', () => {
      const { localePath } = useLocaleMarket();
      expect(
        localePath('/portal/quotations/de305d54-75b4-431b-adb2-eb6b9e546014'),
      ).toBe('/se/sv/portal/quotations/de305d54-75b4-431b-adb2-eb6b9e546014');
    });

    it('should be idempotent — calling on an already-prefixed UUID path is a no-op', () => {
      const { localePath } = useLocaleMarket();
      const already =
        '/se/sv/portal/quotations/de305d54-75b4-431b-adb2-eb6b9e546014';
      expect(localePath(already)).toBe(already);
    });
  });

  describe('getCleanPath', () => {
    it('should strip market/locale prefix from current path', () => {
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/foder');
    });

    it('should return / when path is just market/locale', () => {
      mockRouteFullPath.value = '/se/sv';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/');
    });

    it('should return full path when no prefix present', () => {
      mockRouteFullPath.value = '/contact';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/contact');
    });

    it('should handle deeply nested paths', () => {
      mockRouteFullPath.value = '/no/en/p/category/product-name';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/p/category/product-name');
    });

    it('should not strip prefix when second segment is not a valid locale', () => {
      mockRouteFullPath.value = '/se/xx/some-page';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/se/xx/some-page');
    });

    it('should not strip prefix when first segment is not a valid market', () => {
      // 'xx' matches /^[a-z]{2}$/ but is not in validMarkets (['se', 'no', 'dk'])
      mockRouteFullPath.value = '/xx/sv/some-page';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/xx/sv/some-page');
    });

    it('should strip prefix and preserve query string', () => {
      mockRouteFullPath.value = '/se/sv/search?q=boots&color=red';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/search?q=boots&color=red');
    });

    it('should fall back to regex-only check when validMarkets Set is empty (race condition)', () => {
      // Simulate tenant config not yet loaded — both Sets are empty
      mockAvailableLocales.value = [];
      mockAvailableMarkets.value = [];
      // With regex-only fallback, /^[a-z]{2}$/ matches 'se' and 'sv', so prefix is stripped
      mockRouteFullPath.value = '/se/sv/foder';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/foder');
    });

    it('should handle query-string-only path when no prefix present', () => {
      mockRouteFullPath.value = '/contact?ref=nav';
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/contact?ref=nav');
    });
  });

  describe('currentMarket', () => {
    it('should prefer the route market over a disagreeing cookie', () => {
      // A stale cookie must not decide the market SSR fetches under; the
      // hydrating client derives it from the same route.
      mockRouteFullPath.value = '/no/sv/c/kategori';
      mockMarketCookieValue.value = 'se';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('no');
    });

    it('should prefer the market param over the path', () => {
      mockRouteParams.value = { market: 'dk', locale: 'sv' };
      mockRouteFullPath.value = '/no/sv/c/kategori';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('dk');
    });

    it('should fall back to the cookie when the tenant does not list the route market', () => {
      mockRouteFullPath.value = '/de/sv/c/kategori';
      mockMarketCookieValue.value = 'no';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('no');
    });

    it('should accept a two-letter route market while the tenant markets are not loaded', () => {
      mockAvailableMarkets.value = [];
      mockRouteFullPath.value = '/de/sv/c/kategori';
      mockMarketCookieValue.value = 'se';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('de');
    });

    it('should return market from cookie on an unprefixed route', () => {
      mockRouteFullPath.value = '/contact';
      mockMarketCookieValue.value = 'no';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('no');
    });

    it('should fall back to the tenant default market when no cookie', () => {
      // 'dk', not 'se', so this actually discriminates from the last resort.
      mockRouteFullPath.value = '/contact';
      mockMarketCookieValue.value = null;
      mockTenantMarket.value = 'dk';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('dk');
    });

    it('should prefer the cookie over the tenant default market', () => {
      mockRouteFullPath.value = '/contact';
      mockMarketCookieValue.value = 'no';
      mockTenantMarket.value = 'dk';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('no');
    });

    it('should fall back to "se" when both cookie and tenant empty', () => {
      mockRouteFullPath.value = '/contact';
      mockMarketCookieValue.value = null;
      mockTenantMarket.value = '';
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('se');
    });
  });

  describe('localeQuery', () => {
    it('should carry the route market, not a stale cookie', () => {
      mockRouteFullPath.value = '/no/sv/c/kategori';
      mockMarketCookieValue.value = 'se';
      const { localeQuery } = useLocaleMarket();
      expect(localeQuery.value).toEqual({ locale: 'sv', market: 'no' });
    });
  });

  describe('currentLocale', () => {
    it('should return locale from i18n', () => {
      const { currentLocale } = useLocaleMarket();
      expect(currentLocale.value).toBe('sv');
    });

    it('should reflect i18n locale changes', () => {
      const { currentLocale } = useLocaleMarket();
      mockLocaleRef.value = 'en';
      expect(currentLocale.value).toBe('en');
    });
  });

  describe('switchLocale', () => {
    it('preserves the alias on dynamic routes so the destination page can self-correct via canonicalUrl', async () => {
      mockRouteFullPath.value = '/se/sv/p/wood-screw-stainless-steel-10-mm-se';
      const { switchLocale } = useLocaleMarket();
      await switchLocale('en');

      expect(mockNavigateTo).toHaveBeenCalledWith(
        '/se/en/p/wood-screw-stainless-steel-10-mm-se',
        { external: true },
      );
    });

    it('preserves the alias on category routes', async () => {
      mockRouteFullPath.value = '/se/sv/l/kategori-1';
      const { switchLocale } = useLocaleMarket();
      await switchLocale('en');

      expect(mockNavigateTo).toHaveBeenCalledWith('/se/en/l/kategori-1', {
        external: true,
      });
    });

    it('keeps query strings when switching on a dynamic route', async () => {
      mockRouteFullPath.value = '/se/sv/l/kategori-1?page=2';
      const { switchLocale } = useLocaleMarket();
      await switchLocale('en');

      expect(mockNavigateTo).toHaveBeenCalledWith(
        '/se/en/l/kategori-1?page=2',
        { external: true },
      );
    });

    it('should not switch to a locale not in tenant available locales', async () => {
      const { switchLocale } = useLocaleMarket();
      await switchLocale('xx');

      expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it('should not switch to a locale removed from tenant config', async () => {
      mockAvailableLocales.value = ['sv'];
      const { switchLocale } = useLocaleMarket();
      await switchLocale('en');

      expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it('should handle switching from root path', async () => {
      mockRouteFullPath.value = '/se/sv';
      const { switchLocale } = useLocaleMarket();
      await switchLocale('en');

      expect(mockNavigateTo).toHaveBeenCalledWith('/se/en/', {
        external: true,
      });
    });
  });

  describe('the market id', () => {
    it('carries the market id the page was rendered for', () => {
      mockRouteFullPath.value = '/dk/sv/c/kategori';
      mockMarketIdState.value = { id: 'DK|DKK', alias: 'dk' };
      const { localeQuery, currentMarketId } = useLocaleMarket();
      expect(currentMarketId.value).toBe('DK|DKK');
      expect(localeQuery.value).toEqual({ locale: 'sv', market: 'DK|DKK' });
    });

    // The page was rendered on `se`; a client navigation moved to `/dk/`.
    it('carries the alias, not a market id resolved for another alias', () => {
      mockRouteFullPath.value = '/dk/sv/c/kategori';
      mockMarketIdState.value = { id: 'SE|SEK', alias: 'se' };
      const { localeQuery, currentMarketId } = useLocaleMarket();
      expect(currentMarketId.value).toBeNull();
      expect(localeQuery.value).toEqual({ locale: 'sv', market: 'dk' });
    });

    it('carries the alias while the market id is unknown', () => {
      mockRouteFullPath.value = '/dk/sv/c/kategori';
      const { localeQuery } = useLocaleMarket();
      expect(localeQuery.value).toEqual({ locale: 'sv', market: 'dk' });
    });

    it('remembers the chosen market id before the reload', async () => {
      const { switchMarket } = useLocaleMarket();
      await switchMarket('dk', 'DK|DKK');

      expect(mockMarketIdCookie.value).toBe('DK|DKK');
      expect(mockNavigateTo).toHaveBeenCalledWith('/dk/sv/', {
        external: true,
      });
    });

    // Two markets share `se`; the page reloads on the same alias.
    it('switches between markets of one alias', async () => {
      mockRouteFullPath.value = '/se/sv/cart';
      mockRouteName.value = 'cart';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('se', 'SE|EUR');

      expect(mockMarketIdCookie.value).toBe('SE|EUR');
      expect(mockNavigateTo).toHaveBeenCalledWith('/se/sv/cart', {
        external: true,
      });
    });

    it('keeps the market id for a year, sent on top-level navigation', () => {
      useLocaleMarket();

      expect(cookieOptions['market-id']).toEqual({
        maxAge: 365 * 24 * 60 * 60,
        sameSite: 'lax',
      });
    });

    it('leaves the market-id cookie alone without an id', async () => {
      mockMarketIdCookie.value = 'SE|SEK';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('dk');

      expect(mockMarketIdCookie.value).toBe('SE|SEK');
    });
  });

  describe('switchMarket', () => {
    it('should navigate to home on dynamic route when switching market', async () => {
      const { switchMarket } = useLocaleMarket();
      await switchMarket('no');

      // Cookie set by middleware on new page, not here
      expect(mockNavigateTo).toHaveBeenCalledWith('/no/sv/', {
        external: true,
      });
    });

    it('should not switch to a market not in tenant available markets', async () => {
      const { switchMarket } = useLocaleMarket();
      await switchMarket('fi');

      expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it('should not switch to an invalid market code', async () => {
      const { switchMarket } = useLocaleMarket();
      await switchMarket('invalid');

      expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it('should handle switching from root path', async () => {
      mockRouteFullPath.value = '/se/sv';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('dk');

      expect(mockNavigateTo).toHaveBeenCalledWith('/dk/sv/', {
        external: true,
      });
    });

    it('should allow switching to any tenant-configured market', async () => {
      const { switchMarket } = useLocaleMarket();
      await switchMarket('dk');

      expect(mockNavigateTo).toHaveBeenCalledWith('/dk/sv/', {
        external: true,
      });
    });

    it('CMS page route (name base slug) drops to home on market switch', async () => {
      // CMS pages render via the [...slug].vue catch-all; route name base is 'slug'
      mockRouteName.value = 'slug';
      mockRouteFullPath.value = '/se/sv/kontakt';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('no');

      expect(mockNavigateTo).toHaveBeenCalledWith('/no/sv/', {
        external: true,
      });
    });

    it('route with name base contact is NOT treated as static and drops to home on market switch', async () => {
      // 'contact' and 'apply-for-account' were removed from staticRoutes;
      // any route named 'contact' must now be treated as dynamic
      mockRouteName.value = 'contact';
      mockRouteFullPath.value = '/se/sv/contact';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('no');

      expect(mockNavigateTo).toHaveBeenCalledWith('/no/sv/', {
        external: true,
      });
    });

    it('cart route (genuinely static) carries its clean path on market switch', async () => {
      mockRouteName.value = 'cart';
      mockRouteFullPath.value = '/se/sv/cart';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('no');

      expect(mockNavigateTo).toHaveBeenCalledWith('/no/sv/cart', {
        external: true,
      });
    });

    it('checkout route (genuinely static) carries its clean path on market switch', async () => {
      mockRouteName.value = 'checkout';
      mockRouteFullPath.value = '/se/sv/checkout';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('no');

      expect(mockNavigateTo).toHaveBeenCalledWith('/no/sv/checkout', {
        external: true,
      });
    });

    it('portal-orders route (genuinely static) carries its clean path on market switch', async () => {
      mockRouteName.value = 'portal-orders';
      mockRouteFullPath.value = '/se/sv/portal/orders';
      const { switchMarket } = useLocaleMarket();
      await switchMarket('no');

      expect(mockNavigateTo).toHaveBeenCalledWith('/no/sv/portal/orders', {
        external: true,
      });
    });
  });

  describe('validLocales and validMarkets', () => {
    it('should expose valid locales from tenant config', () => {
      const { validLocales } = useLocaleMarket();
      expect(validLocales.value).toEqual(new Set(['sv', 'en']));
    });

    it('should expose valid markets from tenant config', () => {
      const { validMarkets } = useLocaleMarket();
      expect(validMarkets.value).toEqual(new Set(['se', 'no', 'dk']));
    });

    it('should yield an empty set when tenant has empty locales', () => {
      // No hardcoded fallback — hreflang must never advertise locales the
      // tenant does not actually have.
      mockAvailableLocales.value = [];
      const { validLocales } = useLocaleMarket();
      expect(validLocales.value).toEqual(new Set());
    });

    it('should yield an empty set when tenant has empty markets', () => {
      // Mirrors validLocales — no hardcoded fallback set.
      mockAvailableMarkets.value = [];
      const { validMarkets } = useLocaleMarket();
      expect(validMarkets.value).toEqual(new Set());
    });
  });

  describe('with a country-currency market', () => {
    beforeEach(() => {
      mockAvailableMarkets.value = ['dk', 'dk-eur'];
      mockMarketCookieValue.value = 'dk';
      mockRouteFullPath.value = '/dk-eur/sv/c/kategori';
    });

    it('takes the market from the route, not the cookie', () => {
      const { currentMarket } = useLocaleMarket();
      expect(currentMarket.value).toBe('dk-eur');
    });

    it('prefixes links with it', () => {
      const { localePath } = useLocaleMarket();
      expect(localePath('/c/x')).toBe('/dk-eur/sv/c/x');
    });

    it('keeps an already prefixed link', () => {
      const { localePath } = useLocaleMarket();
      expect(localePath('/dk-eur/en/c/x')).toBe('/dk-eur/en/c/x');
    });

    // `om-oss` has the country-currency shape but is not a listed market.
    it('prefixes a path whose first segment only looks like a market', () => {
      const { localePath } = useLocaleMarket();
      expect(localePath('/om-oss/en')).toBe('/dk-eur/sv/om-oss/en');
    });

    it('keeps it when switching language', async () => {
      const { switchLocale } = useLocaleMarket();
      await switchLocale('en');
      expect(mockNavigateTo).toHaveBeenCalledWith('/dk-eur/en/c/kategori', {
        external: true,
      });
    });

    it('strips it before the tenant markets have loaded', () => {
      mockAvailableMarkets.value = [];
      mockAvailableLocales.value = [];
      const { getCleanPath } = useLocaleMarket();
      expect(getCleanPath()).toBe('/c/kategori');
    });
  });
});
