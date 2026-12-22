import type { H3Event } from 'h3';
import { LRUCache } from 'lru-cache';
import type { TenantConfig } from '#shared/types/tenant-config';
import type { CategoryNode } from '#shared/utils/breadcrumb-trail';
import { categoryPath } from '#shared/utils/route-helpers';
import { getChannelMarkets } from '../utils/channel-markets';
import { createExternalApiError } from '../utils/errors';
import { logger } from '../utils/logger';
import { resolveMarketId } from '../utils/market-id';
import { storefrontCacheKey } from '../utils/tenant';
import { getTenantSDK, getChannelVariables } from './_sdk';
import {
  EmptyCategoryTreeError,
  readCategoryTree,
  type ChannelVariables,
} from './categories';
import { loadQuery } from './graphql/loader';
import { unwrapGraphQL } from './graphql/unwrap';

export interface SitemapEntry {
  loc: string;
  changefreq: string;
  priority: number;
}

interface BrandNode {
  alias?: string;
}

interface SitemapList {
  entries: SitemapEntry[];
  readAt: number;
}

const FRESH_MS = 10 * 60 * 1000;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SLOW_READ_MS = 20 * 1000;

/**
 * The last complete list per storefront. This is the sitemap's only cache: the
 * module's own are off (`cacheMaxAgeSeconds` in nuxt.config.ts), because they
 * are chained and each serves its old copy first, which showed a new category
 * three visits late.
 */
const lists = new LRUCache<string, SitemapList, H3Event>({
  // Stores. One pushed out has no list to serve when Geins fails. Not more:
  // a list of 2000 addresses takes about 290 KB of heap.
  max: 200,
  ttl: FRESH_MS,
  // The clock `readAt` uses.
  perf: { now: () => Date.now() },
  allowStaleOnFetchRejection: true,
  staleFetchTimeout: SLOW_READ_MS,
  fetchMethod: async (storefront, _stale, { context: event }) => {
    try {
      const entries = await readSitemapEntries(event);
      return { entries, readAt: Date.now() };
    } catch (error) {
      // Logged here: with a kept list the failure reaches nobody else.
      logger.error('[sitemap] reading the addresses failed', error as Error, {
        storefront,
      });
      throw error;
    }
  },
});

/**
 * Every address in the storefront's sitemap, at most 10 minutes old. When a
 * read fails or takes over 20 seconds, the last complete list is served for up
 * to 24 hours; after that, or with none kept, a failed read throws. Never a
 * partial list.
 */
export async function getSitemapEntries(
  event: H3Event,
): Promise<SitemapEntry[]> {
  // `undefined`, not a rejection, when the read failed and none is kept.
  const list = await lists.fetch(storefrontCacheKey(event), { context: event });
  if (!list || Date.now() - list.readAt > MAX_AGE_MS) {
    throw createExternalApiError('sitemap');
  }
  return list.entries;
}

/**
 * Root, category and brand addresses for each market and locale. Products are
 * found through the category pages. Throws when any read fails.
 */
async function readSitemapEntries(event: H3Event): Promise<SitemapEntry[]> {
  const channelSettings = (
    event.context.tenant?.config as TenantConfig | undefined
  )?.channelSettings;
  // One alias per channel market: markets that share a country share it, and
  // the URLs carry only the alias.
  const markets = [...new Set(channelSettings?.markets ?? ['se'])];
  const availableLocales = channelSettings?.locales ?? ['en'];

  const sdk = await getTenantSDK(event);
  const channelMarkets = await getChannelMarkets(event);

  const entries: SitemapEntry[] = [];
  for (const market of markets) {
    // Each alias is read as its first channel market, the one Geins serves.
    const marketId =
      resolveMarketId({
        alias: market,
        marketIdCookie: undefined,
        markets: channelMarkets,
        buyerMarketIds: null,
      }) || market;

    for (const bcp47Locale of availableLocales) {
      const base = `/${market}/${bcp47Locale.split('-')[0]}`;
      const channelVars = getChannelVariables(
        sdk,
        bcp47Locale,
        marketId,
        availableLocales,
      );
      const [categories, brands] = await Promise.all([
        readCategories(event, channelVars),
        readBrands(sdk, channelVars),
      ]);

      entries.push({ loc: `${base}/`, changefreq: 'daily', priority: 1.0 });
      for (const { canonicalUrl } of categories) {
        if (!canonicalUrl) continue;
        entries.push({
          // Tree = hierarchy, `canonicalUrl` = address, capped at the
          // merchant's `MaxCategoryDepth`: a tree-built path is longer than
          // the real one and answers 301 or 404. `categoryPath()` strips the
          // canonical's own market/locale; the loop re-adds its own.
          loc: `${base}${categoryPath(canonicalUrl)}`,
          changefreq: 'weekly',
          priority: 0.8,
        });
      }
      for (const { alias } of brands) {
        if (!alias) continue;
        entries.push({
          loc: `${base}/b/${alias}`,
          changefreq: 'weekly',
          priority: 0.6,
        });
      }
    }
  }
  return entries;
}

/** A language without a tree of its own has no category addresses. */
async function readCategories(
  event: H3Event,
  vars: ChannelVariables,
): Promise<CategoryNode[]> {
  try {
    return await readCategoryTree(event, vars);
  } catch (error) {
    if (error instanceof EmptyCategoryTreeError) return [];
    throw error;
  }
}

async function readBrands(
  sdk: Awaited<ReturnType<typeof getTenantSDK>>,
  vars: ChannelVariables,
): Promise<BrandNode[]> {
  const brands = await wrapServiceCall(
    () =>
      sdk.core.graphql.query({
        queryAsString: loadQuery('brands/brands.graphql'),
        variables: { ...vars },
      }),
    'brands',
  ).then(unwrapGraphQL);
  // The SDK throws on every GraphQL error, so null means none.
  if (brands === null) return [];
  if (!Array.isArray(brands)) throw createExternalApiError('brands');
  return brands as BrandNode[];
}
