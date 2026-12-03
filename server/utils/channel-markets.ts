import type { H3Event } from 'h3';
import * as channelService from '../services/channels';
import { createExternalApiError } from './errors';
import {
  type ChannelMarket,
  type ChannelMarketSource,
  toChannelMarkets,
} from './market-id';
import {
  CHANNEL_MARKETS_CACHE_NAME,
  marketsResponseCacheKey,
  storefrontCacheKey,
} from './tenant';

/**
 * The storefront's channel markets, in channel order. Throws when the read
 * fails or the channel has no markets: Nitro caches only what returns, so a
 * failure is never stored.
 */
export const getChannelMarkets = defineCachedFunction(
  async (event: H3Event): Promise<ChannelMarket[]> => {
    const channel = (await channelService.getChannel(
      event,
    )) as ChannelMarketSource | null;
    const markets = toChannelMarkets(channel);
    if (!markets) throw createExternalApiError('channels');
    return markets;
  },
  {
    name: CHANNEL_MARKETS_CACHE_NAME,
    getKey: (event: H3Event) =>
      marketsResponseCacheKey(storefrontCacheKey(event)),
    swr: true,
    maxAge: 60 * 60,
  },
);
