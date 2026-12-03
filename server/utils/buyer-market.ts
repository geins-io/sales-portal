import type { H3Event } from 'h3';

/** One market a buyer may use, as `getUser.availableChannels` lists it. */
export interface BuyerMarketRef {
  id: string;
  alias: string;
}

/** Where sign-in or `/api/auth/me` moved a buyer, and their markets. */
export interface BuyerMarketResolution {
  /** The alias to land on; set only when the buyer was moved. */
  market: string | null;
  /** The market id to land on; set only when the buyer was moved. */
  marketId: string | null;
  /** The buyer's market ids on this channel; null when unknown or empty. */
  markets: string[] | null;
}

export const NO_MARKET_MOVE: BuyerMarketResolution = {
  market: null,
  marketId: null,
  markets: null,
};

interface RawAvailableChannel {
  channelId?: string | null;
  availableMarkets?: Array<{
    id?: string | null;
    alias?: string | null;
  } | null> | null;
}

/** The subset of a Geins user payload read here. */
export interface BuyerMarketSource {
  customerType?: string | null;
  availableChannels?: Array<RawAvailableChannel | null> | null;
}

/**
 * The markets the buyer may use on the tenant channel, in Geins's order, from
 * `getUser.availableChannels`: the channel markets in the company's delivery
 * country, narrowed to its price-list currencies when the company is
 * restricted to its price lists (ADR-020).
 *
 * Null when the list is unavailable or empty. A restricted company whose
 * price-list currency has no market in its country gets an empty list, and
 * every caller then fails open.
 */
export function listBuyerMarkets(
  event: H3Event,
  source: BuyerMarketSource | null | undefined,
): BuyerMarketRef[] | null {
  const [channel, tld] = (
    event.context?.tenant?.config?.channelSettings?.channelId ?? ''
  ).split('|');
  if (!source || !channel || !tld) return null;

  const channelId = `${channel}|${tld}`;
  const match = source.availableChannels?.find(
    (c) => c?.channelId === channelId,
  );
  const markets: BuyerMarketRef[] = [];
  for (const m of match?.availableMarkets ?? []) {
    if (m?.id && m.alias) {
      markets.push({ id: m.id, alias: m.alias.toLowerCase() });
    }
  }
  return markets.length > 0 ? markets : null;
}
