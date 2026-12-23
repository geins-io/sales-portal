import type { H3Event } from 'h3';
import type { CategoryNode } from '#shared/utils/breadcrumb-trail';
import { storefrontCacheKey, tenantConfigKey } from '../utils/tenant';
import { getTenantSDK, getRequestChannelVariables } from './_sdk';
import { loadQuery } from './graphql/loader';
import { unwrapGraphQL } from './graphql/unwrap';

/** Channel context for one GraphQL call, as `getChannelVariables` builds it. */
export interface ChannelVariables {
  channelId: string;
  languageId: string;
  marketId: string;
}

/**
 * Cache key for one tenant's category tree.
 *
 * Tenant AND language AND market, all three load-bearing: the tree carries
 * display names, and `canonicalUrl` carries the market.
 *
 * No `:` or `/`. unstorage reads both as path separators, so a key containing
 * one becomes nested directories instead of a file — entries stay distinct, but
 * they are far harder to find and delete when a stale one has to go, which is a
 * thing that happens (see the fetcher below). Flat keys mean one file per entry.
 *
 * Set explicitly for the usual reason too: the default key is a hash of the
 * arguments, and an `H3Event` does not serialise to anything meaningful.
 */
export function categoryTreeCacheKey(
  tenantKey: string,
  vars: ChannelVariables,
): string {
  return [tenantKey, 'categories', vars.languageId, vars.marketId]
    .join('_')
    .replace(/[:/]/g, '_');
}

export function resolveTenantCacheKey(event: H3Event): string {
  return tenantConfigKey(storefrontCacheKey(event));
}

/** Geins answered, and the language has no tree in that market. */
export class EmptyCategoryTreeError extends Error {
  constructor() {
    super('Category tree unavailable');
    this.name = 'EmptyCategoryTreeError';
  }
}

/**
 * The tree straight from Geins. Only the sitemap reads it uncached: it keeps a
 * list of its own, and this cache's old copy would make that list late.
 */
export async function readCategoryTree(
  event: H3Event,
  vars: ChannelVariables,
): Promise<CategoryNode[]> {
  const sdk = await getTenantSDK(event);

  const result = await wrapServiceCall(
    () =>
      sdk.core.graphql.query({
        queryAsString: loadQuery('categories/category-tree.graphql'),
        variables: { ...vars },
      }),
    'categories',
  ).then(unwrapGraphQL);

  // No language fallback here: the sitemap shares this read, and retrying
  // into the default language made one merchant's sitemap advertise 80
  // Swedish-alias URLs under its fi and nb prefixes. The breadcrumb falls
  // back in `resolveEntityAncestors` instead.
  //
  // Thrown, not returned: Nitro caches a returned value, so one empty
  // response would erase every breadcrumb on the tenant for the whole
  // window, on each instance that got one: `cache` is per instance even when
  // `kv` is on Redis. The SDK throws on every GraphQL error, so null means
  // none.
  if (result === null || (Array.isArray(result) && result.length === 0)) {
    throw new EmptyCategoryTreeError();
  }
  if (!Array.isArray(result)) throw new Error('Category tree unavailable');

  return result as CategoryNode[];
}

/**
 * The tenant's whole category tree for one language and market, flat.
 *
 * Cached 60 s with SWR: PIM sends no change signal, and fetching per render was
 * measured at 0.21–0.28 s on the critical leg. Accepted staleness is parent
 * names and links; the category itself stays live, and links keep working
 * because the route reads only the last segment.
 *
 * TRAP: with `swr: true` an entry whose refresh keeps THROWING is served until
 * the store drops it. Nitro returns a stale entry as soon as it has a value and
 * swallows the refresh error, and it only sets a storage TTL when
 * `maxAge && !swr`, so a `staleMaxAge` would never apply. In production the
 * `cache` mount drops an entry 24 hours after its last write
 * (server/utils/cache-mounts.ts), and a language with no tree throws so
 * `resolveEntityAncestors` falls back; until then a bad entry has to be
 * deleted, not waited out. In dev the store is `.nuxt/cache` on disk, ages
 * nothing and survives every restart: clear it before measuring anything about
 * this cache, or you are reading a previous build's entries. (Measured: a tree
 * written while an earlier revision still had a fetch-level fallback kept being
 * served for hours while every sibling key refreshed normally.)
 */
const fetchCategoryTree = defineCachedFunction(
  (
    _tenantKey: string,
    vars: ChannelVariables,
    event: H3Event,
  ): Promise<CategoryNode[]> => readCategoryTree(event, vars),
  {
    name: 'category-tree',
    base: 'cache',
    getKey: (tenantKey: string, vars: ChannelVariables) =>
      categoryTreeCacheKey(tenantKey, vars),
    swr: true,
    maxAge: 60,
  },
);

/** The request's language and market, or an explicit channel context. */
export async function getCategoryTree(
  event: H3Event,
  vars?: ChannelVariables,
): Promise<CategoryNode[]> {
  const sdk = await getTenantSDK(event);
  const channelVars = vars ?? getRequestChannelVariables(sdk, event);
  return fetchCategoryTree(resolveTenantCacheKey(event), channelVars, event);
}

/** The request's channel context plus the tenant's default language. */
export async function getChannelContext(event: H3Event): Promise<{
  vars: ChannelVariables;
  defaultLanguageId: string | undefined;
}> {
  const sdk = await getTenantSDK(event);
  return {
    vars: getRequestChannelVariables(sdk, event),
    defaultLanguageId: sdk.core.geinsSettings.locale,
  };
}
