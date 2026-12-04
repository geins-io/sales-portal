import {
  type BuyerMarketRef,
  buyerMarketIdForAlias,
  listBuyerMarkets,
  routableBuyerAlias,
} from '../utils/buyer-market';
import { setMarketIdCookie } from '../utils/cookies';
import { loadUserForToken } from '../utils/load-user';
import { isPagePath } from '../utils/is-page-path';
import { encodeRedirectPath } from '../utils/redirect-path';
import { hashToken } from '../utils/request-identity';
import { isRepOnlyToken } from '../utils/sales-rep';
import { getSessionToken } from '../utils/session';

/**
 * Server-side guard that keeps a signed-in buyer on their own markets
 * (`getUser.availableChannels`). A URL whose alias has a buyer market renders
 * on it, `market-id` and `resolvedLocaleMarket.marketId` narrowed to it (two
 * markets can share an alias). A URL whose alias has none (e.g. pasting
 * `/no/sv/portal` while bound to `se`) is redirected to the buyer's first
 * market, under an alias the tenant lists, or not at all. Without this, SSR
 * runs against the wrong catalog and the first paint shows empty /
 * wrong-currency pages.
 *
 * Runs AFTER `00.locale-market.ts` (filename order), so `event.context.localeMarket`
 * has already been populated for prefixed URLs. Anonymous users (no session
 * token) pass straight through. Cache hits short-circuit the SDK lookup so
 * cost is bounded.
 *
 * Module-scope cache is keyed by SHA-256(token) + tenantId + channelId to
 * isolate across tenants sharing infra. Bounded to LRU_CAP entries to keep
 * the long-running Nitro process from accumulating unbounded state.
 */

type CacheEntry = { markets: BuyerMarketRef[]; expires: number };

const CACHE = new Map<string, CacheEntry>();
const TTL_MS = 30_000;
const LRU_CAP = 5000;

function setCacheEntry(key: string, entry: CacheEntry): void {
  // Map preserves insertion order. Delete + set re-positions to most-recent.
  if (CACHE.has(key)) CACHE.delete(key);
  CACHE.set(key, entry);
  while (CACHE.size > LRU_CAP) {
    const oldest = CACHE.keys().next().value;
    if (oldest === undefined) break;
    CACHE.delete(oldest);
  }
}

function getCacheEntry(key: string, now: number): CacheEntry | null {
  const entry = CACHE.get(key);
  if (!entry) return null;
  if (entry.expires <= now) {
    CACHE.delete(key);
    return null;
  }
  // Touch on access for LRU recency.
  CACHE.delete(key);
  CACHE.set(key, entry);
  return entry;
}

export default defineEventHandler(async (event) => {
  const fullPath = event.path || '/';

  // Strip query for path checks; redirect target preserves the original query.
  const queryIndex = fullPath.indexOf('?');
  const path = queryIndex >= 0 ? fullPath.slice(0, queryIndex) : fullPath;
  const query = queryIndex >= 0 ? fullPath.slice(queryIndex) : '';

  if (!isPagePath(path)) return;

  const accept = getHeader(event, 'accept') || '';
  if (!accept.includes('text/html')) return;

  const token = getSessionToken(event);
  if (!token) return;
  // Geins refuses the user read for a rep who buys for no company.
  if (isRepOnlyToken(token)) return;

  const ctx = event.context as {
    localeMarket?: { market: string; locale: string };
    tenant?: {
      id?: string;
      config?: {
        channelSettings?: { channelId?: string; markets?: string[] };
      };
    };
  };

  const localeMarket = ctx.localeMarket;
  if (!localeMarket) return;
  const urlMarket = localeMarket.market;
  const urlLocale = localeMarket.locale;

  const tenantId = ctx.tenant?.id ?? 'unknown';
  const [channel = '', tld = ''] = (
    ctx.tenant?.config?.channelSettings?.channelId ?? ''
  ).split('|');
  const channelId = `${channel}|${tld}`;

  // Bail when we have no tenant + no channel: the cache key would collapse
  // across tenants and risk cross-tenant bleed.
  if (tenantId === 'unknown' && channelId === '|') return;

  const key = `${hashToken(token)}:${tenantId}:${channelId}`;
  const now = Date.now();

  let markets: BuyerMarketRef[] | null;
  const cached = getCacheEntry(key, now);
  if (cached) {
    markets = cached.markets;
  } else {
    try {
      const user = await loadUserForToken(event, token);
      markets = listBuyerMarkets(event, user);
      if (markets) {
        setCacheEntry(key, { markets, expires: now + TTL_MS });
      }
    } catch {
      // Fail open: never redirect on lookup error or stale tokens loop.
      return;
    }
  }

  if (!markets || markets.length === 0) return;

  const resolved = event.context.resolvedLocaleMarket;
  const channelMarkets = event.context.channelMarkets;
  const marketId = buyerMarketIdForAlias(urlMarket, {
    currentMarketId: resolved?.marketId,
    buyerMarkets: markets,
    channelMarkets,
  });
  if (marketId) {
    if (resolved && marketId !== resolved.marketId) {
      resolved.marketId = marketId;
      setMarketIdCookie(event, marketId);
    }
    return;
  }

  const target = markets[0]!;
  const alias = routableBuyerAlias(target, {
    tenantMarkets: ctx.tenant?.config?.channelSettings?.markets,
    channelMarkets,
  });
  if (!alias) return;
  setMarketIdCookie(event, target.id);
  const segments = path.split('/').filter(Boolean);
  const rest = segments.slice(2).join('/');
  const location = `/${alias}/${urlLocale}${rest ? '/' + rest : '/'}${query}`;
  return sendRedirect(event, encodeRedirectPath(location), 302);
});
