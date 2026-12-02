import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

/**
 * A page reloaded after a sign-out elsewhere: the session middleware, the
 * session decision, `/api/auth/me` and `/api/auth/identity` run for real on
 * the browser's cookies alone. Only Geins is out of reach, and asking it at
 * all fails the test.
 */

type AnyFn = (...args: unknown[]) => unknown;

const jar = new Map<string, string>();
const responseHeaders = new Map<string, string>();
vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal('getCookie', (_event: H3Event, name: string) => jar.get(name));
vi.stubGlobal('setCookie', (_e: H3Event, name: string, value: string) =>
  jar.set(name, value),
);
vi.stubGlobal('deleteCookie', (_e: H3Event, name: string) => jar.delete(name));
vi.stubGlobal('getResponseHeader', () => undefined);
vi.stubGlobal('splitCookiesString', () => []);
vi.stubGlobal('setResponseHeader', (_e: H3Event, name: string, value: string) =>
  responseHeaders.set(name, value),
);

const geins = vi.fn(() => {
  throw new Error('Geins was asked');
});
vi.mock('../../server/services/auth', () => ({
  getUser: geins,
  login: geins,
  logout: geins,
  refresh: geins,
}));
vi.mock('../../server/services/sales-rep', () => ({
  getSalesRep: geins,
  startSalesRepSession: geins,
}));
vi.mock('../../server/utils/buyer-market-resolver', () => ({
  resolveBuyerMarket: geins,
}));

const auth = await import('../../server/utils/auth');
const cookies = await import('../../server/utils/cookies');
const errors = await import('../../server/utils/errors');
vi.stubGlobal('resolveSession', auth.resolveSession);
vi.stubGlobal('optionalAuth', auth.optionalAuth);
vi.stubGlobal('decodeJwtPayload', auth.decodeJwtPayload);
vi.stubGlobal('isExpiringSoon', auth.isExpiringSoon);
vi.stubGlobal('getAuthCookies', cookies.getAuthCookies);
vi.stubGlobal('clearAuthCookies', cookies.clearAuthCookies);
vi.stubGlobal('getSpoofedByCookie', cookies.getSpoofedByCookie);
vi.stubGlobal('getPreviewCookie', cookies.getPreviewCookie);
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);

const session = (await import('../../server/middleware/00.session'))
  .default as AnyFn;
const me = (await import('../../server/api/auth/me.get')).default as AnyFn;
const identity = (await import('../../server/api/auth/identity.get'))
  .default as AnyFn;

function request(path: string, headers: Record<string, string> = {}) {
  return {
    path,
    method: 'GET',
    context: { tenant: { hostname: 'sonoralab.litium.test' } },
    node: { req: { headers } },
  } as unknown as H3Event;
}

/** What a page load and its identity check answer on these cookies. */
async function reloadedPage() {
  const page = request('/api/auth/me');
  await session(page);
  const answer = (await me(page)) as { user: unknown; identity: unknown };
  const check = request('/api/auth/identity', {
    'x-portal-identity': String(answer.identity),
  });
  await session(check);
  return { answer, check: await identity(check) };
}

const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(claims)}.sig`;
}

beforeEach(() => {
  jar.clear();
  responseHeaders.clear();
  geins.mockClear();
});

describe('a page reloaded after a sign-out in another tab', () => {
  it('is rendered anon, and its check answers unchanged', async () => {
    const { answer, check } = await reloadedPage();

    expect(answer).toEqual({ user: null, identity: 'anon' });
    expect(check).toEqual({ changed: false });
    expect(geins).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a stale sales_rep_session',
      () =>
        jar.set(
          'sales_rep_session',
          jwt({
            [SID]: 'rep',
            SalesRepId: '2',
            MemberId: '3',
            SalesRepSession: 'True',
            exp: 1,
          }),
        ),
    ],
    [
      'a stale sales_rep_company',
      () => jar.set('sales_rep_company', '3|lost|Sonora Lab AB'),
    ],
    [
      'both',
      () => {
        jar.set(
          'sales_rep_session',
          jwt({
            [SID]: 'rep',
            SalesRepId: '2',
            MemberId: '3',
            SalesRepSession: 'True',
            exp: 1,
          }),
        );
        jar.set('sales_rep_company', '3|active|Sonora Lab AB');
      },
    ],
  ])('with %s and no auth cookie: anon, unchanged', async (_label, arrange) => {
    arrange();

    const { answer, check } = await reloadedPage();

    expect(answer).toEqual({ user: null, identity: 'anon' });
    expect(check).toEqual({ changed: false });
    expect(geins).not.toHaveBeenCalled();
  });
});
