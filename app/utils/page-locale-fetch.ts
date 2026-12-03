import { parseLocaleMarketPrefix } from '#shared/utils/locale-market';
import { PAGE_IDENTITY_HEADER } from '#shared/utils/page-identity';
import { isOwnApiCall } from './api-refusal';

/** The market id the server resolved for a page, with the alias it was for. */
export interface PageMarket {
  id: string;
  alias: string;
}

interface PageLocation {
  origin: string;
  pathname: string;
  /** The market the page was rendered for; null when unknown. */
  market?: PageMarket | null;
}

/**
 * The fetch input with the locale of the page's URL added as `?locale=`, and
 * the page's market id as `?market=`, for a call to our own `/api` routes on
 * this site (ADR-026). A value the call names itself is kept. Any other call,
 * a page without a prefix and a `Request` object are left as they are.
 */
export function withPageLocale<T extends RequestInfo | URL>(
  input: T,
  page: PageLocation,
): T {
  if (typeof input !== 'string' && !(input instanceof URL)) return input;
  const pair = parseLocaleMarketPrefix(page.pathname);
  if (!pair) return input;

  const url = new URL(input, page.origin);
  if (url.origin !== page.origin || !url.pathname.startsWith('/api/')) {
    return input;
  }
  // The id holds only for the alias it was resolved for; after a client
  // navigation to another alias, the URL's alias goes instead.
  const market = !page.market
    ? undefined
    : page.market.alias === pair.market
      ? page.market.id
      : pair.market;
  const addLocale = !url.searchParams.has('locale');
  const addMarket = !!market && !url.searchParams.has('market');
  if (!addLocale && !addMarket) return input;
  if (addLocale) url.searchParams.set('locale', pair.locale);
  if (addMarket) url.searchParams.set('market', market!);

  if (input instanceof URL) return url as T;
  return (
    input.startsWith('/') ? `${url.pathname}${url.search}${url.hash}` : url.href
  ) as T;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const IDENTITY_CHECK = '/api/auth/identity';

/**
 * The fetch options with the page's identity added, for a write to our own
 * `/api` routes and for the identity check. The server refuses a write when
 * another tab changed who is signed in. Any other call, a page whose identity
 * is unknown, and a `Request` object are left as they are.
 */
export function withPageIdentity(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  identity: () => string | null,
  origin: string,
): RequestInit | undefined {
  if (typeof input !== 'string' && !(input instanceof URL)) return init;
  if (!isOwnApiCall(input, origin)) return init;
  const method = (init?.method ?? 'GET').toUpperCase();
  const isCheck = new URL(input, origin).pathname === IDENTITY_CHECK;
  if (SAFE_METHODS.has(method) && !isCheck) return init;
  const value = identity();
  if (!value) return init;
  const headers = new Headers(init?.headers);
  headers.set(PAGE_IDENTITY_HEADER, value);
  return { ...init, headers };
}

/**
 * Sends the current page's locale and market id, and for a write its
 * identity, with every fetch to our own `/api` routes. The cookies cannot
 * carry them: they hold the choice of the last page any tab loaded, and the
 * browser caches an answer by its URL.
 */
export function sendPageLocaleWithFetch(
  target: { fetch: typeof fetch },
  page: () => PageLocation,
  identity: () => string | null = () => null,
): void {
  const original = target.fetch;
  target.fetch = (input, init) => {
    const current = page();
    return original(
      withPageLocale(input, current),
      withPageIdentity(input, init, identity, current.origin),
    );
  };
}
