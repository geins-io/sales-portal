import type { H3Event } from 'h3';
import { isChannelMarketId } from './market-id';

/** Adds `Cookie` to the response's `Vary`, keeping what is there. */
function varyOnCookie(event: H3Event): void {
  const current = getResponseHeader(event, 'Vary');
  const vary = [current ?? '']
    .flat()
    .join(',')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (
    !vary.some((entry) => entry === '*' || entry.toLowerCase() === 'cookie')
  ) {
    vary.push('Cookie');
  }
  setResponseHeader(event, 'Vary', vary.join(', '));
}

/**
 * Lets the browser reuse a signed-in answer for `seconds`, only while it sends
 * the same cookies. The URL names no buyer or company, so without `Vary:
 * Cookie` the next sign-in, or a rep's next customer, in this browser would
 * get this answer. Appends to a `Vary` already set.
 */
export function setPrivateCache(event: H3Event, seconds: number): void {
  setResponseHeader(
    event,
    'Cache-Control',
    `private, max-age=${seconds}, must-revalidate`,
  );
  varyOnCookie(event);
}

/**
 * For an answer cached by URL that depends on the market: `Vary: Cookie`
 * unless the call names a channel market id in `?market=`. Without one, the
 * market comes from the `market` and `market-id` cookies (`getRequestMarket`),
 * which the URL does not show. Pages name the id on every call (ADR-026), so
 * their answers stay shared.
 */
export function varyByMarketCookies(event: H3Event): void {
  const markets = event.context.channelMarkets;
  const named = getQuery(event)?.market as string | undefined;
  if (markets && isChannelMarketId(markets, named)) return;
  varyOnCookie(event);
}
