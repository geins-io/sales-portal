import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

type AnyFn = (...args: unknown[]) => unknown;

// ---------------------------------------------------------------------------
// What `/api/auth/me` answers about a rep whose customer session is gone.
// ---------------------------------------------------------------------------
const mockGetUser = vi.fn();
vi.mock('../../../../server/services/auth', () => ({
  getUser: (...args: unknown[]) => mockGetUser(...args),
}));
vi.mock('../../../../server/services/company', () => ({
  getCompany: vi.fn().mockResolvedValue(null),
}));
vi.mock('../../../../server/services/channels', () => ({
  getChannel: vi.fn().mockResolvedValue(null),
}));
const mockGetSalesRep = vi.fn();
vi.mock('../../../../server/services/sales-rep', () => ({
  getSalesRep: (...args: unknown[]) => mockGetSalesRep(...args),
}));
vi.mock('../../../../server/utils/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const mockCompanyCookie = vi.fn();
const mockAtOwnCompany = vi.fn();
vi.mock('../../../../server/utils/cookies', () => ({
  setMarketCookie: vi.fn(),
  getMarketCookie: vi.fn(),
  getSalesRepCompanyCookie: (...args: unknown[]) => mockCompanyCookie(...args),
  getSalesRepOwnCookie: (...args: unknown[]) => mockAtOwnCompany(...args),
}));
const mockRecordEnded = vi.fn();
vi.mock('../../../../server/utils/sales-rep-renewal', () => ({
  recordEndedSession: (...args: unknown[]) => mockRecordEnded(...args),
}));

const mockOptionalAuth = vi.fn();
const mockResolveSession = vi.fn(
  async (event: H3Event) => event.context.session,
);
vi.stubGlobal('optionalAuth', mockOptionalAuth);
vi.stubGlobal('resolveSession', mockResolveSession);
vi.stubGlobal('getPreviewCookie', vi.fn().mockReturnValue(false));
vi.stubGlobal('getAuthCookies', vi.fn());
vi.stubGlobal('clearAuthCookies', vi.fn());
vi.stubGlobal('getSpoofedByCookie', vi.fn().mockReturnValue(undefined));
vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);

const errors = await import('../../../../server/utils/errors');
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);

const { decodeJwtPayload, isExpiringSoon } =
  await import('../../../../server/utils/auth');
vi.stubGlobal('decodeJwtPayload', decodeJwtPayload);
vi.stubGlobal('isExpiringSoon', isExpiringSoon);

const handler = (await import('../../../../server/api/auth/me.get'))
  .default as AnyFn;

// ---------------------------------------------------------------------------
const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';

function fakeJwt(payload: Record<string, unknown>): string {
  const body = btoa(JSON.stringify(payload));
  return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
}
const exp = () => Math.floor(Date.now() / 1000) + 900;

const OWN_H = fakeJwt({ [SID]: 'rep-sid', SalesRepId: '2', exp: exp() });
const OWN_I = fakeJwt({
  [SID]: 'rep-sid',
  SalesRepId: '2',
  MemberId: '4',
  exp: exp(),
});
const SESSION_3 = fakeJwt({
  [SID]: 'rep-sid',
  SalesRepId: '2',
  MemberId: '3',
  SalesRepSession: 'True',
  exp: exp() + 2700,
});

const PROFILE = {
  id: '2',
  name: 'Test Rep',
  email: 'rep@example.com',
  organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
  buysForOwnCompany: false,
  sessionCompany: null,
};
const LOST = { companyId: '3', name: 'Example Industri AB' };

function eventWith(session: unknown): H3Event {
  return { context: { session } } as unknown as H3Event;
}

