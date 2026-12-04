import type { H3Event } from 'h3';
import {
  type BuyerMarketResolution,
  buyerMarketIdForAlias,
  listBuyerMarkets,
  NO_MARKET_MOVE,
  routableBuyerAlias,
} from './buyer-market';
import {
  getMarketCookie,
  getMarketIdCookie,
  setMarketCookie,
  setMarketIdCookie,
} from './cookies';
import * as userService from '../services/user';
import { logger } from './logger';

/**
 * Resolve and persist the market a signed-in buyer lands on, from their own
 * markets (`getUser.availableChannels`, ADR-020). Applied at sign-in, at the
 * start of a rep's customer session, and re-affirmed on `/api/auth/me` so a
 * stale `market-id` heals.
 *
 * The buyer stays on the current market when it is theirs. Otherwise they
 * move to their first market of the current alias, else to their first
 * market, under an alias the tenant lists; with none, they stay. `market`
 * and `marketId` are returned only on a move, so the client reloads only
 * then. Fails open: an unreadable or empty list moves nobody.
 */
export async function resolveBuyerMarket(
  event: H3Event,
  userToken: string,
): Promise<BuyerMarketResolution> {
  const alias =
    getMarketCookie(event) ??
    event.context?.tenant?.config?.channelSettings?.defaultMarket ??
    null;
  const currentId = getMarketIdCookie(event) ?? null;

  // The freshly minted auth cookie is on the response at sign-in, not on the
  // inbound request, so the token is passed explicitly.
  const user = await userService.getUser(userToken, event).catch(() => {
    logger.warn(
      `[buyer-market] user read failed; buyer stays on market ${currentId ?? alias}`,
      { hostname: event.context?.tenant?.hostname },
    );
    return null;
  });
  const markets = listBuyerMarkets(event, user);
  if (!markets) return NO_MARKET_MOVE;

  const ids = markets.map((m) => m.id);
  const stay = { ...NO_MARKET_MOVE, markets: ids };
  const channelMarkets = event.context?.channelMarkets;
  const inAlias = alias
    ? buyerMarketIdForAlias(alias, {
        currentMarketId: currentId,
        buyerMarkets: markets,
        channelMarkets,
      })
    : null;
  if (inAlias && inAlias === currentId) return stay;

  const target = inAlias ? markets.find((m) => m.id === inAlias)! : markets[0]!;
  const targetAlias = inAlias
    ? alias!
    : routableBuyerAlias(target, {
        tenantMarkets: event.context?.tenant?.config?.channelSettings?.markets,
        channelMarkets,
      });
  if (!targetAlias) return stay;
  setMarketIdCookie(event, target.id);
  if (targetAlias !== alias) setMarketCookie(event, targetAlias);
  return { market: targetAlias, marketId: target.id, markets: ids };
}
