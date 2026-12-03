import type { TenantConfig } from '#shared/types/tenant-config';
import { COOKIE_NAMES } from '#shared/constants/storage';
import { aliasOfMarket, type ChannelMarket } from '../../utils/market-id';

/**
 * Dev-only debug endpoint that returns current cookie state and tenant context.
 *
 * GET /api/debug/cookies
 *
 * Returns 404 in production builds.
 */
export default defineEventHandler((event) => {
  if (!import.meta.dev) {
    throw createError({ statusCode: 404, statusMessage: 'Not Found' });
  }

  const locale = getCookie(event, COOKIE_NAMES.LOCALE);
  const market = getCookie(event, COOKIE_NAMES.MARKET);
  const marketId = getCookie(event, COOKIE_NAMES.MARKET_ID);
  const tenantId = getCookie(event, COOKIE_NAMES.TENANT_ID);
  const cartId = getCookie(event, COOKIE_NAMES.CART_ID);

  const tenant = event.context.tenant as
    { hostname?: string; tenantId?: string; config?: TenantConfig } | undefined;

  const config = tenant?.config;
  const channelSettings = config?.channelSettings;

  const availableLocales = channelSettings?.locales ?? [];
  const availableMarkets = channelSettings?.markets ?? [];

  // Extract short locale codes for comparison
  const validShortLocales = availableLocales
    .map((l) => l.split('-')[0])
    .filter((s): s is string => !!s && /^[a-z]{2}$/.test(s));

  const localeValid = !locale || validShortLocales.includes(locale);
  const marketValid = !market || availableMarkets.includes(market);
  // A market id is valid when it is one of the channel's markets and shares
  // the `market` cookie's alias. Unknown without the channel markets.
  const channelMarkets: ChannelMarket[] | undefined =
    event.context.channelMarkets;
  const marketIdValid =
    !marketId || !channelMarkets
      ? true
      : aliasOfMarket(channelMarkets, marketId) === (market ?? null);

  return {
    cookies: {
      locale: locale ?? null,
      market: market ?? null,
      'market-id': marketId ?? null,
      tenant_id: tenantId ?? null,
      cart_id: cartId ?? null,
    },
    tenant: {
      resolvedId: tenant?.tenantId ?? null,
      hostname: tenant?.hostname ?? null,
    },
    supported: {
      locales: availableLocales,
      markets: availableMarkets,
      marketIds: channelMarkets?.map((m) => m.id) ?? null,
    },
    valid: {
      locale: localeValid,
      market: marketValid,
      marketId: marketIdValid,
      all: localeValid && marketValid && marketIdValid,
    },
  };
});
