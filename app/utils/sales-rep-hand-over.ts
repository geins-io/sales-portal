import type {
  SalesRepCompany,
  SalesRepSessionStarted,
} from '#shared/types/sales-rep';
import {
  parseLocaleMarketPrefix,
  swapMarketInPath,
} from '#shared/utils/locale-market';

/** `not-yours`: Geins refused the company as not the rep's (any more). */
export type HandOver = 'handed-over' | 'not-yours' | 'failed';

/**
 * Where the rep lands: `to`, or the customer portal in the current page's
 * market and language, moved to `market` when the session answered one.
 */
export function handOverTarget(
  currentPath: string,
  to: string | undefined,
  market: string | null,
): string {
  const prefix = parseLocaleMarketPrefix(currentPath);
  const target =
    to ?? (prefix ? `/${prefix.market}/${prefix.locale}/portal` : '/portal');
  return market && parseLocaleMarketPrefix(target)
    ? swapMarketInPath(target, market)
    : target;
}

/**
 * Starts working for the company the rep chose, then opens `to` (a safe
 * internal path) or the customer portal as a full page load: prices, cart and
 * cached reads belong to the previous company. Also switches company.
 */
export async function handOverToCustomer(
  company: SalesRepCompany,
  to?: string,
): Promise<HandOver> {
  let started: SalesRepSessionStarted;
  try {
    started = await $fetch<SalesRepSessionStarted>('/api/sales-rep/session', {
      method: 'POST',
      body: { companyId: company.id },
    });
  } catch (error) {
    return Reflect.get(Object(error), 'statusCode') === 404
      ? 'not-yours'
      : 'failed';
  }
  await navigateTo(
    handOverTarget(window.location.pathname, to, started.market),
    { external: true },
  );
  return 'handed-over';
}

/**
 * A rep who also buys goes to work at its own company, ending any customer
 * session, then opens the customer portal as a full page load, moved to the
 * own company's market when the server answered one.
 */
export async function handOverToOwnCompany(): Promise<
  Exclude<HandOver, 'not-yours'>
> {
  let answer: { market: string | null };
  try {
    answer = await $fetch<{ market: string | null }>(
      '/api/sales-rep/own-company',
      { method: 'POST' },
    );
  } catch {
    return 'failed';
  }
  await navigateTo(
    handOverTarget(window.location.pathname, undefined, answer.market),
    { external: true },
  );
  return 'handed-over';
}
