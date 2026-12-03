import type { H3Event } from 'h3';

type FetchOptions = {
  query?: Record<string, unknown>;
  params?: Record<string, unknown>;
};

// Nitro's route-typed `$fetch` is too deep for the compiler to compare with a
// plain call (as in `app/utils/internal-fetch.ts`); the wrapper only passes
// requests through, so it is typed by what it does.
type PassThroughFetch = (request: unknown, init?: FetchOptions) => unknown;

/** The query names a call carries itself, in its URL or options. */
function namedParams(url: string, init?: FetchOptions): Set<string> {
  const search = new URLSearchParams(url.split('#')[0]!.split('?')[1] ?? '');
  return new Set([
    ...search.keys(),
    ...Object.keys({ ...init?.params, ...init?.query }),
  ]);
}

/**
 * Sends the locale and market id of a page request with every call its render
 * makes to our own `/api` routes, as `?locale=` and `?market=` (ADR-026).
 *
 * The render calls them through `event.$fetch` (useFetch, internalFetch and
 * useRequestFetch all do), which forwards the cookies the browser sent. Those
 * still hold the language and market of the previous page; the new ones are
 * only set on this response. A call that names its own locale or market
 * keeps it.
 *
 * The market id is read from `resolvedLocaleMarket` when each call is made,
 * because the buyer guard can narrow it after this wrapper is installed.
 * Without one (the channel markets are unknown) no market is sent.
 */
export function sendPageLocaleWithApiCalls(
  event: H3Event,
  locale: string,
): void {
  const pageFetch = event.$fetch as unknown as PassThroughFetch;
  const withPair: PassThroughFetch = (request, init) => {
    if (typeof request !== 'string' || !request.startsWith('/api/')) {
      return pageFetch(request, init);
    }
    const named = namedParams(request, init);
    const marketId = event.context.resolvedLocaleMarket?.marketId;
    const added: Record<string, string> = {};
    if (!named.has('locale')) added.locale = locale;
    if (marketId && !named.has('market')) added.market = marketId;
    if (Object.keys(added).length === 0) return pageFetch(request, init);
    return pageFetch(request, {
      ...init,
      query: { ...added, ...init?.query },
    });
  };
  event.$fetch = withPair as unknown as typeof event.$fetch;
}
