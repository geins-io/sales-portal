import { COOKIE_NAMES } from '#shared/constants/storage';
import {
  hasLocaleMarketPrefix,
  isMarketSegment,
} from '#shared/utils/locale-market';
import { routeLocaleMarket } from '~/utils/locale-prefix';
import type { PageMarket } from '~/utils/page-locale-fetch';

/**
 * Composable for URL-based locale and market routing.
 *
 * Provides reactive access to the current market/locale and helpers
 * for building locale-prefixed paths and switching locale/market.
 *
 * Validates locales and markets against the tenant config via useTenant().
 * The server middleware (server/middleware/locale-market.ts) handles
 * incoming URL parsing, validation, and cookie sync.
 */
export function useLocaleMarket() {
  const { locale: i18nLocale } = useI18n();
  const {
    market: tenantMarket,
    availableLocales: tenantAvailableLocales,
    availableMarkets: tenantAvailableMarkets,
  } = useTenant();
  const route = useRoute();

  const marketCookie = useCookie(COOKIE_NAMES.MARKET, {
    maxAge: 365 * 24 * 60 * 60,
  });
  const marketIdCookie = useCookie<string | null>(COOKIE_NAMES.MARKET_ID, {
    maxAge: 365 * 24 * 60 * 60,
    sameSite: 'lax',
  });

  /**
   * The market id the server rendered the page for (`DK|DKK`), with the alias
   * it was resolved for: the URL's alias resolved with `market-id`, narrowed to
   * a signed-in buyer's markets. Seeded during SSR and hydrated, never read
   * from the `market-id` cookie, which on the server still holds the request's
   * old value.
   */
  const pageMarket = useState<PageMarket | null>('market-id', () => {
    if (!import.meta.server) return null;
    const context = useRequestEvent()?.context as
      | { resolvedLocaleMarket?: { market: string; marketId?: string } }
      | undefined;
    const resolved = context?.resolvedLocaleMarket;
    return resolved?.marketId
      ? { id: resolved.marketId, alias: resolved.market }
      : null;
  });

  /**
   * Set of valid locale short codes from tenant config. No hardcoded
   * fallback: an empty tenant config yields an empty Set (consumers like
   * getCleanPath fall back to a regex check, and useSeoLinks must not emit
   * hreflang alternates for locales the tenant does not have).
   */
  const validLocales = computed(() => {
    const locales = tenantAvailableLocales.value;
    return new Set(Array.isArray(locales) ? locales : []);
  });

  /**
   * Set of valid market codes from tenant config. No hardcoded fallback:
   * an empty tenant config yields an empty Set, matching validLocales above
   * (getCleanPath falls back to a regex check, and nothing should advertise
   * a market the tenant does not have).
   */
  const validMarkets = computed(() => {
    const markets = tenantAvailableMarkets.value;
    return new Set(Array.isArray(markets) ? markets : []);
  });

  /**
   * Current market code: the route's market when the tenant serves it, else
   * the cookie, else the tenant default.
   *
   * The route comes first because SSR and the client must agree on it. On the
   * server `useCookie` reads the REQUEST header, so a first visit to `/de/...`
   * (no cookie, or a stale `market=se`) would fetch under the tenant default
   * while the hydrating client, holding the `market=de` the response just set,
   * asks for `de`. The `localeQuery` keys then miss the payload and the page's
   * content load comes back empty.
   *
   * Route middleware must read the market from `to`, not from this: in a
   * middleware `useRoute()` can still hold the route being left.
   */
  const currentMarket = computed(() => {
    const routeMarket = routeLocaleMarket(route)?.market;
    if (
      routeMarket &&
      (validMarkets.value.size === 0 || validMarkets.value.has(routeMarket))
    ) {
      return routeMarket;
    }
    return marketCookie.value || tenantMarket.value || 'se';
  });

  /**
   * The page's market id while the route is on the alias it was resolved
   * for; null after a client navigation to another alias (the alias then
   * stands in, and the server resolves it) or when none was resolved.
   */
  const currentMarketId = computed(() =>
    pageMarket.value?.alias === currentMarket.value
      ? pageMarket.value.id
      : null,
  );

  /** Current locale code (from i18n state). */
  const currentLocale = computed(() => i18nLocale.value);

  /**
   * Build a locale/market-prefixed path.
   *
   * @param path - The path to prefix (e.g., '/foder', '/contact')
   * @returns The prefixed path (e.g., '/se/sv/foder')
   */
  function localePath(path: string): string {
    // Skip external URLs and protocol-relative URLs
    if (
      path.startsWith('http://') ||
      path.startsWith('https://') ||
      path.startsWith('//')
    ) {
      return path;
    }

    // Skip anchor-only and empty paths
    if (
      !path ||
      path.startsWith('#') ||
      path.startsWith('mailto:') ||
      path.startsWith('tel:')
    ) {
      return path;
    }

    const market = currentMarket.value;
    const locale = currentLocale.value;

    // Ensure path starts with /
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;

    // Skip if already prefixed with a valid locale/market pair
    if (hasLocaleMarketPrefix(normalizedPath, [...validMarkets.value])) {
      return normalizedPath;
    }

    // For root, return with trailing slash
    if (normalizedPath === '/') {
      return `/${market}/${locale}/`;
    }

    return `/${market}/${locale}${normalizedPath}`;
  }

  /**
   * Get the current page path WITHOUT the locale/market prefix.
   * Useful when switching locale/market to reconstruct the URL.
   *
   * Validates the first two segments against validMarkets and validLocales Sets.
   * Falls back to regex-only check when tenant config is not yet loaded (empty Sets).
   * Handles query strings by preserving them after the clean path.
   */
  function getCleanPath(): string {
    const fullPath = route.fullPath;

    // Split on '?' to handle query strings separately
    const queryIndex = fullPath.indexOf('?');
    const pathPart =
      queryIndex !== -1 ? fullPath.slice(0, queryIndex) : fullPath;
    const queryPart = queryIndex !== -1 ? fullPath.slice(queryIndex) : '';

    const segments = pathPart.split('/').filter(Boolean);

    if (segments.length >= 2) {
      const markets = validMarkets.value;
      const locales = validLocales.value;
      const seg0 = segments[0]!;
      const seg1 = segments[1]!;

      // Determine if seg0 is a valid market and seg1 is a valid locale.
      // If either Set is empty (tenant config not yet loaded), fall back to regex-only check.
      const marketOk = isMarketSegment(seg0, [...markets]);
      const localeOk =
        locales.size === 0 ? /^[a-z]{2}$/.test(seg1) : locales.has(seg1);

      if (marketOk && localeOk) {
        const rest = segments.slice(2);
        const cleanPath = rest.length > 0 ? '/' + rest.join('/') : '/';
        return cleanPath + queryPart;
      }
    }

    return fullPath;
  }

  /**
   * Static routes that use the same path slug across all locales.
   * These can safely keep their path when switching locale/market.
   * Dynamic routes (categories, products, CMS pages) have locale-specific
   * slugs from the Geins API and must redirect to home on switch.
   *
   * Note: 'contact' and 'apply-for-account' are NOT listed here. Those are
   * CMS pages served through the [...slug].vue catch-all with localized slugs
   * (e.g. 'kontakt', 'ansok-om-konto'). There are no named app routes for
   * them, so they are already dynamic by route name ('slug'). Listing them
   * here was dead and would cause a 404 if a name ever collided.
   */
  const staticRoutes = new Set([
    'index',
    'cart',
    'checkout',
    'login',
    'search',
    'account-reset-password',
    'elements',
    'preview-widgets',
    'error-test',
  ]);

  /**
   * Check if the current route is a static route (same slug across locales).
   * Static routes: /cart, /checkout, /login, /portal/*, etc.
   * Dynamic routes: categories, products, CMS pages (locale-specific slugs).
   */
  function isStaticRoute(): boolean {
    const name = route.name?.toString() ?? '';
    // Nuxt generates route names like "cart", "portal-orders", "slug" for [...slug]
    // Portal routes all start with "portal" and use the same slugs across locales
    if (name.startsWith('portal')) return true;
    // Check against static route set (strip locale suffix like "cart___sv")
    const baseName = name.replace(/___.*$/, '');
    return staticRoutes.has(baseName);
  }

  /**
   * Switch to a different locale. Full page reload (external: true).
   *
   * Preserves the current path (alias and all). The destination page
   * re-fetches against the new locale, and PDP/PLP self-correct the URL
   * via `history.replaceState(canonicalUrl)` once Geins returns the
   * per-language slug. If Geins has no entry for the new locale, the
   * server-side product fallback renders default-language content under
   * the original URL instead of 404-ing.
   *
   * The full page reload (external: true) drops the SPA cache so menus,
   * lists, and CMS slots all re-resolve in the new locale and we never
   * render against the previous locale's data.
   */
  async function switchLocale(locale: string) {
    if (!validLocales.value.has(locale)) return;

    const market = currentMarket.value;
    const target = `/${market}/${locale}${getCleanPath()}`;
    await navigateTo(target, { external: true });
  }

  /**
   * Switch to a different market. Full page reload (external: true).
   *
   * Markets can have completely different catalogs (different products,
   * categories, prices). Dynamic routes drop to the homepage of the new
   * market because the current alias is unlikely to resolve there; only
   * static routes (cart, checkout, portal) carry over.
   *
   * Markets that share an alias share the URL, so the chosen market id goes
   * into `market-id` first; the server picks it among the alias's markets.
   */
  async function switchMarket(market: string, marketId?: string) {
    if (!validMarkets.value.has(market)) return;

    if (marketId) marketIdCookie.value = marketId;
    const locale = currentLocale.value;
    const target = isStaticRoute()
      ? `/${market}/${locale}${getCleanPath()}`
      : `/${market}/${locale}/`;
    await navigateTo(target, { external: true });
  }

  /** Guarded locale/market query params for useFetch calls. */
  const localeQuery = computed(() => {
    const market = currentMarketId.value || currentMarket.value;
    return {
      ...(currentLocale.value ? { locale: currentLocale.value } : {}),
      ...(market ? { market } : {}),
    };
  });

  return {
    currentMarket,
    currentMarketId,
    currentLocale,
    validLocales,
    validMarkets,
    localeQuery,
    localePath,
    getCleanPath,
    switchLocale,
    switchMarket,
  };
}