function refused(code: string, own = OWN_H) {
  return eventWith({
    status: 'refused',
    code,
    own: { authToken: own, refreshToken: 'r' },
    company: { id: '3', name: 'Example Industri AB' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSalesRep.mockResolvedValue(PROFILE);
  mockGetUser.mockResolvedValue({
    succeeded: true,
    tokens: { expiresIn: 900 },
    user: { username: 'rep@example.com' },
  });
  // What the request carried: the company was still active.
  mockCompanyCookie.mockReturnValue({
    id: '3',
    state: 'active',
    name: 'Example Industri AB',
  });
  mockAtOwnCompany.mockReturnValue(false);
});

describe('GET /api/auth/me for a rep whose customer session is refused', () => {
  it('answers the loss on the request that found it, from the own pair', async () => {
    const event = refused('SALES_REP_CUSTOMER_GONE');

    const result = await handler(event);

    expect(mockOptionalAuth).not.toHaveBeenCalled();
    expect(mockGetSalesRep).toHaveBeenCalledWith(event, OWN_H);
    expect(result).toMatchObject({
      user: { username: 'rep@example.com' },
      salesRep: PROFILE,
      salesRepRefusal: 'SALES_REP_CUSTOMER_GONE',
      salesRepLost: LOST,
    });
    expect(result).not.toHaveProperty('salesRepInactive');
  });

  it('answers an inactive rep on the request that found it', async () => {
    const result = await handler(refused('SALES_REP_INACTIVE'));

    expect(result).toMatchObject({
      salesRepRefusal: 'SALES_REP_INACTIVE',
      salesRepInactive: true,
    });
    expect(result).not.toHaveProperty('salesRepLost');
  });

  it('answers a session that cannot be renewed right now, and no loss', async () => {
    const result = await handler(refused('SALES_REP_SESSION_UNAVAILABLE'));

    expect(result).toMatchObject({
      salesRepRefusal: 'SALES_REP_SESSION_UNAVAILABLE',
    });
    expect(result).not.toHaveProperty('salesRepLost');
    expect(result).not.toHaveProperty('salesRepInactive');
  });

  it('answers rep I from its own pair as well', async () => {
    mockGetSalesRep.mockResolvedValue({ ...PROFILE, buysForOwnCompany: true });

    const result = await handler(refused('SALES_REP_CUSTOMER_GONE', OWN_I));

    expect(mockGetSalesRep).toHaveBeenCalledWith(expect.anything(), OWN_I);
    expect(result).toMatchObject({ salesRepLost: LOST });
  });
});

describe('GET /api/auth/me after the request that found the loss', () => {
  function ownPair(token: string) {
    mockOptionalAuth.mockResolvedValue({ authToken: token, refreshToken: 'r' });
    return eventWith({
      status: 'active',
      tokens: { authToken: token, refreshToken: 'r' },
    });
  }

  it.each([
    ['rep H', OWN_H],
    ['rep I', OWN_I],
  ])('answers the lost company from the cookie for %s', async (_rep, token) => {
    mockCompanyCookie.mockReturnValue({
      id: '3',
      state: 'lost',
      name: 'Example Industri AB',
    });

    const result = await handler(ownPair(token));

    expect(result).toMatchObject({ salesRepLost: LOST });
    expect(result).not.toHaveProperty('salesRepRefusal');
  });

  it('answers an inactive rep from the cookie', async () => {
    mockCompanyCookie.mockReturnValue({
      id: '3',
      state: 'inactive',
      name: null,
    });

    expect(await handler(ownPair(OWN_H))).toMatchObject({
      salesRepInactive: true,
    });
  });

  it('answers nothing more while the company is active, or for a buyer', async () => {
    const result = await handler(ownPair(OWN_H));
    expect(result).not.toHaveProperty('salesRepLost');
    expect(result).not.toHaveProperty('salesRepInactive');

    mockCompanyCookie.mockReturnValue({ id: '3', state: 'lost', name: 'X' });
    const buyer = await handler(
      ownPair(fakeJwt({ [SID]: 'b', MemberId: '2', exp: exp() })),
    );
    expect(buyer).not.toHaveProperty('salesRepLost');
  });
});

describe('GET /api/auth/me when the session read finds the session ended', () => {
  it('records the session and answers the loss from the own pair', async () => {
    mockOptionalAuth.mockResolvedValue({
      authToken: SESSION_3,
      refreshToken: '',
    });
    mockGetSalesRep.mockImplementation(async (_event, token) => {
      if (token === SESSION_3) {
        throw errors.createAppError(errors.ErrorCode.SALES_REP_CUSTOMER_GONE);
      }
      return PROFILE;
    });
    const event = eventWith({
      status: 'active',
      tokens: { authToken: SESSION_3, refreshToken: '' },
      own: { authToken: OWN_H, refreshToken: 'r' },
    });

    const result = await handler(event);

    expect(mockRecordEnded).toHaveBeenCalledWith(SESSION_3);
    expect(result).toMatchObject({
      salesRep: PROFILE,
      salesRepRefusal: 'SALES_REP_CUSTOMER_GONE',
      salesRepLost: LOST,
    });
  });

  it('answers an inactive rep without recording an ended session', async () => {
    mockOptionalAuth.mockResolvedValue({
      authToken: SESSION_3,
      refreshToken: '',
    });
    mockGetSalesRep.mockImplementation(async (_event, token) => {
      if (token === SESSION_3) {
        throw errors.createAppError(errors.ErrorCode.SALES_REP_INACTIVE);
      }
      return PROFILE;
    });

    const result = await handler(
      eventWith({
        status: 'active',
        tokens: { authToken: SESSION_3, refreshToken: '' },
        own: { authToken: OWN_H, refreshToken: 'r' },
      }),
    );

    expect(mockRecordEnded).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      salesRepRefusal: 'SALES_REP_INACTIVE',
      salesRepInactive: true,
    });
  });

  it.each([
    ['another company', { id: '2', state: 'active', name: 'Sonora Lab AB' }],
    ['none', null],
  ])('names no company when the cookie holds %s', async (_case, mark) => {
    mockCompanyCookie.mockReturnValue(mark);
    mockOptionalAuth.mockResolvedValue({
      authToken: SESSION_3,
      refreshToken: '',
    });
    mockGetSalesRep.mockImplementation(async (_event, token) => {
      if (token === SESSION_3) {
        throw errors.createAppError(errors.ErrorCode.SALES_REP_CUSTOMER_GONE);
      }
      return PROFILE;
    });

    const result = await handler(
      eventWith({
        status: 'active',
        tokens: { authToken: SESSION_3, refreshToken: '' },
        own: { authToken: OWN_H, refreshToken: 'r' },
      }),
    );

    expect(result).toMatchObject({
      salesRepLost: { companyId: '3', name: null },
    });
  });

  it.each([
    ['a throw of its own', new Error('Geins down')],
    [
      'an answer that is no refusal',
      errors.createAppError(errors.ErrorCode.EXTERNAL_API_ERROR),
    ],
  ])(
    'still answers the session as a buyer when the rep read fails with %s',
    async (_case, failure) => {
      mockOptionalAuth.mockResolvedValue({
        authToken: SESSION_3,
        refreshToken: '',
      });
      mockGetSalesRep.mockRejectedValue(failure);
      const event = eventWith({
        status: 'active',
        tokens: { authToken: SESSION_3, refreshToken: '' },
        own: { authToken: OWN_H, refreshToken: 'r' },
      });

      const result = await handler(event);

      expect(mockRecordEnded).not.toHaveBeenCalled();
      expect(result).toMatchObject({ user: { memberId: '3' } });
      expect(result).not.toHaveProperty('salesRepRefusal');
    },
  );
});

