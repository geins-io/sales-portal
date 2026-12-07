import type { H3Event } from 'h3';
import {
  buildConfiguratorRequestContext,
  getConfiguratorBackend,
  type ConfiguratorBackend,
  type ConfiguratorContext,
} from '../services/configurator';
import { canConfigureServer } from './feature-access';
import { assertCommerceMode } from './catalog-mode';
import { getChannelMarkets } from './channel-markets';
import {
  isChannelMarketId,
  quotationMarketId,
  type MarketRef,
} from './market-id';

// ---------------------------------------------------------------------------
// What every configuration route does before it does anything else.
//
// Written once rather than in every route: the gate is the part that must not
// drift between the routes, and it is checked before any body is read so that
// a guest gets the same 404 for a malformed request as for a well-formed one.
// ---------------------------------------------------------------------------

export interface ConfiguratorRoute {
  backend: ConfiguratorBackend;
  ctx: ConfiguratorContext;
}

export async function requireConfigurator(
  event: H3Event,
): Promise<ConfiguratorRoute> {
  // A configuration is per session and priced per customer.
  setResponseHeader(event, 'Cache-Control', 'private, no-store');

  if (!(await canConfigureServer(event))) {
    // 404 rather than 403: a guest is not told that the feature exists.
    throw createAppError(ErrorCode.NOT_FOUND, 'No configurator on this tenant');
  }

  assertCommerceMode(event);

  return {
    backend: getConfiguratorBackend(event),
    ctx: await inNamedMarket(
      event,
      await buildConfiguratorRequestContext(event),
    ),
  };
}

/**
 * The channel's markets, read here when the middleware's read failed: a
 * market id is never dropped for the cookie's market. Kept on the context, as
 * the middleware does, since the request's later Geins calls resolve the
 * market from it too.
 */
async function channelMarketsOf(event: H3Event): Promise<readonly MarketRef[]> {
  event.context.channelMarkets ??= await getChannelMarkets(event);
  return event.context.channelMarkets;
}

function withMarket(
  ctx: ConfiguratorContext,
  marketId: string,
): ConfiguratorContext {
  return ctx.sdk
    ? { ...ctx, sdk: { ...ctx.sdk, channel: { ...ctx.sdk.channel, marketId } } }
    : ctx;
}

/**
 * The context in the market a call names by id. A session's currency is fixed
 * at its start, so a draft line's session is driven in the draft's market,
 * which the page names; one the channel does not hold is refused.
 */
async function inNamedMarket(
  event: H3Event,
  ctx: ConfiguratorContext,
): Promise<ConfiguratorContext> {
  const named = getQuery(event).market;
  if (typeof named !== 'string' || !named.includes('|')) return ctx;
  if (!isChannelMarketId(await channelMarketsOf(event), named)) {
    throw createAppError(
      ErrorCode.BAD_REQUEST,
      `'${named}' is not a market of this channel`,
    );
  }
  return withMarket(ctx, named);
}

/**
 * The context in a request draft's own market, which is the only one Geins
 * takes a configuration onto the draft from. A draft this storefront cannot
 * place is not edited here.
 */
export async function inQuotationMarket(
  event: H3Event,
  ctx: ConfiguratorContext,
  quotation: { channelId?: string; marketId?: string },
): Promise<{ ctx: ConfiguratorContext; marketId: string }> {
  const marketId = quotationMarketId(
    await channelMarketsOf(event),
    ctx.sdk?.channel.channelId,
    quotation,
  );
  if (!marketId) {
    throw createAppError(
      ErrorCode.QUOTE_LINE_NOT_EDITABLE,
      `A draft in market ${quotation.marketId} of channel ${quotation.channelId}`,
    );
  }
  return { ctx: withMarket(ctx, marketId), marketId };
}

/**
 * An absent id is handed to the backend as an empty one, which answers the
 * ordinary 404. Nitro cannot route a request here without it; inventing a
 * second error path for the impossible case would only add one nothing tests.
 */
export function configurationIdFrom(event: H3Event): string {
  return getRouterParam(event, 'id') ?? '';
}
