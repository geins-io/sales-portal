import type { TenantConfig } from '#shared/types/tenant-config';
import { COOKIE_NAMES } from '#shared/constants/storage';
import { getChannelMarkets } from '../utils/channel-markets';
import { isPagePath } from '../utils/is-page-path';
import { logger } from '../utils/logger';

/**
 * Puts the channel's markets on `event.context.channelMarkets`, so the
 * market id of a request can be resolved synchronously (`getRequestMarket`,
 * middleware 00 and the buyer guard). Sorted before `00.locale-market`.
 *
 * A failed read leaves it unset: every reader then falls back to the alias,
 * which Geins accepts as a market id (the first market with that alias).
 */
export default defineEventHandler(async (event) => {
  const path = (event.path || '/').split('?')[0]!;
  const markets = (event.context.tenant?.config as TenantConfig | undefined)
    ?.channelSettings?.markets;
  if (!markets?.length) return;

  if (path.startsWith('/api/')) {
    if (!apiCallNeedsMarketId(event, markets)) return;
  } else if (!isPagePath(path)) {
    return;
  }

  try {
    event.context.channelMarkets = await getChannelMarkets(event);
  } catch {
    logger.warn('[channel-markets] channel read failed; markets by alias', {
      hostname: event.context.tenant?.hostname,
    });
  }
});

/**
 * Whether an API call can resolve to a market other than its alias's only
 * one: it names a market, the browser holds a `market-id`, or two channel
 * markets share an alias.
 */
function apiCallNeedsMarketId(
  event: import('h3').H3Event,
  aliases: string[],
): boolean {
  return (
    !!getQuery(event)?.market ||
    !!getCookie(event, COOKIE_NAMES.MARKET_ID) ||
    new Set(aliases).size < aliases.length
  );
}
