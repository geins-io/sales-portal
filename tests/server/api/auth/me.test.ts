import { describe, it, expect, vi, beforeEach } from 'vitest';
import { eventWithChannelSettings } from '../../mock-event';

type AnyFn = (...args: unknown[]) => unknown;

// ---------------------------------------------------------------------------
// Mock at the SDK boundary
// ---------------------------------------------------------------------------
const mockGetUser = vi.fn();

vi.mock('../../../../server/services/auth', () => ({
  getUser: (...args: unknown[]) => mockGetUser(...args),
}));

// The buyer's markets: getUser.availableChannels, read with the token.
const mockReadUser = vi.fn().mockResolvedValue(null);
vi.mock('../../../../server/services/user', () => ({
  getUser: (...args: unknown[]) => mockReadUser(...args),
}));

/** A buyer whose markets on channel 1|se are these ids. */
function buyerWith(ids: string[]) {
  return {
    availableChannels: [
      {
        channelId: '1|se',
        availableMarkets: ids.map((id) => ({
          id,
          alias: id.split('|')[0]!.toLowerCase(),
        })),
      },
    ],
  };
}

const mockGetSalesRep = vi.fn();
vi.mock('../../../../server/services/sales-rep', () => ({
  getSalesRep: (...args: unknown[]) => mockGetSalesRep(...args),
}));