describe('GET /api/auth/me answers the identity the page is rendered for', () => {
  it.each([
    ['rep only', OWN_H],
    ['rep who buys', OWN_I],
  ])(
    "reads a refused session's own pair, never anon (%s)",
    async (_label, own) => {
      const { pageIdentityOf } =
        await import('../../../../server/utils/page-identity');

      const result = await handler(refused('SALES_REP_CUSTOMER_GONE', own));

      expect(result).toHaveProperty('identity', pageIdentityOf(own));
      expect((result as { identity: string }).identity).not.toBe('anon');
    },
  );

  it('answers anon for a browser with no sign-in', async () => {
    mockOptionalAuth.mockResolvedValue(null);

    const result = await handler(eventWith({ status: 'anonymous' }));

    expect(result).toEqual({ user: null, identity: 'anon' });
  });

  it('answers no identity for an expired sign-in: nothing is compared', async () => {
    mockOptionalAuth.mockResolvedValue(null);

    const result = await handler(eventWith({ status: 'expired' }));

    expect(result).toEqual({ user: null, identity: null });
  });

  it.each([
    [
      'answers it did not succeed',
      () => mockGetUser.mockResolvedValue({ succeeded: false }),
    ],
    ['fails', () => mockGetUser.mockRejectedValue(new Error('gone'))],
  ])(
    'answers anon when getUser %s and the cookies are cleared: the page renders signed out',
    async (_label, arrange) => {
      const buyer = fakeJwt({ [SID]: 'buyer-sid', MemberId: '2', exp: exp() });
      const tokens = { authToken: buyer, refreshToken: 'r' };
      mockOptionalAuth.mockResolvedValue(tokens);
      arrange();

      const result = await handler(eventWith({ status: 'active', tokens }));

      expect(clearAuthCookies).toHaveBeenCalled();
      expect(result).toEqual({ user: null, identity: 'anon' });
    },
  );

  it("answers the customer session's identity for a rep at work", async () => {
    const { pageIdentityOf } =
      await import('../../../../server/utils/page-identity');
    mockOptionalAuth.mockResolvedValue({
      authToken: SESSION_3,
      refreshToken: '',
    });

    const result = await handler(
      eventWith({
        status: 'active',
        tokens: { authToken: SESSION_3, refreshToken: '' },
        own: { authToken: OWN_H, refreshToken: 'r' },
      }),
    );

    expect(result).toHaveProperty('identity', pageIdentityOf(SESSION_3));
  });
});

