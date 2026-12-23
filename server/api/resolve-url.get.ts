import { createHash } from 'node:crypto';
import { ResolveUrlSchema } from '../schemas/api-input';
import { resolveEntityUrl } from '../services/url-resolver';
import {
  parseLocaleMarketPrefix,
  resolveLocaleMarket,
} from '#shared/utils/locale-market';
import type { TenantConfig } from '#shared/types/tenant-config';
import { RESOLVE_URL_CACHE_BASE } from '../utils/resolve-url-cache';
import { resolveMarketId } from '../utils/market-id';

/**
 * Inbound URL resolver endpoint: the 404-miss safety net.
 *
 * Caching behaviour:
 *  - Wrapped in `defineCachedEventHandler` with SWR (stale-while-revalidate).
 *  - Cache key: sha256 of `{host}::{normalizedPath}`, so two tenants sharing a
 *    path never collide. Hashed because Nitro strips every non-word character
 *    from a custom key (`foo-bar` and `foobar` would share an entry), and a
 *    fixed length keeps a long path within the fs driver's filename limit.
 *    The key has no identity, so the lookup runs anonymously, deliberately:
 *    Nitro copies the incoming context into the cached handler, and a session
 *    read in here would populate an entry every caller shares. If the mapping
 *    ever differs for signed-in callers, the key needs an identity segment
 *    first.
 *  - Trailing-slash policy: the path is lower-cased and trailing slashes are
 *    stripped so `/Se/Sv/Grenror/` and `/se/sv/grenror` share one cache entry.
 *  - Entries live on their own LRU mount (server/utils/resolve-url-cache.ts),
 *    capped at 1000 entries, each dropped an hour after its last write.
 *
 * Negative caching:
 *  - When the resolver returns null (no entity found), the handler RETURNS a
 *    `{ notFound: true }` marker instead of throwing. This lets Nitro cache the
 *    miss with the same SWR TTL so a scanner cannot re-hammer Geins on every
 *    request for a missing path. The thin outer wrapper (outside the cache
 *    boundary) converts the marker to a real 404 for callers.
 *  - A thrown error is NOT cached by Nitro; a returned marker IS.
 *
 * Return shape: `{ type, canonicalAppPath }` | `{ redirect }`.
 *  - canonicalAppPath is the full app path WITH /{market}/{locale}/ and the
 *    correct /p/ /c/ /b/ prefix, built by url-resolver via alternateEntityPath.
 *    Callers do not re-normalize.
 *  - redirect is the raw urlHistory newUrl (renamed slug); page callers pass it
 *    through localePath to resolve the locale.
 *
 * SSR self-fetch notes:
 *  - Page-level callers (useFetch in Vue components) automatically forward the
 *    Host and cookie headers, so tenant resolution works correctly.
 *  - Non-page server callers (e.g. event handlers, middleware) must explicitly
 *    forward headers: pass `useRequestHeaders(['cookie', 'host'])` to $fetch or
 *    useFetch. Omitting the Host header breaks tenant resolution silently.
 *
 * The `path` query param is the full normalized inbound path (including the
 * /{market}/{locale}/ prefix when present); the alias is its last non-empty segment.
 *
 * withErrorHandling/404-surfacing runs OUTSIDE the cache boundary on purpose:
 * a thrown error is not cached by Nitro, so
 * placing it inside the cached handler would defeat negative-cache entirely.
 */

type ResolverCacheResult =
  | { type: 'product' | 'category' | 'brand'; canonicalAppPath: string }
  | { redirect: string }
  | { notFound: true };

/**
 * Derive the request host for cache key construction.
 * server/plugins/02.tenant-context.ts already 400s on an empty host before
 * this handler runs, so no additional fallback is needed here.
 */
function getResolverHost(event: Parameters<typeof getRequestHost>[0]): string {
  return getRequestHost(event);
}

/**
 * Cached inner handler. Returns a cacheable marker on miss instead of throwing
 * so Nitro stores the negative result for the SWR TTL. A thrown error is NOT
 * cached and would re-hammer Geins on every scan request.
 */