const mockWarn = vi.fn();
vi.mock('../../../../server/utils/logger', () => ({
  logger: {
    warn: (...args: unknown[]) => mockWarn(...args),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const mockSetMarketCookie = vi.fn();
const mockGetMarketCookie = vi.fn();
const mockSetMarketIdCookie = vi.fn();
const mockGetMarketIdCookie = vi.fn();
vi.mock('../../../../server/utils/cookies', () => ({
  setMarketCookie: (...args: unknown[]) => mockSetMarketCookie(...args),
  getMarketCookie: (...args: unknown[]) => mockGetMarketCookie(...args),
  setMarketIdCookie: (...args: unknown[]) => mockSetMarketIdCookie(...args),
  getMarketIdCookie: (...args: unknown[]) => mockGetMarketIdCookie(...args),
  getSalesRepCompanyCookie: () => null,
  // A rep who also buys works at its own company here; choosing is covered
  // in me-rep-refused.test.ts.
  getSalesRepOwnCookie: () => true,
}));

// ---------------------------------------------------------------------------
// Stub Nitro / h3 auto-imports
// ---------------------------------------------------------------------------
const mockOptionalAuth = vi.fn();
const mockGetPreviewCookie = vi.fn();
const mockGetAuthCookies = vi.fn();
const mockClearAuthCookies = vi.fn();
const mockGetSpoofedByCookie = vi.fn();

vi.stubGlobal('optionalAuth', mockOptionalAuth);
// The refused state has its own tests: me-rep-refused.test.ts.
vi.stubGlobal(
  'resolveSession',
  async (event: import('h3').H3Event) => event.context.session,
);
vi.stubGlobal('getPreviewCookie', mockGetPreviewCookie);
vi.stubGlobal('getAuthCookies', mockGetAuthCookies);
vi.stubGlobal('clearAuthCookies', mockClearAuthCookies);
vi.stubGlobal('getSpoofedByCookie', mockGetSpoofedByCookie);
vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal(
  'createAppError',
  vi.fn((code: string, msg: string) => new Error(`${code}: ${msg}`)),
);
vi.stubGlobal('ErrorCode', {
  UNAUTHORIZED: 'UNAUTHORIZED',
});

// decodeJwtPayload is exported from auth.ts — stub it globally for the handler
const { decodeJwtPayload, isExpiringSoon, EXPIRES_SOON_SECONDS } =
  await import('../../../../server/utils/auth');
vi.stubGlobal('decodeJwtPayload', decodeJwtPayload);
vi.stubGlobal('isExpiringSoon', isExpiringSoon);

// ---------------------------------------------------------------------------
// Import handler AFTER mocks are wired
// ---------------------------------------------------------------------------
const meHandler = (await import('../../../../server/api/auth/me.get'))
  .default as AnyFn;
// The answer without `identity`, which me-rep-refused.test.ts covers.
const handler = async (...args: unknown[]) => {
  const answer = await meHandler(...args);
  if (!answer || typeof answer !== 'object') return answer;
  const { identity: _identity, ...rest } = answer as Record<string, unknown>;
  return rest;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a fake JWT with the given payload. */
function fakeJwt(payload: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}.fake-sig`;
}

let mockEvent = { context: {} } as import('h3').H3Event;

function jwtWithSecondsLeft(secondsLeft: number): string {
  return fakeJwt({ exp: Math.floor(Date.now() / 1000) + secondsLeft });
}

describe('GET /api/auth/me', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEvent = { context: {} } as import('h3').H3Event;
    mockGetPreviewCookie.mockReturnValue(false);
    mockGetSpoofedByCookie.mockReturnValue(undefined);
  });

  // -----------------------------------------------------------------------
  // The SDK's getUser refreshes on its own below EXPIRES_SOON_SECONDS and
  // this handler would discard what it got back
  // -----------------------------------------------------------------------
  it('answers from the rotation when this request rotated, without calling getUser', async () => {
    const rotated = jwtWithSecondsLeft(900);
    mockEvent.context.session = {
      status: 'active',
      tokens: { authToken: rotated, refreshToken: 'rotated-refresh' },
      rotation: {
        succeeded: true,
        tokens: { expiresIn: 900 },
        user: { id: 1, email: 'buyer@example.com' },
      },
    };
    mockOptionalAuth.mockResolvedValue({
      authToken: rotated,
      refreshToken: 'rotated-refresh',
    });

    const result = await handler(mockEvent);

    expect(mockGetUser).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      user: { id: 1, email: 'buyer@example.com' },
      expiresAt: expect.any(String),
    });
  });

  it('calls getUser for a token with time left', async () => {
    const token = jwtWithSecondsLeft(EXPIRES_SOON_SECONDS + 60);
    mockOptionalAuth.mockResolvedValue({
      authToken: token,
      refreshToken: 'refresh-token',
    });
    mockGetUser.mockResolvedValue({
      succeeded: true,
      tokens: { expiresIn: 600 },
      user: { id: 1 },
    });

    await handler(mockEvent);

    expect(mockGetUser).toHaveBeenCalledWith('refresh-token', token, mockEvent);
  });

  it('never hands getUser a token about to expire, and keeps the cookies', async () => {
    // Only reachable when the rotation could not be decided (internal error).
    mockOptionalAuth.mockResolvedValue({
      authToken: jwtWithSecondsLeft(EXPIRES_SOON_SECONDS - 1),
      refreshToken: 'refresh-token',
    });

    const result = await handler(mockEvent);

    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockClearAuthCookies).not.toHaveBeenCalled();
    expect(result).toEqual({ user: null });
  });

  // -----------------------------------------------------------------------
  // Normal flow (non-preview)
  // -----------------------------------------------------------------------
  it('returns user from CRM when not in preview mode', async () => {
    mockOptionalAuth.mockResolvedValue({
      authToken: 'access-token',
      refreshToken: 'refresh-token',
    });
    mockGetUser.mockResolvedValue({
      succeeded: true,
      tokens: { expiresIn: 3600 },
      user: { id: 1, email: 'user@example.com' },
    });

    const result = await handler(mockEvent);

    expect(mockOptionalAuth).toHaveBeenCalledWith(mockEvent);
    expect(result).toEqual({
      user: { id: 1, email: 'user@example.com' },
      expiresAt: expect.any(String),
      market: null,
      marketId: null,
      markets: null,
    });
  });

  it("self-heals the market on session restore to the buyer's own market", async () => {
    mockOptionalAuth.mockResolvedValue({
      authToken: 'access-token',
      refreshToken: 'refresh-token',
    });
    mockGetUser.mockResolvedValue({
      succeeded: true,
      tokens: { expiresIn: 3600 },
      user: { id: 1, email: 'buyer@example.com' },
    });
    mockGetMarketCookie.mockReturnValue('se');
    const eventWithTenant = eventWithChannelSettings({
      channelId: '1|se',
      defaultMarket: 'se',
    });
    mockReadUser.mockResolvedValue(buyerWith(['FI|EUR']));

    const result = await handler(eventWithTenant);

    expect(mockSetMarketCookie).toHaveBeenCalledWith(eventWithTenant, 'fi');
    expect(mockSetMarketIdCookie).toHaveBeenCalledWith(
      eventWithTenant,
      'FI|EUR',
    );
    expect(result).toMatchObject({
      market: 'fi',
      marketId: 'FI|EUR',
      markets: ['FI|EUR'],
    });
  });

  // The client reloads on a returned marketId; it must not on every load.
  it('answers no market when market-id is already one of the buyer markets', async () => {
    mockOptionalAuth.mockResolvedValue({
      authToken: 'access-token',
      refreshToken: 'refresh-token',
    });
    mockGetUser.mockResolvedValue({
      succeeded: true,
      tokens: { expiresIn: 3600 },
      user: { id: 1, email: 'buyer@example.com' },
    });
    mockGetMarketCookie.mockReturnValue('dk');
    mockGetMarketIdCookie.mockReturnValue('DK|EUR');
    mockReadUser.mockResolvedValue(buyerWith(['DK|DKK', 'DK|EUR']));

    const result = await handler(
      eventWithChannelSettings({ channelId: '1|se', defaultMarket: 'se' }),
    );

    expect(result).toMatchObject({
      market: null,
      marketId: null,
      markets: ['DK|DKK', 'DK|EUR'],
    });
    expect(mockSetMarketIdCookie).not.toHaveBeenCalled();
  });

  it('clears the cookies when getUser does not succeed', async () => {
    mockOptionalAuth.mockResolvedValue({
      authToken: 'access-token',
      refreshToken: 'refresh-token',
    });
    mockGetUser.mockResolvedValue({ succeeded: false, user: { id: 1 } });

    const result = await handler(mockEvent);

    expect(result).toEqual({ user: null });
    expect(mockClearAuthCookies).toHaveBeenCalled();
  });

  it('clears the cookies when getUser answers nothing', async () => {
    mockOptionalAuth.mockResolvedValue({
      authToken: 'access-token',
      refreshToken: 'refresh-token',
    });
    mockGetUser.mockResolvedValue(undefined);

    expect(await handler(mockEvent)).toEqual({ user: null });
    expect(mockClearAuthCookies).toHaveBeenCalled();
  });

  // -----------------------------------------------------------------------
  // Sales reps: recognised from the token's SalesRepId claim
  // -----------------------------------------------------------------------
  describe('a sales rep', () => {
    const PROFILE = {
      id: '2',
      name: 'Test Rep',
      email: 'rep@example.com',
      organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
      buysForOwnCompany: false,
    };

    beforeEach(() => {
      // clearAllMocks keeps implementations; an earlier test answers a company.
      mockReadUser.mockResolvedValue(null);
      mockGetMarketCookie.mockReturnValue(undefined);
    });

    function signedInWith(claims: Record<string, unknown>) {
      const token = fakeJwt({
        exp: Math.floor(Date.now() / 1000) + 900,
        ...claims,
      });
      mockOptionalAuth.mockResolvedValue({
        authToken: token,
        refreshToken: 'refresh-token',
      });
      mockGetUser.mockResolvedValue({
        succeeded: true,
        tokens: { expiresIn: 900 },
        user: { userId: 'u-1', username: 'rep@example.com' },
      });
      return token;
    }

    it('asks nothing new for a buyer and answers as before', async () => {
      signedInWith({ MemberId: '2' });

      const result = await handler(mockEvent);

      expect(mockGetSalesRep).not.toHaveBeenCalled();
      expect(result).toEqual({
        user: { userId: 'u-1', username: 'rep@example.com' },
        expiresAt: expect.any(String),
        market: null,
        marketId: null,
        markets: null,
      });
    });

    it('answers when the session ends, from the token lifetime', async () => {
      signedInWith({ SalesRepId: '2' });
      mockGetSalesRep.mockResolvedValue(PROFILE);

      const result = (await handler(mockEvent)) as { expiresAt: string };
      const msLeft = Date.parse(result.expiresAt) - Date.now();

      expect(msLeft).toBeGreaterThan(890_000);
      expect(msLeft).toBeLessThanOrEqual(900_000);
    });

    it('answers no end time when Geins gives no token lifetime', async () => {
      signedInWith({ SalesRepId: '2' });
      mockGetUser.mockResolvedValue({
        succeeded: true,
        user: { userId: 'u-1', username: 'rep@example.com' },
      });
      mockGetSalesRep.mockResolvedValue(PROFILE);

      expect(await handler(mockEvent)).toMatchObject({
        expiresAt: null,
        salesRep: PROFILE,
      });
    });

    it('asks nothing new for an empty SalesRepId', async () => {
      signedInWith({ SalesRepId: '', MemberId: '2' });

      const result = await handler(mockEvent);

      expect(mockGetSalesRep).not.toHaveBeenCalled();
      expect(result).not.toHaveProperty('salesRep');
    });

    it('answers the rep of a rep-only login and asks for no company', async () => {
      const token = signedInWith({ SalesRepId: '2' });
      mockGetSalesRep.mockResolvedValue(PROFILE);

      const result = await handler(mockEvent);

      expect(mockGetSalesRep).toHaveBeenCalledWith(mockEvent, token);
      expect(mockReadUser).not.toHaveBeenCalled();
      expect(result).toEqual({
        user: { userId: 'u-1', username: 'rep@example.com' },
        expiresAt: expect.any(String),
        market: null,
        marketId: null,
        markets: null,
        salesRep: PROFILE,
      });
      expect(mockClearAuthCookies).not.toHaveBeenCalled();
    });

    it('marks the rep unavailable when salesRep fails for a rep-only login, and keeps the session', async () => {
      signedInWith({ SalesRepId: '2' });
      mockGetSalesRep.mockRejectedValue(new Error('Geins down'));

      const result = await handler(mockEvent);

      expect(result).toEqual({
        user: { userId: 'u-1', username: 'rep@example.com' },
        expiresAt: expect.any(String),
        market: null,
        marketId: null,
        markets: null,
        salesRepUnavailable: true,
      });
      expect(mockClearAuthCookies).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledTimes(1);
    });

    it('logs which storefront failed and why', async () => {
      signedInWith({ SalesRepId: '2' });
      mockGetSalesRep.mockRejectedValue(new Error('Geins down'));
      const event = {
        context: { tenant: { hostname: 'shop.example' } },
      } as unknown as import('h3').H3Event;

      await handler(event);

      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('salesRep read failed'),
        { hostname: 'shop.example', error: 'Geins down' },
      );
    });

    it('marks the rep unavailable when Geins answers no rep for a rep-only login', async () => {
      signedInWith({ SalesRepId: '2' });
      mockGetSalesRep.mockResolvedValue(null);
      const event = {
        context: { tenant: { hostname: 'shop.example' } },
      } as unknown as import('h3').H3Event;

      const result = await handler(event);

      expect(result).toMatchObject({ salesRepUnavailable: true });
      expect(result).not.toHaveProperty('salesRep');
      expect(mockWarn).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('no rep'), {
        hostname: 'shop.example',
      });
    });

    it('logs once when Geins answers no rep on a request without a tenant', async () => {
      signedInWith({ SalesRepId: '2' });
      mockGetSalesRep.mockResolvedValue(null);

      await handler(mockEvent);

      expect(mockWarn).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('no rep'), {
        hostname: undefined,
      });
    });

    it('answers the rep and the market for a rep who also buys for their own company', async () => {
      signedInWith({ SalesRepId: '3', MemberId: '4' });
      const repBuyer = { ...PROFILE, id: '3', buysForOwnCompany: true };
      mockGetSalesRep.mockResolvedValue(repBuyer);

      const result = await handler(mockEvent);

      expect(mockReadUser).toHaveBeenCalled();
      expect(result).toMatchObject({ salesRep: repBuyer, market: null });
    });

    it('answers a plain buyer when salesRep fails for a rep who also buys', async () => {
      signedInWith({ SalesRepId: '3', MemberId: '4' });
      mockGetSalesRep.mockRejectedValue(new Error('Geins down'));

      const result = await handler(mockEvent);

      expect(result).toEqual({
        user: { userId: 'u-1', username: 'rep@example.com' },
        expiresAt: expect.any(String),
        market: null,
        marketId: null,
        markets: null,
      });
      expect(mockWarn).toHaveBeenCalledTimes(1);
    });
  });

  describe('a rep working for a customer', () => {
    const NAME_CLAIM =
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';
    const SESSION_COMPANY = {
      id: '3',
      name: 'Example Industri AB',
      customerNumber: '777777',
    };
    const PROFILE = {
      id: '2',
      name: 'Test Rep',
      email: 'rep@example.com',
      organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
      buysForOwnCompany: false,
      sessionCompany: SESSION_COMPANY,
    };

    beforeEach(() => {
      mockReadUser.mockResolvedValue(null);
      mockGetMarketCookie.mockReturnValue(undefined);
      mockGetSalesRep.mockResolvedValue(PROFILE);
    });

    function inSession(secondsLeft: number) {
      const exp = Math.floor(Date.now() / 1000) + secondsLeft;
      const token = fakeJwt({
        [NAME_CLAIM]: 'rep@example.com',
        SalesRepId: '2',
        MemberId: '3',
        CustomerType: '2',
        SalesRepSession: 'True',
        exp,
      });
      mockOptionalAuth.mockResolvedValue({
        authToken: token,
        refreshToken: '',
      });
      return { token, exp };
    }

    it('answers the session from its claims and never calls getUser', async () => {
      const { token, exp } = inSession(3600);

      const result = await handler(mockEvent);

      expect(mockGetUser).not.toHaveBeenCalled();
      expect(mockGetSalesRep).toHaveBeenCalledWith(mockEvent, token);
      expect(result).toEqual({
        user: {
          username: 'rep@example.com',
          customerType: '2',
          memberId: '3',
        },
        expiresAt: new Date(exp * 1000).toISOString(),
        market: null,
        marketId: null,
        markets: null,
        salesRep: PROFILE,
      });
      expect(mockClearAuthCookies).not.toHaveBeenCalled();
    });

    it("answers whether the rep also buys from its own login: the session's claims never say", async () => {
      inSession(3600);
      const own = (claims: Record<string, unknown>) =>
        fakeJwt({ SalesRepId: '2', exp: Date.now() / 1000 + 900, ...claims });

      mockEvent.context.session = {
        status: 'active',
        tokens: { authToken: 'session', refreshToken: '' },
        own: { authToken: own({ MemberId: '4' }), refreshToken: 'r' },
      } as never;
      expect(await handler(mockEvent)).toMatchObject({
        salesRep: { ...PROFILE, buysForOwnCompany: true },
      });

      mockEvent.context.session = {
        status: 'active',
        tokens: { authToken: 'session', refreshToken: '' },
        own: { authToken: own({}), refreshToken: 'r' },
      } as never;
      expect(await handler(mockEvent)).toMatchObject({
        salesRep: { ...PROFILE, buysForOwnCompany: false },
      });
    });

    it(`still answers the session in its last ${EXPIRES_SOON_SECONDS} s`, async () => {
      inSession(30);

      const result = await handler(mockEvent);

      expect(mockGetUser).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        user: { memberId: '3' },
        salesRep: PROFILE,
      });
    });

    it("answers the session, not the rep's own login, when the own pair rotated", async () => {
      inSession(3600);
      mockEvent.context.session = {
        status: 'active',
        tokens: { authToken: 'session', refreshToken: '' },
        rotation: {
          succeeded: true,
          user: { username: 'rep@example.com' },
          tokens: { token: 'own', refreshToken: 'own-refresh', expiresIn: 900 },
        },
      } as never;

      const result = await handler(mockEvent);

      expect(result).toMatchObject({ user: { memberId: '3' } });
    });

    it("takes the market from the session's company", async () => {
      const { token } = inSession(3600);
      mockGetMarketCookie.mockReturnValue('se');
      mockReadUser.mockResolvedValue(buyerWith(['FI|EUR']));
      const event = eventWithChannelSettings({
        channelId: '1|se',
        defaultMarket: 'se',
      });

      const result = await handler(event);

      expect(mockReadUser).toHaveBeenCalledWith(token, event);
      expect(result).toMatchObject({ market: 'fi' });
    });

    it('answers no market when the market read throws', async () => {
      inSession(3600);
      mockGetMarketCookie.mockImplementation(() => {
        throw new Error('cookie jar broken');
      });

      const result = await handler(mockEvent);

      expect(result).toMatchObject({ market: null, salesRep: PROFILE });
      mockGetMarketCookie.mockReset();
    });

    it('answers a plain buyer when the rep read fails, never unavailable', async () => {
      inSession(3600);
      mockGetSalesRep.mockRejectedValue(new Error('Geins down'));

      const result = await handler(mockEvent);

      expect(result).toMatchObject({ user: { memberId: '3' }, market: null });
      expect(result).not.toHaveProperty('salesRep');
      expect(result).not.toHaveProperty('salesRepUnavailable');
    });
  });

  it('returns null user when optionalAuth returns null', async () => {
    mockOptionalAuth.mockResolvedValue(null);

    const result = await handler(mockEvent);

    expect(result).toEqual({ user: null });
  });

  // -----------------------------------------------------------------------
  // CMS preview is a key to CMS content, not a sign-in
  // -----------------------------------------------------------------------
  it('answers signed out in preview when nobody signed in', async () => {
    mockGetPreviewCookie.mockReturnValue(true);
    mockGetAuthCookies.mockReturnValue({
      authToken: fakeJwt({
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name':
          'AdminPreview',
      }),
      refreshToken: undefined,
    });
    mockOptionalAuth.mockResolvedValue(null);

    const result = await handler(mockEvent);

    expect(result).toEqual({ user: null });
  });

  it('answers the buyer who signed in during preview, from Geins', async () => {
    mockGetPreviewCookie.mockReturnValue(true);
    mockGetAuthCookies.mockReturnValue({
      authToken: 'buyer-token',
      refreshToken: 'buyer-refresh',
    });
    mockOptionalAuth.mockResolvedValue({
      authToken: 'buyer-token',
      refreshToken: 'buyer-refresh',
    });
    mockGetUser.mockResolvedValue({
      succeeded: true,
      tokens: { expiresIn: 3600 },
      user: { id: 7, email: 'buyer@example.com' },
    });

    const result = await handler(mockEvent);

    expect(mockGetUser).toHaveBeenCalledWith(
      'buyer-refresh',
      'buyer-token',
      mockEvent,
    );
    expect(result).toMatchObject({
      user: { id: 7, email: 'buyer@example.com' },
    });
  });

  // -----------------------------------------------------------------------
  // Impersonation mode (login-as-customer) — spoofed-by cookie, no preview
  // -----------------------------------------------------------------------
  it('returns synthetic user from JWT when spoofed-by cookie is set', async () => {
    const token = fakeJwt({
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name':
        'customer@example.com',
      CustomerType: 'ORGANIZATION',
      MemberId: '42',
      SpoofedBy: 'admin@example.com',
    });

    mockGetSpoofedByCookie.mockReturnValue('admin@example.com');
    mockGetAuthCookies.mockReturnValue({
      authToken: token,
      refreshToken: undefined,
    });

    const result = await handler(mockEvent);

    expect(result).toEqual({
      user: {
        username: 'customer@example.com',
        customerType: 'ORGANIZATION',
        memberId: '42',
      },
      spoofedBy: 'admin@example.com',
    });
    expect(mockOptionalAuth).not.toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('answers a name with å, ä and ö as written', async () => {
    mockGetSpoofedByCookie.mockReturnValue('admin@example.com');
    mockGetAuthCookies.mockReturnValue({
      authToken: fakeJwt({
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name':
          'åsa.ärlig@företag.se',
        SpoofedBy: 'admin@example.com',
      }),
      refreshToken: undefined,
    });

    const result = await handler(mockEvent);

    expect(result).toMatchObject({
      user: { username: 'åsa.ärlig@företag.se' },
    });
  });

  it('returns null user in impersonation mode when the JWT is malformed', async () => {
    mockGetSpoofedByCookie.mockReturnValue('admin@example.com');
    mockGetAuthCookies.mockReturnValue({
      authToken: 'not-a-valid-jwt',
      refreshToken: undefined,
    });

    const result = await handler(mockEvent);

    expect(result).toEqual({ user: null });
  });

  it('returns null user in impersonation mode when no auth token', async () => {
    mockGetSpoofedByCookie.mockReturnValue('admin@example.com');
    mockGetAuthCookies.mockReturnValue({
      authToken: undefined,
      refreshToken: undefined,
    });

    const result = await handler(mockEvent);

    expect(result).toEqual({ user: null });
  });
});
