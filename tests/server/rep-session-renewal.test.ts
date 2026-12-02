import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { H3Event } from 'h3';

// ---------------------------------------------------------------------------
// A cookie jar on a fake event, as in session.test.ts: `request` is what the
// browser sent, `response` records every Set-Cookie (null = deleted).
// ---------------------------------------------------------------------------
interface FakeEvent {
  context: Record<string, unknown>;
  request: Record<string, string | undefined>;
  response: Record<string, string | null>;
  maxAge: Record<string, number | undefined>;
  deletedPath: Record<string, string | undefined>;
}

vi.stubGlobal('getResponseHeader', () => undefined);
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('splitCookiesString', () => []);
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
vi.stubGlobal(
  'deleteCookie',
  (event: FakeEvent, name: string, options: { path?: string } = {}) => {
    event.response[name] = null;
    event.deletedPath[name] = options.path;
  },
);

const cookies = await import('../../server/utils/cookies');
vi.stubGlobal('getAuthCookies', cookies.getAuthCookies);
vi.stubGlobal('setAuthCookies', cookies.setAuthCookies);
vi.stubGlobal('clearAuthCookies', cookies.clearAuthCookies);
vi.stubGlobal('getPreviewCookie', cookies.getPreviewCookie);

const errors = await import('../../server/utils/errors');
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);
vi.stubGlobal('getRequestLocale', () => undefined);
vi.stubGlobal('getRequestMarket', () => undefined);
vi.stubGlobal('resolveTenant', vi.fn());
vi.stubGlobal('createError', (input: object) =>
  Object.assign(new Error('refused'), input),
);

const refreshMock = vi.fn();
vi.mock('../../server/services/auth', () => ({
  refresh: (...args: unknown[]) => refreshMock(...args),
}));

const startMock = vi.fn();
vi.mock('../../server/services/sales-rep', () => ({
  startSalesRepSession: (...args: unknown[]) => startMock(...args),
}));

vi.mock('../../server/services/tenant-config', () => ({
  getFeatures: async () => ({}),
}));

const { requireAuth, optionalAuth, resolveSession } =
  await import('../../server/utils/auth');
const { getSessionToken, sessionTokenOrRefuse } =
  await import('../../server/utils/session');
vi.stubGlobal('getSessionToken', getSessionToken);
vi.stubGlobal('sessionTokenOrRefuse', sessionTokenOrRefuse);
const { buildRequestContext } = await import('../../server/services/_sdk');
const { buildConfiguratorContext } =
  await import('../../server/services/configurator');
const {
  canConfigureServer,
  assertQuoteRequestAccess,
  assertQuoteConversationAccess,
} = await import('../../server/utils/feature-access');
const { getRequestIdentity, hasUserToken, hashToken } =
  await import('../../server/utils/request-identity');
const { lostCompanyOf, requireOwnSignIn } =
  await import('../../server/utils/sales-rep');
const { recordEndedSession, renewCustomerSession, RENEWAL_GRACE_MS } =
  await import('../../server/utils/sales-rep-renewal');

// ---------------------------------------------------------------------------
// Tokens with the claims measured on prod, 1 Dec 2026
// ---------------------------------------------------------------------------
const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const now = () => Math.floor(Date.now() / 1000);

let serial = 0;
function claimsJwt(claims: Record<string, unknown>): string {
  // `jti` keeps every token distinct, so no two tests share a renewal entry.
  const body = btoa(JSON.stringify({ jti: ++serial, ...claims })).replace(
    /=+$/,
    '',
  );
  return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
}

/** Rep H: a rep who buys for no company. */
const ownH = (secondsLeft = 900) =>
  claimsJwt({ [SID]: 'rep-sid', SalesRepId: '2', exp: now() + secondsLeft });
/** Rep I: a rep who is also a buyer of its own company 4. */
const ownI = (secondsLeft = 900) =>
  claimsJwt({
    [SID]: 'rep-sid',
    SalesRepId: '2',
    MemberId: '4',
    exp: now() + secondsLeft,
  });
/** A session for company `companyId`, as measured: the rep's sid, the company's MemberId. */
const sessionFor = (companyId: string, secondsLeft = 3600) =>
  claimsJwt({
    [SID]: 'rep-sid',
    SalesRepId: '2',
    MemberId: companyId,
    SalesRepSession: 'True',
    exp: now() + secondsLeft,
  });

