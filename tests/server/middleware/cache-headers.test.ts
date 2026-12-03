import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

const cookies: Record<string, string | undefined> = {};
const headers: Record<string, string> = {};
let query: Record<string, string> = {};

const getCookieMock = vi.fn((_event: unknown, name: string) => cookies[name]);
const getQueryMock = vi.fn(() => query);
const setHeaderMock = vi.fn((_event: unknown, name: string, value: string) => {
  headers[name.toLowerCase()] = value;
});

vi.stubGlobal('defineEventHandler', (fn: (e: H3Event) => unknown) => fn);
vi.stubGlobal('getCookie', getCookieMock);
vi.stubGlobal('getQuery', getQueryMock);
vi.stubGlobal('setHeader', setHeaderMock);

vi.mock('#shared/constants/storage', () => ({
  COOKIE_NAMES: {
    PREVIEW_MODE: 'preview_mode',
    CMS_PREVIEW_TOKEN: 'cms_preview_token',
    AUTH_TOKEN: 'auth_token',
    REFRESH_TOKEN: 'refresh_token',
  },
}));

let middleware: (event: H3Event) => unknown;

beforeEach(async () => {
  /* eslint-disable @typescript-eslint/no-dynamic-delete */
  for (const k of Object.keys(cookies)) delete cookies[k];
  for (const k of Object.keys(headers)) delete headers[k];
  /* eslint-enable @typescript-eslint/no-dynamic-delete */
  query = {};
  vi.resetModules();
  middleware = (await import('../../../server/middleware/cache-headers'))
    .default as unknown as (event: H3Event) => unknown;
});

function run(path: string, context: Record<string, unknown> = {}) {
  return middleware({ path, context } as unknown as H3Event);
}

describe('cache-headers middleware', () => {
  it('caches normal page responses at the CDN', () => {
    run('/sv/sv/');
    expect(headers['cache-control']).toBe(
      'public, s-maxage=60, stale-while-revalidate=600',
    );
    expect(headers['vary']).toBe('host, accept-encoding');
  });

  it('skips api routes entirely', () => {
    run('/api/config');
    expect(headers['cache-control']).toBeUndefined();
    expect(headers['vary']).toBeUndefined();
  });

  it('skips Nuxt internal asset routes', () => {
    run('/_nuxt/foo.js');
    expect(headers['cache-control']).toBeUndefined();
  });

  it('store-settings preview cookie alone does NOT disable CDN caching', () => {
    cookies.store_settings_preview = 'true';
    run('/sv/sv/');
    expect(headers['cache-control']).toBe(
      'public, s-maxage=60, stale-while-revalidate=600',
    );
  });

  it('marks CMS preview-cookie requests as uncacheable', () => {
    cookies.preview_mode = 'true';
    run('/sv/sv/');
    expect(headers['cache-control']).toBe('private, no-store');
  });

  it('marks a request carrying a CMS preview token as uncacheable', () => {
    cookies.cms_preview_token = 'preview-jwt';
    run('/sv/sv/');
    expect(headers['cache-control']).toBe('private, no-store');
  });

  it('marks ?preview=1 requests as uncacheable even without cookie', () => {
    query = { preview: '1' };
    run('/sv/sv/');
    expect(headers['cache-control']).toBe('private, no-store');
  });

  it('marks a page request with a session as uncacheable', () => {
    run('/se/sv/portal', {
      session: {
        status: 'active',
        tokens: { authToken: 'buyer-token', refreshToken: 'buyer-refresh' },
      },
    });
    expect(headers['cache-control']).toBe('private, no-store');
    expect(headers['vary']).toBeUndefined();
  });

  it('marks a page request carrying an auth cookie as uncacheable when the session was not decided', () => {
    cookies.auth_token = 'buyer-token';
    run('/se/sv/portal');
    expect(headers['cache-control']).toBe('private, no-store');
  });

  it('keeps the CDN headers for an anonymous page request', () => {
    run('/se/sv/', { session: { status: 'anonymous' } });
    expect(headers['cache-control']).toBe(
      'public, s-maxage=60, stale-while-revalidate=600',
    );
    expect(headers['vary']).toBe('host, accept-encoding');
  });

  it('marks an expired session as uncacheable: the response carries the cookie deletions', () => {
    cookies.refresh_token = 'dead-refresh';
    run('/se/sv/', { session: { status: 'expired' } });
    expect(headers['cache-control']).toBe('private, no-store');
  });
});

// Markets that share an alias share the URL; the HTML then depends on the
// market-id cookie, which a shared cache does not see.
describe('cache-headers middleware and a shared alias', () => {
  const tenant = (markets: string[]) => ({
    tenant: { config: { channelSettings: { markets } } },
  });

  it('keeps a page whose alias names two markets out of shared caches', () => {
    run('/dk/da/', {
      ...tenant(['se', 'dk', 'dk']),
      localeMarket: { market: 'dk', locale: 'da' },
    });
    expect(headers['cache-control']).toBe('private, no-cache');
  });

  it('caches a page whose alias names one market, as before', () => {
    run('/se/sv/', {
      ...tenant(['se', 'dk', 'dk']),
      localeMarket: { market: 'se', locale: 'sv' },
    });
    expect(headers['cache-control']).toBe(
      'public, s-maxage=60, stale-while-revalidate=600',
    );
  });

  it('caches a page without a prefix, as before', () => {
    run('/some-page', tenant(['se', 'dk', 'dk']));
    expect(headers['cache-control']).toBe(
      'public, s-maxage=60, stale-while-revalidate=600',
    );
  });

  it('caches a page when the tenant lists no markets, as before', () => {
    run('/dk/da/', {
      tenant: { config: {} },
      localeMarket: { market: 'dk', locale: 'da' },
    });
    expect(headers['cache-control']).toBe(
      'public, s-maxage=60, stale-while-revalidate=600',
    );
  });
});
