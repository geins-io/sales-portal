import { getChannelMarkets } from '../utils/channel-markets';
import type { StoreMarket } from '#shared/types/common';

/**
 * Every channel market, one entry per id, in channel order. The market
 * switcher shows them; the store settings carry only aliases, which are not
 * unique per channel. Not cached here: `getChannelMarkets` is.
 */
export default defineEventHandler(async (event): Promise<StoreMarket[]> =>
  (await getChannelMarkets(event)).map((m) => ({
    id: m.id,
    alias: m.alias,
    country: m.countryCode,
    currency: m.currencyCode,
  })),
);
