import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

// ---------------------------------------------------------------------------
// A cookie jar like the browser's: `request` is what came in and never changes
// during the request; `response` records every Set-Cookie (null = deleted).
// ---------------------------------------------------------------------------
interface FakeEvent {
  context: Record<string, unknown>;
  request: Record<string, string | undefined>;
  response: Record<string, string | null>;
  maxAge: Record<string, number | undefined>;
  body: unknown;
}

vi.stubGlobal(
  'getCookie',
  (event: FakeEvent, name: string) => event.request[name],
);
vi.stubGlobal(
  'setCookie',
  (
    event: FakeEvent,
    name: string,
    value: string,
    options: { maxAge?: number } = {},
  ) => {
    event.response[name] = value;
    event.maxAge[name] = options.maxAge;
  },
);
vi.stubGlobal('deleteCookie', (event: FakeEvent, name: string) => {
  event.response[name] = null;
});
const headers = new Map<string, string>();
vi.stubGlobal('setResponseHeader', (_e: unknown, name: string, v: string) =>
  headers.set(name.toLowerCase(), v),
);
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal(
  'readValidatedBody',
  async (event: FakeEvent, parse: (body: unknown) => unknown) =>
    parse(event.body),
);
vi.stubGlobal('withErrorHandling', async (fn: () => Promise<unknown>) => fn());

const errors = await import('../../../../server/utils/errors');
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);

const cookies = await import('../../../../server/utils/cookies');
vi.stubGlobal('getAuthCookies', cookies.getAuthCookies);
vi.stubGlobal('getCartCookie', cookies.getCartCookie);
vi.stubGlobal('setCartCookie', cookies.setCartCookie);
vi.stubGlobal('clearCartCookie', cookies.clearCartCookie);
vi.stubGlobal('setSalesRepSessionCookie', cookies.setSalesRepSessionCookie);

const mockRequireAuth = vi.fn();
vi.stubGlobal('requireAuth', mockRequireAuth);

const mockStart = vi.fn();
vi.mock('../../../../server/services/sales-rep', () => ({
  startSalesRepSession: (...args: unknown[]) => mockStart(...args),
}));

const mockResolveMarket = vi.fn();
vi.mock('../../../../server/utils/buyer-market-resolver', () => ({
  resolveBuyerMarket: (...args: unknown[]) => mockResolveMarket(...args),
}));

const handler = (await import('../../../../server/api/sales-rep/session.post'))
  .default as unknown as (event: FakeEvent) => Promise<unknown>;

// ---------------------------------------------------------------------------
// Tokens as measured on prod: every session carries the rep's own sid.
// ---------------------------------------------------------------------------
const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const REP_SID = 'rep-sid';
const now = () => Math.floor(Date.now() / 1000);

