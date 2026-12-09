import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

// A cookie jar like the browser's: `request` is what came in and never changes
// during the request; `response` records every Set-Cookie (null = deleted).
interface FakeEvent {
  context: Record<string, unknown>;
  request: Record<string, string | undefined>;
  response: Record<string, string | null>;
  maxAge: Record<string, number | undefined>;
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
vi.stubGlobal('withErrorHandling', async (fn: () => Promise<unknown>) => fn());

const errors = await import('../../../../server/utils/errors');
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);

const cookies = await import('../../../../server/utils/cookies');
vi.stubGlobal('getAuthCookies', cookies.getAuthCookies);
vi.stubGlobal('getCartCookie', cookies.getCartCookie);
vi.stubGlobal('setCartCookie', cookies.setCartCookie);
vi.stubGlobal('clearCartCookie', cookies.clearCartCookie);

const mockRequireAuth = vi.fn();
vi.stubGlobal('requireAuth', mockRequireAuth);

const mockResolveMarket = vi.fn();
vi.mock('../../../../server/utils/buyer-market-resolver', () => ({
  resolveBuyerMarket: (...args: unknown[]) => mockResolveMarket(...args),
}));

const mockGetCompany = vi.fn();
vi.mock('../../../../server/services/company', () => ({
  getCompany: (...args: unknown[]) => mockGetCompany(...args),
}));

const post = (await import('../../../../server/api/sales-rep/own-company.post'))
  .default as unknown as (event: FakeEvent) => Promise<unknown>;
const get = (await import('../../../../server/api/sales-rep/own-company.get'))
  .default as unknown as (event: FakeEvent) => Promise<unknown>;

const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const REP_SID = 'rep-sid';
const now = () => Math.floor(Date.now() / 1000);