const cachedResolver = defineCachedEventHandler(
  async (event): Promise<ResolverCacheResult> => {
    const { path } = ResolveUrlSchema.parse(getQuery(event));

    // Resolve in the URL's OWN market/locale, not the request default.
    // getRequestLocale/getRequestMarket read event.context.resolvedLocaleMarket
    // first; on an /api/ request that context reflects /api/..., so without
    // this the Geins queries below fall back to the tenant default locale and a
    // non-default-locale alias (an English slug under a Swedish-default tenant)
    // never resolves. Prefix-less paths have no market/locale segments, so
    // resolvedLocaleMarket stays unset and default-locale behaviour is kept.
    const prefix = parseLocaleMarketPrefix(path);
    const channelSettings = (
      event.context.tenant?.config as TenantConfig | undefined
    )?.channelSettings;
    if (prefix && channelSettings) {
      const { resolved } = resolveLocaleMarket(prefix, {
        availableLocales: channelSettings.locales,
        availableMarkets: channelSettings.markets,
        defaultLocale: channelSettings.defaultLocale,
        defaultMarket: channelSettings.defaultMarket,
      });
      // Cached by host and path, so no cookie may choose among markets that
      // share the alias: the first one, which is what Geins serves for it.
      const markets = event.context.channelMarkets;
      const marketId = markets
        ? resolveMarketId({
            alias: resolved.market,
            marketIdCookie: undefined,
            markets,
            buyerMarketIds: null,
          })
        : null;
      event.context.resolvedLocaleMarket = {
        ...resolved,
        ...(marketId ? { marketId } : {}),
      };
    }

    const segments = path.split('/').filter(Boolean);
    const alias = segments[segments.length - 1] ?? '';

    const result = await resolveEntityUrl({ path, alias }, event);

    if (!result) {
      // Negative-cache: return the marker so Nitro caches the miss. Do NOT
      // throw here; a throw is not cached and re-hammers Geins on every request.
      return { notFound: true as const };
    }

    return result;
  },
  {
    swr: true,
    // Short freshness: SWR serves stale + revalidates in background. 60 s
    // absorbs crawler bursts while ensuring a newly published entity resolves
    // within a minute.
    maxAge: 60,
    // With swr, staleMaxAge only sets stale-while-revalidate in Cache-Control;
    // it does not expire the stored entry. The mount's LRU cap bounds memory,
    // and the mount drops an entry an hour after its last write.
    staleMaxAge: 300,
    base: RESOLVE_URL_CACHE_BASE,
    getKey: (event) => {
      // Parse path from the query so normalization matches what the handler sees.
      const query = getQuery(event);
      const rawPath = typeof query.path === 'string' ? query.path : '';
      // Normalize: lower-case + strip trailing slash so /Se/Sv/Foo/ and
      // /se/sv/foo share a single cache entry. "Strip trailing slash" is the
      // canonical form (Nuxt routes never have trailing slashes by default).
      const normalizedPath = rawPath.toLowerCase().replace(/\/+$/, '');
      // Include host in the key for tenant isolation: two tenants sharing the
      // same path must not share a cache entry (different canonical targets).
      const host = getResolverHost(event);
      return createHash('sha256')
        .update(`${host}::${normalizedPath}`)
        .digest('hex');
    },
  },
);

/**
 * Outer handler: surfaces the notFound marker as a real 404 to callers.
 * This thin layer runs OUTSIDE the cache boundary so the 404 is always
 * raised, while the marker itself remains cached by Nitro for the SWR TTL.
 */
export default defineEventHandler(async (event) => {
  return withErrorHandling(
    async () => {
      const result = await cachedResolver(event);
      // A matching If-None-Match / If-Modified-Since: Nitro has already sent
      // 304 and returns no value.
      if (event.handled) return;
      if ('notFound' in result) {
        throw createAppError(ErrorCode.NOT_FOUND, 'No entity for URL');
      }
      return result;
    },
    { operation: 'resolve-url.get' },
  );
});
