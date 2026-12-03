import { getChannelMarkets } from '../utils/channel-markets';
import {
  MARKETS_CACHE_NAME,
  marketsResponseCacheKey,
  storefrontCacheKey,
} from '../utils/tenant';
import type { StoreMarket } from '#shared/types/common';

/**
 * Every channel market, one entry per id, in channel order. The market
 * switcher shows them; the store settings carry only aliases, which are not
 * unique per channel.
 */
export default defineCachedEventHandler(
  async (event): Promise<StoreMarket[]> =>
    (await getChannelMarkets(event)).map((m) => ({
      id: m.id,
      alias: m.alias,
      country: m.countryCode,
      currency: m.currencyCode,
    })),
  {
    name: MARKETS_CACHE_NAME,
    getKey: (event) => marketsResponseCacheKey(storefrontCacheKey(event)),
    swr: true,
    maxAge: 60 * 60,
  },
);