function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(claims)}.signature`;
}

/** Rep I: a rep who also buys for its own company 4. */
const OWN_I = jwt({
  [SID]: REP_SID,
  SalesRepId: '3',
  MemberId: '4',
  exp: now() + 900,
});
/** Rep H: a rep who buys for no company. */
const OWN_H = jwt({ [SID]: 'rep-h', SalesRepId: '2', exp: now() + 900 });
const BUYER = jwt({ [SID]: 'buyer-sid', MemberId: '2', exp: now() + 900 });

function sessionFor(companyId: string, secondsLeft = 3600): string {
  return jwt({
    [SID]: REP_SID,
    SalesRepId: '3',
    MemberId: companyId,
    SalesRepSession: 'True',
    exp: now() + secondsLeft,
  });
}

function makeEvent(
  request: FakeEvent['request'],
  context: Record<string, unknown> = {},
): FakeEvent & H3Event {
  return {
    context: { tenant: { hostname: 'shop.example' }, ...context },
    request,
    response: {},
    maxAge: {},
  } as unknown as FakeEvent & H3Event;
}

/** The session middleware decided: the own pair speaks. */
function decidedOwn(token = OWN_I) {
  return {
    session: {
      status: 'active',
      tokens: { authToken: token, refreshToken: 'r' },
    },
  };
}

/** A customer session for `companyId` on top of rep I's own pair. */
function decidedInSession(companyId: string) {
  return {
    session: {
      status: 'active',
      tokens: { authToken: sessionFor(companyId), refreshToken: '' },
      own: { authToken: OWN_I, refreshToken: 'r' },
    },
  };
}

/** A session that could not be renewed, its cookie kept. */
function refusedSession(companyId: string) {
  return {
    session: {
      status: 'refused',
      code: 'SALES_REP_SESSION_UNAVAILABLE',
      own: { authToken: OWN_I, refreshToken: 'r' },
      company: { id: companyId, name: null },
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

describe('POST /api/sales-rep/own-company', () => {
  it('marks rep I at the own company and answers no-store', async () => {
    const event = makeEvent({ auth_token: OWN_I }, decidedOwn());

    expect(await post(event)).toEqual({ market: null });
    expect(event.response.sales_rep_own).toBe('1');
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('keeps the mark as long as the sign-in: 30 days with remember-me', async () => {
    const event = makeEvent({ auth_token: OWN_I }, decidedOwn());

    await post(event);

    expect(event.maxAge.sales_rep_own).toBe(30 * 24 * 60 * 60);
  });

  it('keeps the mark for the browser session only without remember-me', async () => {
    const event = makeEvent(
      { auth_token: OWN_I, session_only: '1' },
      decidedOwn(),
    );

    await post(event);

    expect(event.response.sales_rep_own).toBe('1');
    expect(event.maxAge.sales_rep_own).toBeUndefined();
  });

  it('ends the customer session and forgets its company', async () => {
    const event = makeEvent(
      {
        auth_token: OWN_I,
        sales_rep_session: sessionFor('3'),
        sales_rep_company: '3|active|Example Industri AB',
      },
      decidedInSession('3'),
    );

    await post(event);

    expect(event.response.sales_rep_session).toBeNull();
    expect(event.response.sales_rep_company).toBeNull();
    expect(event.response.sales_rep_own).toBe('1');
  });

  it('forgets a lost company, so the picker no longer has to be chosen from', async () => {
    const event = makeEvent(
      { auth_token: OWN_I, sales_rep_company: '3|lost|Example Industri AB' },
      decidedOwn(),
    );

    await post(event);

    expect(event.response.sales_rep_company).toBeNull();
  });

  it('works while the session could not be renewed', async () => {
    const event = makeEvent(
      { auth_token: OWN_I, sales_rep_session: sessionFor('3', -10) },
      refusedSession('3'),
    );

    expect(await post(event)).toEqual({ market: null });
    expect(event.response.sales_rep_session).toBeNull();
    expect(event.response.sales_rep_own).toBe('1');
  });

  it('answers the market of the own company, read with the own token', async () => {
    mockResolveMarket.mockResolvedValue({
      market: 'fi',
      marketId: 'FI|EUR',
      markets: ['FI|EUR'],
    });
    const event = makeEvent(
      { auth_token: OWN_I, sales_rep_session: sessionFor('3') },
      decidedInSession('3'),
    );

    expect(await post(event)).toEqual({ market: 'fi' });
    expect(mockResolveMarket).toHaveBeenCalledWith(event, OWN_I);
  });

  it('answers no market when the market read fails', async () => {
    mockResolveMarket.mockRejectedValue(new Error('Geins down'));
    const event = makeEvent({ auth_token: OWN_I }, decidedOwn());

    expect(await post(event)).toEqual({ market: null });
  });

  describe('the cart', () => {
    it("notes the customer's cart and gives back the own one", async () => {
      const event = makeEvent(
        {
          auth_token: OWN_I,
          sales_rep_session: sessionFor('3'),
          cart_id: 'cart-3',
          cart_owner: `${REP_SID}|cart-own`,
        },
        decidedInSession('3'),
      );

      await post(event);

      expect(event.response.cart_id).toBe('cart-own');
      expect(event.response.cart_owner).toBe(
        `${REP_SID}|cart-own,${REP_SID}_3|cart-3`,
      );
    });

    it('gives no cart when the own company has none noted', async () => {
      const event = makeEvent(
        {
          auth_token: OWN_I,
          sales_rep_session: sessionFor('3'),
          cart_id: 'cart-3',
        },
        decidedInSession('3'),
      );

      await post(event);

      expect(event.response.cart_id).toBeNull();
      expect(event.response.cart_owner).toBe(`${REP_SID}_3|cart-3`);
    });

    it('keeps the own cart when no session was open (straight after sign-in)', async () => {
      const event = makeEvent(
        { auth_token: OWN_I, cart_id: 'cart-own' },
        decidedOwn(),
      );

      await post(event);

      expect(event.response.cart_id).toBe('cart-own');
    });

    it("never notes the cart under another rep's session left in the browser", async () => {
      const otherRep = jwt({
        [SID]: 'other-rep',
        SalesRepId: '9',
        MemberId: '3',
        SalesRepSession: 'True',
        exp: now() + 3600,
      });
      const event = makeEvent(
        { auth_token: OWN_I, sales_rep_session: otherRep, cart_id: 'cart-own' },
        decidedOwn(),
      );

      await post(event);

      expect(event.response.cart_owner).toBe(`${REP_SID}|cart-own`);
      expect(event.response.cart_id).toBe('cart-own');
    });

    it('notes a cart of a refused session as that company’s', async () => {
      const event = makeEvent(
        {
          auth_token: OWN_I,
          sales_rep_session: sessionFor('3', -10),
          cart_id: 'cart-3',
        },
        refusedSession('3'),
      );

      await post(event);

      expect(event.response.cart_owner).toBe(`${REP_SID}_3|cart-3`);
    });
  });

  it('refuses a rep who buys for no company', async () => {
    const event = makeEvent({ auth_token: OWN_H }, decidedOwn(OWN_H));

    await expect(post(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(event.response).toEqual({});
  });

  it('refuses a buyer', async () => {
    const event = makeEvent({ auth_token: BUYER }, decidedOwn(BUYER));

    await expect(post(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(event.response).toEqual({});
  });

  it('refuses anyone signed out', async () => {
    mockRequireAuth.mockRejectedValue(
      errors.createAppError(errors.ErrorCode.UNAUTHORIZED),
    );
    const event = makeEvent({});

    await expect(post(event)).rejects.toMatchObject({ statusCode: 401 });
    expect(event.response).toEqual({});
  });
});

describe('GET /api/sales-rep/own-company', () => {
  const OWN_COMPANY = {
    id: '4',
    name: 'Testkund Norr AB',
    vatNumber: '',
    addresses: [],
    buyers: null,
  };

  it("answers the own company's id and name, read with the own token", async () => {
    mockGetCompany.mockResolvedValue(OWN_COMPANY);
    const event = makeEvent({ auth_token: OWN_I }, decidedOwn());

    expect(await get(event)).toEqual({ id: '4', name: 'Testkund Norr AB' });
    expect(mockGetCompany).toHaveBeenCalledWith(event, OWN_I);
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('reads with the own token while a customer session speaks', async () => {
    mockGetCompany.mockResolvedValue(OWN_COMPANY);
    const event = makeEvent(
      { auth_token: OWN_I, sales_rep_session: sessionFor('3') },
      decidedInSession('3'),
    );

    await get(event);

    expect(mockGetCompany).toHaveBeenCalledWith(event, OWN_I);
  });

  it('answers 404 when Geins answers no company', async () => {
    mockGetCompany.mockResolvedValue(null);
    const event = makeEvent({ auth_token: OWN_I }, decidedOwn());

    await expect(get(event)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('refuses a rep who buys for no company', async () => {
    const event = makeEvent({ auth_token: OWN_H }, decidedOwn(OWN_H));

    await expect(get(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(mockGetCompany).not.toHaveBeenCalled();
  });

  it('refuses a buyer', async () => {
    const event = makeEvent({ auth_token: BUYER }, decidedOwn(BUYER));

    await expect(get(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(mockGetCompany).not.toHaveBeenCalled();
  });
});