describe('GET /api/auth/me for a rep who also buys, until it chooses where to work', () => {
  function ownPair(token: string) {
    mockOptionalAuth.mockResolvedValue({ authToken: token, refreshToken: 'r' });
    return eventWith({
      status: 'active',
      tokens: { authToken: token, refreshToken: 'r' },
    });
  }
  const BUYER = fakeJwt({ [SID]: 'b', MemberId: '2', exp: exp() });

  beforeEach(() => mockCompanyCookie.mockReturnValue(null));

  it('answers rep I as choosing without the own-company mark', async () => {
    mockGetSalesRep.mockResolvedValue({ ...PROFILE, buysForOwnCompany: true });

    expect(await handler(ownPair(OWN_I))).toMatchObject({
      salesRepChoosing: true,
    });
  });

  it('answers rep I as choosing also when the rep read fails', async () => {
    mockGetSalesRep.mockRejectedValue(new Error('Geins down'));

    const result = await handler(ownPair(OWN_I));

    expect(result).toMatchObject({ salesRepChoosing: true });
    expect(result).not.toHaveProperty('salesRep');
  });

  it('answers rep I at the own company once it chose it', async () => {
    mockAtOwnCompany.mockReturnValue(true);
    mockGetSalesRep.mockResolvedValue({ ...PROFILE, buysForOwnCompany: true });

    expect(await handler(ownPair(OWN_I))).not.toHaveProperty(
      'salesRepChoosing',
    );
  });

  it('answers rep I as choosing when its session is refused', async () => {
    mockGetSalesRep.mockResolvedValue({ ...PROFILE, buysForOwnCompany: true });

    expect(
      await handler(refused('SALES_REP_SESSION_UNAVAILABLE', OWN_I)),
    ).toMatchObject({ salesRepChoosing: true });
  });

  it('never answers a rep-only login or a buyer as choosing', async () => {
    expect(await handler(ownPair(OWN_H))).not.toHaveProperty(
      'salesRepChoosing',
    );
    expect(await handler(ownPair(BUYER))).not.toHaveProperty(
      'salesRepChoosing',
    );
  });
});