const COMPANY_3 = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
};

let refreshes = 0;
const nextRefresh = () => `refresh-${++refreshes}`;

function makeEvent(request: FakeEvent['request']): H3Event & FakeEvent {
  return {
    context: { tenant: { hostname: 'shop.example' } },
    request,
    response: {},
    maxAge: {},
    deletedPath: {},
  } as unknown as H3Event & FakeEvent;
}

/** A rep working for company 3, `secondsLeft` on the session, the own pair live. */
function inSession(
  secondsLeft: number,
  extra: FakeEvent['request'] = {},
  own = ownH(),
) {
  const session = sessionFor('3', secondsLeft);
  const event = makeEvent({
    auth_token: own,
    refresh_token: nextRefresh(),
    sales_rep_session: session,
    sales_rep_company: '3|active|Example Industri AB',
    ...extra,
  });
  return { event, session, own };
}

function renewsTo(companyId = '3') {
  const token = sessionFor(companyId);
  startMock.mockResolvedValue({
    token,
    expiresAt: new Date((now() + 3600) * 1000).toISOString(),
    company: COMPANY_3,
  });
  return token;
}

function refusedWith(code: string) {
  startMock.mockRejectedValue(
    errors.createAppError(
      code as (typeof errors.ErrorCode)[keyof typeof errors.ErrorCode],
    ),
  );
}

const GONE = 'SALES_REP_CUSTOMER_GONE';
const INACTIVE = 'SALES_REP_INACTIVE';
const UNAVAILABLE = 'SALES_REP_SESSION_UNAVAILABLE';

let clock = Date.UTC(2026, 11, 1, 9, 0, 0);

