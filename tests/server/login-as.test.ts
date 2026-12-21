import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { H3Event } from 'h3';

const mockCopyCart = vi.fn();
vi.mock('../../server/services/cart', () => ({
  copyCart: (...args: unknown[]) => mockCopyCart(...args),
}));

vi.mock('../../server/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const setCookieMock = vi.fn();
const getCookieMock = vi.fn();
const deleteCookieMock = vi.fn();
const getQueryMock = vi.fn();
const sendRedirectMock = vi.fn();
const createAppErrorMock = vi.fn((code: string, message: string) => {
  const err = new Error(message);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (err as any).statusCode = code === 'BAD_REQUEST' ? 400 : 500;
  return err;
});

// expirePartitionedAuthToken edits the response's Set-Cookie list, which
// this test's event does not carry.
vi.stubGlobal('getResponseHeader', () => undefined);
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('splitCookiesString', () => []);
vi.stubGlobal('setCookie', setCookieMock);
vi.stubGlobal('getCookie', getCookieMock);
vi.stubGlobal('deleteCookie', deleteCookieMock);
vi.stubGlobal('getQuery', getQueryMock);
vi.stubGlobal('sendRedirect', sendRedirectMock);
vi.stubGlobal('createAppError', createAppErrorMock);
vi.stubGlobal('ErrorCode', {
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHORIZED: 'UNAUTHORIZED',
  CART_NOT_OWN: 'CART_NOT_OWN',
});
vi.stubGlobal(
  'defineEventHandler',
  (fn: (...args: unknown[]) => unknown) => fn,
);

const cookieUtils = await import('../../server/utils/cookies');
const { setSpoofedByCookie, getSpoofedByCookie, clearSpoofedByCookie } =
  cookieUtils;

// Stub Nuxt auto-imports used by the endpoint
vi.stubGlobal('clearAuthCookies', cookieUtils.clearAuthCookies);
vi.stubGlobal('setLoginAsAuthToken', cookieUtils.setLoginAsAuthToken);
vi.stubGlobal(
  'expirePartitionedAuthToken',
  cookieUtils.expirePartitionedAuthToken,
);
vi.stubGlobal('setSpoofedByCookie', cookieUtils.setSpoofedByCookie);

const mockEvent = {} as H3Event;

/**
 * Re-stub all globals after vi.resetModules() and re-import the endpoint.
 * Returns the handler function.
 */
async function importHandler() {
  vi.resetModules();
  vi.stubGlobal('setCookie', setCookieMock);
  vi.stubGlobal('getCookie', getCookieMock);
  vi.stubGlobal('deleteCookie', deleteCookieMock);
  vi.stubGlobal('getQuery', getQueryMock);
  vi.stubGlobal('sendRedirect', sendRedirectMock);
  vi.stubGlobal('createAppError', createAppErrorMock);
  vi.stubGlobal('ErrorCode', {
    BAD_REQUEST: 'BAD_REQUEST',
    UNAUTHORIZED: 'UNAUTHORIZED',
    CART_NOT_OWN: 'CART_NOT_OWN',
  });
  vi.stubGlobal(
    'defineEventHandler',
    (fn: (...args: unknown[]) => unknown) => fn,
  );

  // Re-import cookies so auto-import stubs point to fresh module using our mocks
  const freshCookies = await import('../../server/utils/cookies');
  vi.stubGlobal('clearAuthCookies', freshCookies.clearAuthCookies);
  vi.stubGlobal('setLoginAsAuthToken', freshCookies.setLoginAsAuthToken);
  vi.stubGlobal(
    'expirePartitionedAuthToken',
    freshCookies.expirePartitionedAuthToken,
  );
  vi.stubGlobal('setSpoofedByCookie', freshCookies.setSpoofedByCookie);
  vi.stubGlobal('clearCartCookie', freshCookies.clearCartCookie);
  vi.stubGlobal('setCartCookie', freshCookies.setCartCookie);
  vi.stubGlobal('getCartCookie', freshCookies.getCartCookie);

  const mod = await import('../../server/api/auth/login-as.get');
  return mod.default;
}

// Load the real module graph (Sentry, @geins/types, the Geins SDK) once while
// the file is collected: cold, it takes seconds, and inside a test it runs
// against the 5 s test timeout on a busy or slow runner.
await importHandler();

function fakeJwt(payload: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}.fake-signature`;
}

describe('spoofed-by cookie helpers', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('setSpoofedByCookie', () => {
    it('sets geins-spoofed-by cookie with httpOnly: false', () => {
      setSpoofedByCookie(mockEvent, 'admin@geins.io');

      expect(setCookieMock).toHaveBeenCalledWith(
        mockEvent,
        'geins-spoofed-by',
        'admin@geins.io',
        expect.objectContaining({
          httpOnly: false,
          path: '/',
        }),
      );
    });

    it('sets cookie with 1 hour maxAge', () => {
      setSpoofedByCookie(mockEvent, 'admin@geins.io');

      expect(setCookieMock).toHaveBeenCalledWith(
        mockEvent,
        'geins-spoofed-by',
        'admin@geins.io',
        expect.objectContaining({ maxAge: 3600 }),
      );
    });
  });

  describe('getSpoofedByCookie', () => {
    it('returns the cookie value when set', () => {
      getCookieMock.mockReturnValue('admin@geins.io');
      expect(getSpoofedByCookie(mockEvent)).toBe('admin@geins.io');
    });

    it('returns undefined when cookie is not set', () => {
      getCookieMock.mockReturnValue(undefined);
      expect(getSpoofedByCookie(mockEvent)).toBeUndefined();
    });
  });

  describe('clearSpoofedByCookie', () => {
    it('deletes the geins-spoofed-by cookie', () => {
      clearSpoofedByCookie(mockEvent);

      expect(deleteCookieMock).toHaveBeenCalledWith(
        mockEvent,
        'geins-spoofed-by',
        { path: '/' },
      );
    });
  });
});

describe('login-as endpoint', () => {
  beforeEach(() => vi.clearAllMocks());

  describe("the customer's cart, as at a normal sign-in", () => {
    const SID_CLAIM =
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
    const CUSTOMER = 'customer-sid';
    const customerToken = () =>
      fakeJwt({ SpoofedBy: 'admin@geins.io', [SID_CLAIM]: CUSTOMER });

    /** The browser's request cookies for this case. */
    function browserHolds(cookies: Record<string, string>) {
      getCookieMock.mockImplementation(
        (_event: unknown, name: string) => cookies[name],
      );
    }

    async function logInAs(loginToken: string) {
      getQueryMock.mockReturnValue({ loginToken });
      const handler = await importHandler();
      await handler(mockEvent);
    }

    function setTo(name: string): unknown[] {
      return setCookieMock.mock.calls
        .filter((call) => call[1] === name)
        .map((call) => call[2]);
    }

    function deletedCartId(): boolean {
      return deleteCookieMock.mock.calls.some((call) => call[1] === 'cart_id');
    }

    afterEach(() => {
      getCookieMock.mockReset();
      mockCopyCart.mockReset();
    });

    it('gives the customer their noted cart, moved to the front, and drops the guest cart unmerged', async () => {
      browserHolds({
        cart_id: 'guest-cart',
        cart_owner: `other-sid|cart-o,${CUSTOMER}|cart-c`,
      });

      await logInAs(customerToken());

      expect(mockCopyCart).not.toHaveBeenCalled();
      expect(setTo('cart_id')).toEqual(['cart-c']);
      expect(setTo('cart_owner')).toEqual([
        `${CUSTOMER}|cart-c,other-sid|cart-o`,
      ]);
    });

    it("copies a guest cart with the login token, and notes the copy as the customer's", async () => {
      browserHolds({ cart_id: 'guest-cart', cart_owner: 'other-sid|cart-o' });
      mockCopyCart.mockResolvedValue({ id: 'copied-cart' });
      const token = customerToken();

      await logInAs(token);

      expect(mockCopyCart).toHaveBeenCalledWith('guest-cart', mockEvent, token);
      expect(setTo('cart_id')).toEqual(['copied-cart']);
      expect(setTo('cart_owner')).toEqual([
        `${CUSTOMER}|copied-cart,other-sid|cart-o`,
      ]);
    });

    it('gives a new cart when Geins refuses the copy, and leaves the note as it was', async () => {
      const { createAppError, ErrorCode } = await vi.importActual<
        typeof import('../../server/utils/errors')
      >('../../server/utils/errors');
      browserHolds({ cart_id: 'guest-cart', cart_owner: 'other-sid|cart-o' });
      mockCopyCart.mockRejectedValue(createAppError(ErrorCode.CART_NOT_OWN));

      await logInAs(customerToken());

      expect(deletedCartId()).toBe(true);
      expect(setTo('cart_id')).toEqual([]);
      expect(setTo('cart_owner')).toEqual([]);
    });

    it('keeps the cart as it was when the copy fails for any other reason', async () => {
      const { createExternalApiError } = await vi.importActual<
        typeof import('../../server/utils/errors')
      >('../../server/utils/errors');
      browserHolds({ cart_id: 'guest-cart' });
      mockCopyCart.mockRejectedValue(
        createExternalApiError('cart', new Error('502 Bad Gateway')),
      );

      await logInAs(customerToken());

      expect(deletedCartId()).toBe(false);
      expect(setTo('cart_id')).toEqual([]);
    });

    it("gives no cart, and never copies or touches it, when the browser holds another buyer's noted cart", async () => {
      browserHolds({ cart_id: 'cart-o', cart_owner: 'other-sid|cart-o' });

      await logInAs(customerToken());

      expect(mockCopyCart).not.toHaveBeenCalled();
      expect(deletedCartId()).toBe(true);
      expect(setTo('cart_owner')).toEqual([]);
    });

    it('copies as at sign-in, and notes nothing, for a token without a sid', async () => {
      browserHolds({ cart_id: 'guest-cart' });
      mockCopyCart.mockResolvedValue({ id: 'copied-cart' });

      await logInAs(fakeJwt({ SpoofedBy: 'admin@geins.io', MemberId: '2' }));

      expect(setTo('cart_id')).toEqual(['copied-cart']);
      expect(setTo('cart_owner')).toEqual([]);
    });
  });

  it('throws BAD_REQUEST when loginToken is missing', async () => {
    getQueryMock.mockReturnValue({});
    const handler = await importHandler();
    await expect(handler(mockEvent)).rejects.toThrow('Missing loginToken');
  });

  it('throws BAD_REQUEST when loginToken is not a valid JWT format', async () => {
    getQueryMock.mockReturnValue({ loginToken: 'not-a-jwt' });
    const handler = await importHandler();
    await expect(handler(mockEvent)).rejects.toThrow(
      'Invalid loginToken format',
    );
  });

  it('sets auth cookie and spoofed-by cookie for impersonation token', async () => {
    const token = fakeJwt({
      SpoofedBy: 'admin@geins.io',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    getQueryMock.mockReturnValue({ loginToken: token });

    const handler = await importHandler();
    await handler(mockEvent);

    // Should set auth_token cookie
    expect(setCookieMock).toHaveBeenCalledWith(
      mockEvent,
      'auth_token',
      token,
      expect.objectContaining({ httpOnly: true, path: '/' }),
    );

    // Should set spoofed-by cookie
    expect(setCookieMock).toHaveBeenCalledWith(
      mockEvent,
      'geins-spoofed-by',
      'admin@geins.io',
      expect.objectContaining({ httpOnly: false, path: '/' }),
    );
  });

  it('notes an admin name with å, ä and ö as written', async () => {
    getQueryMock.mockReturnValue({
      loginToken: fakeJwt({ SpoofedBy: 'åsa.ärlig@företag.se' }),
    });

    const handler = await importHandler();
    await handler(mockEvent);

    expect(setCookieMock).toHaveBeenCalledWith(
      mockEvent,
      'geins-spoofed-by',
      'åsa.ärlig@företag.se',
      expect.anything(),
    );
  });

  it('answers a token whose payload is not JSON like a regular login token', async () => {
    getQueryMock.mockReturnValue({ loginToken: 'h.bm90IGpzb24.sig' });

    const handler = await importHandler();
    await handler(mockEvent);

    const spoofedCalls = setCookieMock.mock.calls.filter(
      (call: unknown[]) => call[1] === 'geins-spoofed-by',
    );
    expect(spoofedCalls).toHaveLength(0);
  });

  it('sets auth cookie without spoofed-by for regular login token', async () => {
    const token = fakeJwt({
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    getQueryMock.mockReturnValue({ loginToken: token });

    const handler = await importHandler();
    await handler(mockEvent);

    // Should set auth_token
    expect(setCookieMock).toHaveBeenCalledWith(
      mockEvent,
      'auth_token',
      token,
      expect.objectContaining({ httpOnly: true }),
    );

    // Should NOT set spoofed-by
    const spoofedCalls = setCookieMock.mock.calls.filter(
      (call: unknown[]) => call[1] === 'geins-spoofed-by',
    );
    expect(spoofedCalls).toHaveLength(0);
  });

  it("drops the browser's cart, so the customer never lands on another buyer's cart, and keeps the owner note", async () => {
    getQueryMock.mockReturnValue({
      loginToken: fakeJwt({ SpoofedBy: 'admin@geins.io' }),
    });

    const handler = await importHandler();
    await handler(mockEvent);

    expect(deleteCookieMock).toHaveBeenCalledWith(mockEvent, 'cart_id', {
      path: '/',
    });
    expect(deleteCookieMock).not.toHaveBeenCalledWith(
      mockEvent,
      'cart_owner',
      expect.anything(),
    );
  });

  it("leaves the buyers' noted carts as they were", async () => {
    getQueryMock.mockReturnValue({
      loginToken: fakeJwt({ SpoofedBy: 'admin@geins.io' }),
    });
    getCookieMock.mockImplementation((_event: unknown, name: string) =>
      name === 'cart_owner' ? 'buyer-a|cart-a,buyer-b|cart-b' : undefined,
    );

    const handler = await importHandler();
    await handler(mockEvent);

    const touched = [
      ...setCookieMock.mock.calls,
      ...deleteCookieMock.mock.calls,
    ].map((call) => call[1]);
    expect(touched).not.toContain('cart_owner');
    getCookieMock.mockReset();
  });

  it('redirects to /portal by default', async () => {
    const token = fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    getQueryMock.mockReturnValue({ loginToken: token });

    const handler = await importHandler();
    await handler(mockEvent);

    expect(sendRedirectMock).toHaveBeenCalledWith(mockEvent, '/portal', 302);
  });

  it('redirects to custom path from redirect query param', async () => {
    const token = fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    getQueryMock.mockReturnValue({
      loginToken: token,
      redirect: '/dashboard',
    });

    const handler = await importHandler();
    await handler(mockEvent);

    expect(sendRedirectMock).toHaveBeenCalledWith(mockEvent, '/dashboard', 302);
  });

  it('prevents open redirect for an absolute URL', async () => {
    const token = fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    getQueryMock.mockReturnValue({
      loginToken: token,
      redirect: 'https://evil.com',
    });

    const handler = await importHandler();
    await handler(mockEvent);

    expect(sendRedirectMock).toHaveBeenCalledWith(mockEvent, '/portal', 302);
  });

  it('prevents open redirect for a protocol-relative URL', async () => {
    // Regression: `//evil.com` passed the old `startsWith('/') && !includes('://')`
    // check and the browser resolved it as `http://evil.com/`.
    const token = fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    getQueryMock.mockReturnValue({
      loginToken: token,
      redirect: '//evil.com',
    });

    const handler = await importHandler();
    await handler(mockEvent);

    expect(sendRedirectMock).toHaveBeenCalledWith(mockEvent, '/portal', 302);
  });

  it('prevents open redirect for a backslash-prefixed URL', async () => {
    // Some browsers normalise `\` to `/`, so `/\evil.com` becomes `//evil.com`.
    const token = fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    getQueryMock.mockReturnValue({
      loginToken: token,
      redirect: '/\\evil.com',
    });

    const handler = await importHandler();
    await handler(mockEvent);

    expect(sendRedirectMock).toHaveBeenCalledWith(mockEvent, '/portal', 302);
  });
});