function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(claims)}.signature`;
}

const OWN = jwt({ [SID]: REP_SID, SalesRepId: '2', exp: now() + 900 });
function sessionFor(companyId: string, secondsLeft = 3600): string {
  return jwt({
    [SID]: REP_SID,
    SalesRepId: '2',
    MemberId: companyId,
    SalesRepSession: 'True',
    exp: now() + secondsLeft,
  });
}
const BUYER = jwt({ [SID]: 'buyer-sid', MemberId: '2', exp: now() + 900 });

const COMPANY_3 = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
};

function makeEvent(
  request: FakeEvent['request'],
  context: Record<string, unknown> = {},
  body: unknown = { companyId: '3' },
): FakeEvent & H3Event {
  return {
    context: { tenant: { hostname: 'shop.example' }, ...context },
    request,
    response: {},
    maxAge: {},
    body,
  } as unknown as FakeEvent & H3Event;
}

/** The session middleware decided: the rep works on its own token. */
function decidedOwn() {
  mockRequireAuth.mockResolvedValue({ authToken: OWN, refreshToken: 'r' });
  return {
    session: {
      status: 'active',
      tokens: { authToken: OWN, refreshToken: 'r' },
    },
  };
}

/** Rep I: a rep who also buys for its own company 4. */
const OWN_I = jwt({
  [SID]: REP_SID,
  SalesRepId: '2',
  MemberId: '4',
  exp: now() + 900,
});

/** The session middleware refused the session for `companyId`. */
function refusedSession(companyId: string, own = OWN) {
  return {
    session: {
      status: 'refused',
      code: 'SALES_REP_SESSION_UNAVAILABLE',
      own: { authToken: own, refreshToken: 'r' },
      company: { id: companyId, name: null },
    },
  };
}

/** The session middleware decided: a session for `companyId` is on top. */
function decidedInSession(companyId: string) {
  const token = sessionFor(companyId);
  mockRequireAuth.mockResolvedValue({ authToken: token, refreshToken: '' });
  return {
    session: {
      status: 'active',
      tokens: { authToken: token, refreshToken: '' },
      own: { authToken: OWN, refreshToken: 'r' },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  headers.clear();
  mockResolveMarket.mockResolvedValue({
    market: null,
    marketId: null,
    markets: null,
  });
});

function started(companyId: string, company = COMPANY_3) {
  const token = sessionFor(companyId);
  mockStart.mockResolvedValue({
    token,
    expiresAt: new Date((now() + 3600) * 1000).toISOString(),
    company,
  });
  return token;
}

describe('POST /api/sales-rep/session', () => {
  it("starts the session with the rep's own token and the chosen company", async () => {
    started('3');
    const event = makeEvent({ auth_token: OWN }, decidedOwn());

    await handler(event);

    expect(mockStart).toHaveBeenCalledWith(event, OWN, '3');
  });

  it('keeps the session token, and the company it is for, beside the own pair', async () => {
    const token = started('3');
    const event = makeEvent({ auth_token: OWN }, decidedOwn());

    await handler(event);

    expect(event.response.sales_rep_session).toBe(token);
    expect(event.response.sales_rep_company).toBe(
      '3|active|Example Industri AB',
    );
    expect(event.response).not.toHaveProperty('auth_token');
    expect(event.response).not.toHaveProperty('refresh_token');
  });

  it('ends working at the own company for rep I', async () => {
    started('3');
    mockRequireAuth.mockResolvedValue({ authToken: OWN_I, refreshToken: 'r' });
    const event = makeEvent(
      { auth_token: OWN_I, sales_rep_own: '1' },
      {
        session: {
          status: 'active',
          tokens: { authToken: OWN_I, refreshToken: 'r' },
        },
      },
    );

    await handler(event);

    expect(event.response.sales_rep_own).toBeNull();
  });

  it('keeps both cookies as long as the own login: 30 days with remember-me', async () => {
    started('3');
    const event = makeEvent({ auth_token: OWN }, decidedOwn());

    await handler(event);

    expect(event.maxAge.sales_rep_session).toBe(30 * 24 * 60 * 60);
    expect(event.maxAge.sales_rep_company).toBe(30 * 24 * 60 * 60);
  });

  it('keeps both cookies for the browser session only without remember-me', async () => {
    started('3');
    const event = makeEvent(
      { auth_token: OWN, session_only: '1' },
      decidedOwn(),
    );

    await handler(event);

    expect(event.response.sales_rep_session).toBeTruthy();
    expect(event.maxAge.sales_rep_session).toBeUndefined();
    expect(event.maxAge.sales_rep_company).toBeUndefined();
  });

  it('keeps no session it cannot read', async () => {
    mockStart.mockResolvedValue({
      token: 'not-a-token',
      expiresAt: new Date().toISOString(),
      company: COMPANY_3,
    });
    const event = makeEvent({ auth_token: OWN }, decidedOwn());

    await expect(handler(event)).rejects.toThrow(
      'startSalesRepSession answered no customer session',
    );
    expect(event.response).not.toHaveProperty('sales_rep_session');
  });

  it('answers the company and the market of the session', async () => {
    const token = started('3');
    mockResolveMarket.mockResolvedValue({
      market: 'fi',
      marketId: 'FI|EUR',
      markets: ['FI|EUR'],
    });
    const event = makeEvent({ auth_token: OWN }, decidedOwn());

    expect(await handler(event)).toEqual({ company: COMPANY_3, market: 'fi' });
    expect(mockResolveMarket).toHaveBeenCalledWith(event, token);
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('answers no market when the market read fails', async () => {
    started('3');
    mockResolveMarket.mockRejectedValue(new Error('Geins down'));
    const event = makeEvent({ auth_token: OWN }, decidedOwn());

    expect(await handler(event)).toEqual({ company: COMPANY_3, market: null });
  });

  it("switches with the rep's own token, never the live session", async () => {
    started('3');
    const event = makeEvent(
      { auth_token: OWN, sales_rep_session: sessionFor('2') },
      decidedInSession('2'),
    );

    await handler(event);

    expect(mockStart).toHaveBeenCalledWith(event, OWN, '3');
  });

  it('reads the own token from the cookie when the session is undecided', async () => {
    started('3');
    const event = makeEvent({
      auth_token: OWN,
      sales_rep_session: sessionFor('2'),
    });

    await handler(event);

    expect(mockStart).toHaveBeenCalledWith(event, OWN, '3');
  });

  it('opens another company while the current session is refused', async () => {
    const token = started('3');
    const event = makeEvent(
      { auth_token: OWN, sales_rep_session: sessionFor('2', -10) },
      refusedSession('2'),
    );

    await handler(event);

    expect(mockStart).toHaveBeenCalledWith(event, OWN, '3');
    expect(event.response.sales_rep_session).toBe(token);
  });

  it('marks the rep inactive when Geins refuses to start any session', async () => {
    mockStart.mockRejectedValue(
      errors.createAppError(errors.ErrorCode.SALES_REP_INACTIVE),
    );
    const event = makeEvent(
      { auth_token: OWN, sales_rep_session: sessionFor('2') },
      decidedInSession('2'),
    );

    await expect(handler(event)).rejects.toMatchObject({
      data: { code: 'SALES_REP_INACTIVE' },
    });
    expect(event.response.sales_rep_session).toBeNull();
    expect(event.response.sales_rep_company).toBe('3|inactive|');
  });

  it('sends rep I back to choosing where to work when Geins refuses it as inactive', async () => {
    mockStart.mockRejectedValue(
      errors.createAppError(errors.ErrorCode.SALES_REP_INACTIVE),
    );
    mockRequireAuth.mockResolvedValue({ authToken: OWN_I, refreshToken: 'r' });
    const event = makeEvent(
      { auth_token: OWN_I, sales_rep_own: '1' },
      {
        session: {
          status: 'active',
          tokens: { authToken: OWN_I, refreshToken: 'r' },
        },
      },
    );

    await expect(handler(event)).rejects.toMatchObject({
      data: { code: 'SALES_REP_INACTIVE' },
    });
    expect(event.response.sales_rep_own).toBeNull();
  });

  it('keeps the own-company mark when a session fails for any other reason', async () => {
    mockStart.mockRejectedValue(new Error('Geins down'));
    mockRequireAuth.mockResolvedValue({ authToken: OWN_I, refreshToken: 'r' });
    const event = makeEvent(
      { auth_token: OWN_I, sales_rep_own: '1' },
      {
        session: {
          status: 'active',
          tokens: { authToken: OWN_I, refreshToken: 'r' },
        },
      },
    );

    await expect(handler(event)).rejects.toThrow('Geins down');
    expect(event.response).not.toHaveProperty('sales_rep_own');
  });

  it('never starts a session from a session token', async () => {
    mockRequireAuth.mockResolvedValue({
      authToken: sessionFor('2'),
      refreshToken: '',
    });
    const event = makeEvent({ auth_token: sessionFor('2') });

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 503 });
    expect(mockStart).not.toHaveBeenCalled();
    expect(event.response).toEqual({});
  });

  it('refuses a buyer', async () => {
    mockRequireAuth.mockResolvedValue({ authToken: BUYER, refreshToken: 'r' });
    const event = makeEvent(
      { auth_token: BUYER },
      {
        session: {
          status: 'active',
          tokens: { authToken: BUYER, refreshToken: 'r' },
        },
      },
    );

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('refuses a signed-out visitor', async () => {
    mockRequireAuth.mockRejectedValue(
      errors.createAppError(errors.ErrorCode.UNAUTHORIZED),
    );

    await expect(handler(makeEvent({}))).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(mockStart).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ companyId: '' }],
    [{ companyId: 3 }],
    [{ companyId: 'x'.repeat(65) }],
  ])('refuses the body %j', async (body) => {
    const event = makeEvent({ auth_token: OWN }, decidedOwn(), body);

    await expect(handler(event)).rejects.toThrow();
    expect(mockStart).not.toHaveBeenCalled();
  });

  it("writes nothing for a company that is not the rep's", async () => {
    mockStart.mockRejectedValue(
      errors.createAppError(errors.ErrorCode.NOT_FOUND),
    );
    const event = makeEvent(
      {
        auth_token: OWN,
        cart_id: 'cart-2',
        sales_rep_session: sessionFor('2'),
      },
      decidedInSession('2'),
    );

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(event.response).toEqual({});
  });

  describe('the cart', () => {
    it('gives the first company an empty cart', async () => {
      started('3');
      const event = makeEvent({ auth_token: OWN }, decidedOwn());

      await handler(event);

      expect(event.response.cart_id).toBeNull();
    });

    it("notes the old company's cart and gives the new company none", async () => {
      started('3');
      const event = makeEvent(
        {
          auth_token: OWN,
          cart_id: 'cart-2',
          sales_rep_session: sessionFor('2'),
        },
        decidedInSession('2'),
      );

      await handler(event);

      expect(event.response.cart_id).toBeNull();
      expect(event.response.cart_owner).toBe(`${REP_SID}_2|cart-2`);
    });

    it("notes a cart from a session that is refused as that company's, never rep I's own", async () => {
      started('2', {
        id: '2',
        name: 'Sonora Lab AB',
        customerNumber: '888888',
      });
      const event = makeEvent(
        {
          auth_token: OWN_I,
          cart_id: 'cart-3',
          sales_rep_session: sessionFor('3', -10),
        },
        refusedSession('3', OWN_I),
      );

      await handler(event);

      expect(event.response.cart_owner).toBe(`${REP_SID}_3|cart-3`);
      expect(event.response.cart_id).toBeNull();
    });

    it("notes rep I's own cart as its own when it opens its first customer", async () => {
      started('3');
      const event = makeEvent(
        { auth_token: OWN_I, cart_id: 'cart-own' },
        {
          session: {
            status: 'active',
            tokens: { authToken: OWN_I, refreshToken: 'r' },
          },
        },
      );

      await handler(event);

      expect(event.response.cart_owner).toBe(`${REP_SID}|cart-own`);
      expect(event.response.cart_id).toBeNull();
    });

    it("never notes a cart under another rep's session left in the browser", async () => {
      started('3');
      const otherRep = jwt({
        [SID]: 'another-rep',
        SalesRepId: '9',
        MemberId: '2',
        SalesRepSession: 'True',
        exp: now() + 3600,
      });
      const event = makeEvent(
        { auth_token: OWN_I, cart_id: 'cart-own', sales_rep_session: otherRep },
        {
          session: {
            status: 'active',
            tokens: { authToken: OWN_I, refreshToken: 'r' },
          },
        },
      );

      await handler(event);

      expect(event.response.cart_owner).toBe(`${REP_SID}|cart-own`);
    });

    it("finds the first company's cart again on switching back", async () => {
      started('2', {
        id: '2',
        name: 'Sonora Lab AB',
        customerNumber: '888888',
      });
      const event = makeEvent(
        {
          auth_token: OWN,
          cart_id: 'cart-3',
          cart_owner: `${REP_SID}_2|cart-2`,
          sales_rep_session: sessionFor('3'),
        },
        decidedInSession('3'),
      );

      await handler(event);

      expect(event.response.cart_id).toBe('cart-2');
      expect(event.response.cart_owner).toBe(
        `${REP_SID}_2|cart-2,${REP_SID}_3|cart-3`,
      );
    });
  });
});
