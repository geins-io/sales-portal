import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

// The request's cookies; a delete removes the cookie from the jar, as the
// browser does once the response arrives.
const jar = new Map<string, string>();
const deleteCookie = vi.fn((_event: H3Event, name: string) => {
  jar.delete(name);
});
// expirePartitionedAuthToken edits the response's Set-Cookie list, which
// this test's event does not carry.
vi.stubGlobal('getResponseHeader', () => undefined);
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('splitCookiesString', () => []);
vi.stubGlobal('deleteCookie', deleteCookie);
vi.stubGlobal('setCookie', (_event: H3Event, name: string, value: string) => {
  jar.set(name, value);
});
vi.stubGlobal('getCookie', (_event: H3Event, name: string) => jar.get(name));
vi.stubGlobal(
  'defineEventHandler',
  (fn: (...args: unknown[]) => unknown) => fn,
);

const mockLogout = vi.fn();
vi.mock('../../../../server/services/auth', () => ({
  logout: (...args: unknown[]) => mockLogout(...args),
}));

// The cookie helpers and the session lookup run for real, so the test sees
// which cookies go and which token the route reads.
const cookies = await import('../../../../server/utils/cookies');
const { getSessionToken, sessionTokenOrRefuse } =
  await import('../../../../server/utils/session');
vi.stubGlobal('clearAuthCookies', cookies.clearAuthCookies);
vi.stubGlobal('clearSpoofedByCookie', cookies.clearSpoofedByCookie);
vi.stubGlobal('clearCartCookie', cookies.clearCartCookie);
vi.stubGlobal('getCartCookie', cookies.getCartCookie);
vi.stubGlobal('getSessionToken', getSessionToken);
vi.stubGlobal('sessionTokenOrRefuse', sessionTokenOrRefuse);

const handler = (await import('../../../../server/api/auth/logout.post'))
  .default;

/** The session middleware skips this route, so the event carries no session. */
const EVENT = { context: {} } as H3Event;

const SID_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const A = 'buyer-a';
const B = 'buyer-b';

/** A sign-in token as Geins issues it, expired: it still names the buyer. */
function tokenFor(sid: string): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part({ [SID_CLAIM]: sid, MemberId: '2', exp: 1 })}.signature`;
}

function deleted(): string[] {
  return deleteCookie.mock.calls.map((call) => call[1] as string);
}

describe('POST /api/auth/logout', () => {
  beforeEach(() => {
    jar.clear();
    deleteCookie.mockClear();
    mockLogout.mockReset().mockResolvedValue(undefined);
  });

  it("drops the buyer's cart from the browser, so the next buyer never gets it", async () => {
    jar.set('cart_id', 'cart-a');

    await handler(EVENT);

    expect(deleteCookie).toHaveBeenCalledWith(EVENT, 'cart_id', { path: '/' });
  });

  it('notes the cart for the buyer signing out, so the next sign-in gives it back', async () => {
    jar.set('auth_token', tokenFor(A));
    jar.set('cart_id', 'cart-a');

    await handler(EVENT);

    expect(jar.get('cart_owner')).toBe(`${A}|cart-a`);
    expect(jar.has('cart_id')).toBe(false);
  });

  it("moves the buyer's own entry to the front", async () => {
    jar.set('auth_token', tokenFor(A));
    jar.set('cart_id', 'cart-a');
    jar.set('cart_owner', `${B}|cart-b,${A}|cart-a`);

    await handler(EVENT);

    expect(jar.get('cart_owner')).toBe(`${A}|cart-a,${B}|cart-b`);
  });

  it('leaves a cart noted for another buyer as it is, and still drops it from the browser', async () => {
    jar.set('auth_token', tokenFor(A));
    jar.set('cart_id', 'cart-b');
    jar.set('cart_owner', `${B}|cart-b`);

    await handler(EVENT);

    expect(jar.get('cart_owner')).toBe(`${B}|cart-b`);
    expect(jar.has('cart_id')).toBe(false);
  });

  it('notes nothing without a token, and still drops the cart', async () => {
    jar.set('cart_id', 'cart-a');

    await handler(EVENT);

    expect(jar.has('cart_owner')).toBe(false);
    expect(jar.has('cart_id')).toBe(false);
  });

  it('notes nothing for a token without a buyer id, and still drops the cart', async () => {
    jar.set('auth_token', 'not-a-token');
    jar.set('cart_id', 'cart-a');

    await handler(EVENT);

    expect(jar.has('cart_owner')).toBe(false);
    expect(jar.has('cart_id')).toBe(false);
  });

  it('notes nothing when the browser has no cart', async () => {
    jar.set('auth_token', tokenFor(A));

    await handler(EVENT);

    expect(jar.has('cart_owner')).toBe(false);
  });

  it('clears the session cookies as before', async () => {
    await handler(EVENT);

    expect(deleted()).toEqual(
      expect.arrayContaining([
        'auth_token',
        'refresh_token',
        'session_only',
        'geins-spoofed-by',
      ]),
    );
  });

  it("ends a rep's customer session with the rep's own login", async () => {
    await handler(EVENT);

    expect(deleted()).toContain('sales_rep_session');
  });

  it("notes a customer session's cart for that company, not for the rep", async () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const jwt = (claims: object) =>
      `${part({ alg: 'HS256' })}.${part(claims)}.signature`;
    jar.set('auth_token', jwt({ [SID_CLAIM]: 'rep', SalesRepId: '2', exp: 1 }));
    jar.set(
      'sales_rep_session',
      jwt({
        [SID_CLAIM]: 'rep',
        SalesRepId: '2',
        MemberId: '3',
        SalesRepSession: 'True',
        exp: Math.floor(Date.now() / 1000) + 600,
      }),
    );
    jar.set('cart_id', 'cart-3');

    await handler(EVENT);

    expect(jar.get('cart_owner')).toBe('rep_3|cart-3');
  });

  it('signs out at Geins too', async () => {
    await handler(EVENT);

    expect(mockLogout).toHaveBeenCalledWith(EVENT);
  });

  it('leaves a running CMS preview: it is no sign-in of its own', async () => {
    jar.set('cms_preview_token', 'preview-jwt');
    jar.set('preview_mode', 'true');

    await handler(EVENT);

    expect(deleted()).not.toContain('cms_preview_token');
    expect(deleted()).not.toContain('preview_mode');
  });

  it('drops the cart even when the sign-out call to Geins fails', async () => {
    jar.set('auth_token', tokenFor(A));
    jar.set('cart_id', 'cart-a');
    mockLogout.mockRejectedValue(new Error('upstream down'));

    await expect(handler(EVENT)).resolves.toEqual({
      success: true,
      identity: 'anon',
    });
    expect(jar.has('cart_id')).toBe(false);
    expect(jar.get('cart_owner')).toBe(`${A}|cart-a`);
  });

  it('answers the anonymous identity, which the page adopts before it leaves', async () => {
    jar.set('auth_token', tokenFor(A));

    expect(await handler(EVENT)).toEqual({ success: true, identity: 'anon' });
  });
});
