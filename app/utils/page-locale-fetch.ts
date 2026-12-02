import { parseLocaleMarketPrefix } from '#shared/utils/locale-market';
import { PAGE_IDENTITY_HEADER } from '#shared/utils/page-identity';
import { isOwnApiCall } from './api-refusal';

interface PageLocation {
  origin: string;
  pathname: string;
}

/**
 * The fetch input with the locale of the page's URL added as `?locale=`, for
 * a call to our own `/api` routes on this site. The market is not added: it
 * binds the currency and stays the cookie's. Any other call, one that names
 * its own locale, a page without a prefix and a `Request` object are left as
 * they are.
 */
export function withPageLocale<T extends RequestInfo | URL>(
  input: T,
  page: PageLocation,
): T {
  if (typeof input !== 'string' && !(input instanceof URL)) return input;
  const pair = parseLocaleMarketPrefix(page.pathname);
  if (!pair) return input;

  const url = new URL(input, page.origin);
  if (
    url.origin !== page.origin ||
    !url.pathname.startsWith('/api/') ||
    url.searchParams.has('locale')
  ) {
    return input;
  }
  url.searchParams.set('locale', pair.locale);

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
 * Sends the current page's locale, and for a write its identity, with every
 * fetch to our own `/api` routes. The cookie cannot carry the locale: it holds the language of the last page any tab
 * loaded, and the browser caches an answer by its URL.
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