beforeEach(() => {
  refreshMock.mockReset();
  startMock.mockReset();
  vi.useFakeTimers();
  // A minute between tests: a grace entry one test left has expired.
  clock += 60_000;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Renewal
// ---------------------------------------------------------------------------

describe('renewing a customer session', () => {
  it('leaves a session with 90 s or more alone', async () => {
    const { event, session } = inSession(90);

    await resolveSession(event);

    expect(startMock).not.toHaveBeenCalled();
    expect(getSessionToken(event)).toBe(session);
  });

  it('renews a session with less than 90 s left before the route runs', async () => {
    const renewed = renewsTo();
    const { event, own } = inSession(89);

    const state = await resolveSession(event);

    expect(startMock).toHaveBeenCalledWith(event, own, '3');
    expect(state).toMatchObject({
      status: 'active',
      tokens: { authToken: renewed, refreshToken: '' },
      own: { authToken: own },
    });
    expect(buildRequestContext(event)?.userToken).toBe(renewed);
    expect(event.response.sales_rep_session).toBe(renewed);
    expect(event.response.sales_rep_company).toBe(
      '3|active|Example Industri AB',
    );
  });

  it('renews for the same company after more than an hour idle', async () => {
    const renewed = renewsTo();
    const { event, own } = inSession(-(70 * 60));

    await resolveSession(event);

    expect(startMock).toHaveBeenCalledWith(event, own, '3');
    expect(getSessionToken(event)).toBe(renewed);
  });

  it('renews with the own token this request rotated', async () => {
    const renewed = renewsTo();
    const rotatedOwn = ownH(900);
    refreshMock.mockResolvedValue({
      succeeded: true,
      user: { username: 'rep@example.com' },
      tokens: { token: rotatedOwn, refreshToken: 'own-2', expiresIn: 900 },
    });
    const { event } = inSession(-5, {}, ownH(10));

    await resolveSession(event);

    expect(startMock).toHaveBeenCalledWith(event, rotatedOwn, '3');
    expect(getSessionToken(event)).toBe(renewed);
  });

  it('leaves the cart and its owner note alone', async () => {
    renewsTo();
    const { event } = inSession(30, {
      cart_id: 'cart-3',
      cart_owner: 'rep-sid_3|cart-3',
    });

    await resolveSession(event);

    expect(event.response).not.toHaveProperty('cart_id');
    expect(event.response).not.toHaveProperty('cart_owner');
  });

  it('never lets a request in a rep session reach the API with an expired session token', async () => {
    // An own login that outlives the sweep: only the session runs out here.
    const { event: first, session } = inSession(120, {}, ownH(3 * 3600));
    const exp = now() + 120;
    const handouts = (event: H3Event) => [
      () => buildRequestContext(event)?.userToken,
      () => buildConfiguratorContext(event).userToken,
      async () => (await requireAuth(event)).authToken,
      async () => (await optionalAuth(event))?.authToken,
    ];
    let request = first.request;

    for (let step = 0; step <= 2 * 3600 + 120; step += 15) {
      vi.setSystemTime((exp - 120 + step) * 1000);
      const fresh = sessionFor('3', 3600);
      startMock.mockResolvedValue({
        token: fresh,
        expiresAt: '',
        company: COMPANY_3,
      });
      const event = makeEvent({ ...request, refresh_token: nextRefresh() });
      await resolveSession(event);
      for (const handout of handouts(event)) {
        const token = await handout();
        const left =
          Number(JSON.parse(atob(String(token).split('.')[1]!)).exp) - now();
        expect(left).toBeGreaterThan(0);
      }
      // The browser keeps what the response set.
      request = {
        ...request,
        sales_rep_session:
          event.response.sales_rep_session ?? request.sales_rep_session,
      };
    }
    expect(session).toBeTruthy();
  });

  it('starts one session for parallel requests, and answers the same one during the grace window', async () => {
    let finish!: (value: unknown) => void;
    startMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { session, own } = inSession(30);
    const request = {
      auth_token: own,
      refresh_token: nextRefresh(),
      sales_rep_session: session,
    };
    const events = Array.from({ length: 5 }, () => makeEvent(request));

    const pending = events.map((event) => resolveSession(event));
    const renewed = sessionFor('3');
    finish({ token: renewed, expiresAt: '', company: COMPANY_3 });
    await Promise.all(pending);

    expect(startMock).toHaveBeenCalledTimes(1);
    for (const event of events) expect(getSessionToken(event)).toBe(renewed);

    vi.advanceTimersByTime(RENEWAL_GRACE_MS - 1);
    const hop = makeEvent(request);
    await resolveSession(hop);
    expect(startMock).toHaveBeenCalledTimes(1);
    expect(getSessionToken(hop)).toBe(renewed);

    vi.advanceTimersByTime(1);
    renewsTo();
    await resolveSession(makeEvent(request));
    expect(startMock).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

describe('a session cookie that can never count', () => {
  it("drops another rep's session and its company, on the path they were set on", async () => {
    const event = makeEvent({
      auth_token: ownH(),
      refresh_token: nextRefresh(),
      sales_rep_session: claimsJwt({
        [SID]: 'another-rep',
        SalesRepId: '9',
        MemberId: '3',
        SalesRepSession: 'True',
        exp: now() + 3600,
      }),
      sales_rep_company: '3|active|Example Industri AB',
    });

    await resolveSession(event);

    expect(startMock).not.toHaveBeenCalled();
    expect(event.response).toEqual({
      sales_rep_session: null,
      sales_rep_company: null,
    });
    expect(event.deletedPath).toEqual({
      sales_rep_session: '/',
      sales_rep_company: '/',
    });
  });
});

describe('renewCustomerSession', () => {
  it('answers the new session', async () => {
    const renewed = renewsTo();

    expect(
      await renewCustomerSession(makeEvent({}), ownH(), sessionFor('3', 30)),
    ).toEqual({ kind: 'renewed', token: renewed, company: COMPANY_3 });
  });

  it('renews nothing that is not a customer session', async () => {
    await expect(
      renewCustomerSession(makeEvent({}), ownH(), ownH()),
    ).rejects.toThrow('Not a customer session');
    expect(startMock).not.toHaveBeenCalled();
  });

  it('keeps storefronts apart for the same token, and works without one', async () => {
    renewsTo();
    const session = sessionFor('3', 30);
    const other = makeEvent({});
    other.context.tenant = { hostname: 'other.example' };

    await renewCustomerSession(makeEvent({}), ownH(), session);
    await renewCustomerSession(other, ownH(), session);
    await renewCustomerSession(
      { context: {} } as unknown as H3Event,
      ownH(),
      session,
    );

    expect(startMock).toHaveBeenCalledTimes(3);
  });
});

describe('a renewal that is refused', () => {
  it.each([
    ['the company was taken away', 'NOT_FOUND'],
    ['the session has ended', GONE],
  ])('ends the session when %s', async (_case, code) => {
    refusedWith(code);
    const { event } = inSession(-10, {
      cart_id: 'cart-3',
      cart_owner: 'rep-sid_3|cart-3',
    });

    const state = await resolveSession(event);

    expect(state).toMatchObject({
      status: 'refused',
      code: GONE,
      company: { id: '3', name: 'Example Industri AB' },
    });
    expect(event.response.sales_rep_session).toBeNull();
    expect(event.response.sales_rep_company).toBe('3|lost|Example Industri AB');
    // A rep who buys for no company has no cart of its own.
    expect(event.response.cart_id).toBeNull();
    expect(lostCompanyOf(event)).toEqual({
      companyId: '3',
      name: 'Example Industri AB',
    });
  });

  it("settles the cart on rep I's own noted cart, never the lost company's", async () => {
    refusedWith(GONE);
    const { event } = inSession(
      -10,
      { cart_id: 'cart-3', cart_owner: 'rep-sid|cart-own' },
      ownI(),
    );

    await resolveSession(event);

    expect(event.response.cart_id).toBe('cart-own');
    expect(event.response.cart_owner).toBe('rep-sid|cart-own,rep-sid_3|cart-3');
  });

  it('ends the session with no API call for a token another request saw end', async () => {
    const { event, session } = inSession(1800);
    recordEndedSession(session);

    const state = await resolveSession(event);

    expect(startMock).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: 'refused', code: GONE });
    expect(event.response.sales_rep_company).toBe('3|lost|Example Industri AB');
  });

  it('marks the rep inactive', async () => {
    refusedWith(INACTIVE);
    const { event } = inSession(-10);

    const state = await resolveSession(event);

    expect(state).toMatchObject({ status: 'refused', code: INACTIVE });
    expect(event.response.sales_rep_session).toBeNull();
    expect(event.response.sales_rep_company).toBe(
      '3|inactive|Example Industri AB',
    );
  });

  it('names no company it has no name for', async () => {
    refusedWith(GONE);
    const { event } = inSession(-10, { sales_rep_company: undefined });

    expect(await resolveSession(event)).toMatchObject({
      company: { id: '3', name: null },
    });
    expect(event.response.sales_rep_company).toBe('3|lost|');
  });

  it.each([
    ['a throw of its own', new Error('Geins down')],
    [
      'an answer that is no refusal',
      errors.createAppError(errors.ErrorCode.EXTERNAL_API_ERROR),
    ],
  ])(
    'keeps a session with time left when the renewal fails with %s',
    async (_case, failure) => {
      startMock.mockRejectedValue(failure);
      const { event, session, own } = inSession(30);

      expect(await resolveSession(event)).toEqual({
        status: 'active',
        tokens: { authToken: session, refreshToken: '' },
        own: { authToken: own, refreshToken: expect.any(String) },
      });
      expect(event.response).toEqual({});
    },
  );

  it('keeps no session with no time left, however little ran out', async () => {
    startMock.mockRejectedValue(new Error('Geins down'));
    const { event } = inSession(0);

    expect(await resolveSession(event)).toMatchObject({
      status: 'refused',
      code: UNAVAILABLE,
    });
  });

  it('keeps the own rotation on a refusal, so the profile read needs no second one', async () => {
    refusedWith(GONE);
    const rotatedOwn = ownH(900);
    const rotation = {
      succeeded: true,
      user: { username: 'rep@example.com' },
      tokens: { token: rotatedOwn, refreshToken: 'own-3', expiresIn: 900 },
    };
    refreshMock.mockResolvedValue(rotation);
    const { event } = inSession(-10, {}, ownH(10));

    expect(await resolveSession(event)).toMatchObject({
      status: 'refused',
      own: { authToken: rotatedOwn },
      rotation,
    });
  });

  it('does not keep a failure: the next request tries again', async () => {
    startMock.mockRejectedValueOnce(new Error('Geins down'));
    const { event, session, own } = inSession(30);
    await resolveSession(event);

    const renewed = renewsTo();
    const next = makeEvent({
      auth_token: own,
      refresh_token: nextRefresh(),
      sales_rep_session: session,
    });
    await resolveSession(next);

    expect(getSessionToken(next)).toBe(renewed);
  });
});

// ---------------------------------------------------------------------------
// Fail closed
// ---------------------------------------------------------------------------

describe('a customer session that cannot be renewed right now', () => {
  /** Rep I, whose own token is a valid buyer of its own company. */
  async function unavailable() {
    startMock.mockRejectedValue(new Error('Geins down'));
    const own = ownI();
    const { event } = inSession(-10, {}, own);
    await resolveSession(event);
    return { event, own };
  }

  it('keeps both rep cookies, so the next request tries again', async () => {
    const { event } = await unavailable();

    expect(lostCompanyOf(event)).toBeNull();
    expect(event.context.session).toMatchObject({
      status: 'refused',
      code: UNAVAILABLE,
    });
    expect(event.response).toEqual({});
  });

  it('never speaks with the own token or as anonymous', async () => {
    const { event, own } = await unavailable();
    const refused = { data: { code: UNAVAILABLE } };

    await expect(requireAuth(event)).rejects.toMatchObject(refused);
    await expect(optionalAuth(event)).rejects.toMatchObject(refused);
    expect(() => buildRequestContext(event)).toThrow();
    expect(() => buildConfiguratorContext(event)).toThrow();
    expect(() => getRequestIdentity(event)).toThrow();
    await expect(canConfigureServer(event)).rejects.toMatchObject(refused);
    await expect(assertQuoteRequestAccess(event)).rejects.toMatchObject(
      refused,
    );
    await expect(assertQuoteConversationAccess(event)).rejects.toMatchObject(
      refused,
    );
    expect(getSessionToken(event)).toBeUndefined();
    expect(getSessionToken(event)).not.toBe(own);
  });

  it('counts as signed in for caching', async () => {
    const { event } = await unavailable();

    expect(hasUserToken(event)).toBe(true);
  });

  it("still gives the rep's own routes the own pair", async () => {
    const { event, own } = await unavailable();

    expect(await requireOwnSignIn(event)).toMatchObject({ authToken: own });
  });

  it('refuses on the undecided path too, never the own cookie', () => {
    const own = ownI();
    const event = makeEvent({
      auth_token: own,
      sales_rep_session: sessionFor('3', -10),
    });

    expect(() => sessionTokenOrRefuse(event)).toThrow(
      expect.objectContaining({ data: { code: UNAVAILABLE } }),
    );
    expect(getSessionToken(event)).toBeUndefined();
  });

  it('uses a live session on the undecided path, also in its last 90 s', () => {
    const session = sessionFor('3', 30);
    const event = makeEvent({ auth_token: ownI(), sales_rep_session: session });

    expect(sessionTokenOrRefuse(event)).toBe(session);
    expect(getRequestIdentity(event)).toBe(hashToken(session));
  });
});

describe("the rep's own login", () => {
  it('ends with every rep cookie when its refresh is refused', async () => {
    refreshMock.mockResolvedValue({ succeeded: false });
    const { event } = inSession(-10, {}, ownH(-1));

    expect(await resolveSession(event)).toEqual({ status: 'expired' });
    expect(event.response.sales_rep_session).toBeNull();
    expect(event.response.sales_rep_company).toBeNull();
    expect(startMock).not.toHaveBeenCalled();
    await expect(requireOwnSignIn(event)).rejects.toMatchObject({
      data: { code: 'SESSION_EXPIRED' },
    });
  });
});

describe('the rep cookie lifetime', () => {
  it('follows remember-me: kept for 30 days', async () => {
    renewsTo();
    const { event } = inSession(30);

    await resolveSession(event);

    expect(event.maxAge.sales_rep_session).toBe(30 * 24 * 60 * 60);
    expect(event.maxAge.sales_rep_company).toBe(30 * 24 * 60 * 60);
  });

  it('follows remember-me: gone with the browser session', async () => {
    renewsTo();
    const { event } = inSession(30, { session_only: '1' });

    await resolveSession(event);

    expect(event.response.sales_rep_session).toBeTruthy();
    expect(event.maxAge.sales_rep_session).toBeUndefined();
    expect(event.maxAge.sales_rep_company).toBeUndefined();
  });
});
