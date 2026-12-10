/**
 * A Geins market has an id (`DK|DKK`: country and currency) and an alias
 * (`dk`: the country only). Aliases are not unique per channel: a channel can
 * hold `DK|SEK`, `DK|EUR` and `DK|DKK`, all `dk`. The URL carries the alias;
 * everything that reaches the Merchant API carries the id.
 */
export interface ChannelMarket {
  id: string;
  alias: string;
  countryCode: string | null;
  countryName: string | null;
  currencyCode: string | null;
}

/** What the helpers below need of a market: a buyer's list carries only this. */
export type MarketRef = Pick<ChannelMarket, 'id' | 'alias'>;

interface RawChannelMarket {
  id?: string | null;
  alias?: string | null;
  country?: { code?: string | null; name?: string | null } | null;
  currency?: { code?: string | null } | null;
}

/** The subset of a `getChannel` response this module reads. */
export interface ChannelMarketSource {
  markets?: Array<RawChannelMarket | null> | null;
}

/** The channel's markets in channel order, or null when it has none. */
export function toChannelMarkets(
  channel: ChannelMarketSource | null | undefined,
): ChannelMarket[] | null {
  const markets = channel?.markets;
  if (!Array.isArray(markets)) return null;

  const result: ChannelMarket[] = [];
  for (const m of markets) {
    if (!m?.id || !m.alias) continue;
    result.push({
      id: m.id,
      alias: m.alias.toLowerCase(),
      countryCode: m.country?.code ?? null,
      countryName: m.country?.name ?? null,
      currencyCode: m.currency?.code ?? null,
    });
  }
  return result.length > 0 ? result : null;
}

export function isChannelMarketId(
  markets: readonly MarketRef[],
  value: string | null | undefined,
): value is string {
  return !!value && markets.some((m) => m.id === value);
}

/**
 * The storefront market a quotation is in. Geins stores it as `SE-SEK` on
 * channel `1`, where a request names `SE|SEK` on channel `1|se`. Null for a
 * quotation of another channel, or in a market this channel does not hold.
 */
export function quotationMarketId(
  markets: readonly MarketRef[],
  storefrontChannelId: string | undefined,
  quotation: { channelId?: string | null; marketId?: string | null },
): string | null {
  const channel = (id: string | null | undefined) => id?.split('|')[0] || null;
  const own = channel(storefrontChannelId);
  if (!own || channel(quotation.channelId) !== own) return null;
  return (
    markets.find((m) => m.id.replaceAll('|', '-') === quotation.marketId)?.id ??
    null
  );
}

/**
 * The quotation's market, when a request names another: a call on the
 * quotation is made in its own. A request may name the market by alias, which
 * Geins reads as the first market holding it. Null when both are the same, or
 * when this storefront cannot place the quotation.
 */
export function otherQuotationMarket(
  markets: readonly MarketRef[],
  request: { channelId?: string; marketId?: string },
  quotation: { channelId?: string | null; marketId?: string | null },
): string | null {
  const own = quotationMarketId(markets, request.channelId, quotation);
  const named = request.marketId;
  const requested = isChannelMarketId(markets, named)
    ? named
    : markets.find((m) => m.alias === named)?.id;
  return own && own !== requested ? own : null;
}

export function aliasOfMarket(
  markets: readonly MarketRef[],
  id: string,
): string | null {
  return markets.find((m) => m.id === id)?.alias ?? null;
}

function marketsWithAlias(
  markets: readonly MarketRef[],
  alias: string,
): MarketRef[] {
  const wanted = alias.toLowerCase();
  return markets.filter((m) => m.alias === wanted);
}

export interface ResolveMarketIdInput {
  alias: string;
  marketIdCookie: string | null | undefined;
  markets: readonly MarketRef[];
  /** The buyer's market ids; null or empty means no restriction. */
  buyerMarketIds: string[] | null;
}

/**
 * The market id for a URL alias: the `market-id` cookie when it is one of the
 * alias's markets, else the first of them. With a buyer list, only the
 * buyer's markets count, in the buyer's order. Null when none qualifies.
 */
export function resolveMarketId({
  alias,
  marketIdCookie,
  markets,
  buyerMarketIds,
}: ResolveMarketIdInput): string | null {
  let candidates = marketsWithAlias(markets, alias).map((m) => m.id);
  if (buyerMarketIds && buyerMarketIds.length > 0) {
    candidates = buyerMarketIds.filter((id) => candidates.includes(id));
  }
  if (marketIdCookie && candidates.includes(marketIdCookie)) {
    return marketIdCookie;
  }
  return candidates[0] ?? null;
}
