import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

/**
 * A page never disagrees with itself: for the cookies a page was rendered
 * with, the identity `/api/auth/me` answers, sent back as the page's header,
 * is what `/api/auth/identity` and the write guard compare it with. If they
 * ever disagreed, a page would be told another tab changed who is signed in
 * when nothing happened, and a sign-out reload could loop.
 *
 * Every session state runs through the real session middleware, the real
 * session decision, `/api/auth/me`, `/api/auth/identity` and the guard. Only
 * Geins is faked. Each request reads the cookies the browser holds when it is
 * sent; its response writes the browser's cookies, as Set-Cookie does.
 */

type AnyFn = (...args: unknown[]) => unknown;
type Request = H3Event & { cookies: Map<string, string> };

const browser = new Map<string, string>();
vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal('getCookie', (event: Request, name: string) =>
  event.cookies.get(name),
);
vi.stubGlobal('setCookie', (_e: H3Event, name: string, value: string) =>
  browser.set(name, value),
);
vi.stubGlobal('deleteCookie', (_e: H3Event, name: string) =>
  browser.delete(name),
);
vi.stubGlobal('getResponseHeader', () => undefined);
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('appendResponseHeader', vi.fn());
vi.stubGlobal('splitCookiesString', () => []);

vi.mock('../../server/utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const geins = {
  getUser: vi.fn(),
  refresh: vi.fn(),
  getSalesRep: vi.fn(),
  startSalesRepSession: vi.fn(),
};
vi.mock('../../server/services/auth', () => ({
  getUser: (...args: unknown[]) => geins.getUser(...args),
  refresh: (...args: unknown[]) => geins.refresh(...args),
  login: vi.fn(),
  logout: vi.fn(),
}));
vi.mock('../../server/services/sales-rep', () => ({
  getSalesRep: (...args: unknown[]) => geins.getSalesRep(...args),
  startSalesRepSession: (...args: unknown[]) =>
    geins.startSalesRepSession(...args),
}));
vi.mock('../../server/utils/buyer-market-resolver', () => ({
  resolveBuyerMarket: vi.fn().mockResolvedValue(null),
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
vi.stubGlobal('setAuthCookies', cookies.setAuthCookies);
vi.stubGlobal('getSpoofedByCookie', cookies.getSpoofedByCookie);
vi.stubGlobal('getPreviewCookie', cookies.getPreviewCookie);
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);

const session = (await import('../../server/middleware/00.session'))
  .default as AnyFn;
const me = (await import('../../server/api/auth/me.get')).default as AnyFn;
const identityCheck = (await import('../../server/api/auth/identity.get'))
  .default as AnyFn;
const { guardPageIdentity } = await import('../../server/utils/page-identity');

function request(path: string, method: string, header?: string): Request {
  return {
    path,
    method,
    cookies: new Map(browser),
    context: { tenant: { hostname: 'sonoralab.litium.test' } },
    node: {
      req: { headers: header ? { 'x-portal-identity': header } : {} },
    },
  } as unknown as Request;
}

async function answerOf(run: () => unknown) {
  try {
    return { answer: await run() };
  } catch (error) {
    return {
      refused: (error as { data?: { code?: string } }).data?.code ?? 'thrown',
    };
  }
}

// --- tokens -----------------------------------------------------------------

const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const NAME = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';
const nowS = () => Math.floor(Date.now() / 1000);
let serial = 0;
/** A distinct token each time: renewal and rotation remember tokens a while. */
function jwt(claims: Record<string, unknown>): string {
  serial += 1;
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part({ jti: `t${serial}`, ...claims })}.sig`;
}
const buyer = (exp = nowS() + 3600) =>
  jwt({ [SID]: 'buyer-1', [NAME]: 'buyer@example.com', MemberId: '2', exp });
const repOnly = () =>
  jwt({
    [SID]: 'rep-1',
    [NAME]: 'rep@example.com',
    SalesRepId: '7',
    exp: nowS() + 3600,
  });
const repSession = (exp: number) =>
  jwt({
    [SID]: 'rep-1',
    [NAME]: 'rep@example.com',
    SalesRepId: '7',
    MemberId: '3',
    SalesRepSession: 'True',
    exp,
  });

const PROFILE = {
  id: '7',
  name: 'Test Rep',
  email: 'rep@example.com',
  organization: { id: '2', name: 'Agent AB', type: 'AGENT' },
  buysForOwnCompany: false,
  sessionCompany: null,
};

function signedIn(authToken: string, refreshToken = 'refresh-1') {
  browser.set('auth_token', authToken);
  browser.set('refresh_token', refreshToken);
}

// --- the table -------------------------------------------------------------

type Case = {
  state: string;
  arrange: () => void;
  /** What the page is rendered for: `anon`, someone signed in, or nothing to compare. */
  renders: 'anon' | 'signed-in' | null;
  /** A rep's customer session that cannot be renewed just now stays refused. */
  stillRefused?: string;
};

const CASES: Case[] = [
  { state: 'anonymous', renders: 'anon', arrange: () => {} },
  {
    state: 'a buyer, active',
    renders: 'signed-in',
    arrange: () => signedIn(buyer()),
  },
  {
    state: 'a buyer, rotated in this request',
    renders: 'signed-in',
    arrange: () => {
      browser.set('refresh_token', `refresh-${serial + 1}`);
      geins.refresh.mockResolvedValue({
        succeeded: true,
        tokens: { token: buyer(), refreshToken: 'refresh-new', expiresIn: 900 },
        user: { username: 'buyer@example.com' },
      });
    },
  },
  {
    state: 'a rep-only login',
    renders: 'signed-in',
    arrange: () => signedIn(repOnly()),
  },
  {
    state: 'a rep in a customer session',
    renders: 'signed-in',
    arrange: () => {
      signedIn(repOnly());
      browser.set('sales_rep_session', repSession(nowS() + 3600));
      browser.set('sales_rep_company', '3|active|Sonora Lab AB');
    },
  },
  {
    state: 'a rep whose customer session is renewed in this request',
    renders: 'signed-in',
    arrange: () => {
      signedIn(repOnly());
      browser.set('sales_rep_session', repSession(nowS() - 60));
      browser.set('sales_rep_company', '3|active|Sonora Lab AB');
      geins.startSalesRepSession.mockResolvedValue({
        token: repSession(nowS() + 3600),
        company: { id: '3', name: 'Sonora Lab AB' },
      });
    },
  },
  ...(
    [
      ['SALES_REP_CUSTOMER_GONE', errors.ErrorCode.SALES_REP_CUSTOMER_GONE],
      ['SALES_REP_INACTIVE', errors.ErrorCode.SALES_REP_INACTIVE],
    ] as const
  ).map(([code, errorCode]): Case => ({
    state: `refused: ${code}`,
    renders: 'signed-in',
    arrange: () => {
      signedIn(repOnly());
      browser.set('sales_rep_session', repSession(nowS() - 60));
      browser.set('sales_rep_company', '3|active|Sonora Lab AB');
      geins.startSalesRepSession.mockRejectedValue(
        errors.createAppError(errorCode),
      );
    },
  })),
  {
    state: 'refused: SALES_REP_SESSION_UNAVAILABLE',
    renders: 'signed-in',
    arrange: () => {
      signedIn(repOnly());
      browser.set('sales_rep_session', repSession(nowS() - 60));
      browser.set('sales_rep_company', '3|active|Sonora Lab AB');
      geins.startSalesRepSession.mockRejectedValue(new Error('timeout'));
    },
    stillRefused: 'SALES_REP_SESSION_UNAVAILABLE',
  },
  {
    state: 'expired: Geins refused the refresh',
    renders: null,
    arrange: () => {
      browser.set('refresh_token', `refresh-${serial + 1}`);
      geins.refresh.mockResolvedValue({ succeeded: false });
    },
  },
  {
    state: 'undecided: the refresh threw in our own layer',
    renders: 'signed-in',
    arrange: () => {
      signedIn(buyer(nowS() + 30), `refresh-${serial + 1}`);
      geins.refresh.mockRejectedValue(new Error('our layer'));
    },
  },
  {
    state: 'login-as',
    renders: 'signed-in',
    arrange: () => {
      browser.set('auth_token', buyer());
      browser.set('spoofed_by', 'admin@geins.io');
    },
  },
  {
    state: 'stale rep cookies with no auth cookie',
    renders: 'anon',
    arrange: () => {
      browser.set('sales_rep_session', repSession(nowS() + 3600));
      browser.set('sales_rep_company', '3|lost|Sonora Lab AB');
    },
  },
  {
    state: 'after /api/auth/me cleared the cookies',
    renders: 'anon',
    arrange: () => {
      signedIn(buyer());
      geins.getUser.mockResolvedValue({ succeeded: false });
    },
  },
];

beforeEach(() => {
  browser.clear();
  geins.getUser.mockReset().mockResolvedValue({
    succeeded: true,
    user: { username: 'someone@example.com' },
    tokens: { expiresIn: 900 },
  });
  geins.refresh.mockReset();
  geins.getSalesRep.mockReset().mockResolvedValue(PROFILE);
  geins.startSalesRepSession.mockReset();
});

describe('a page never disagrees with itself', () => {
  it.each(CASES)('$state', async ({ arrange, renders, stillRefused }) => {
    arrange();

    // The page load: the session middleware, then /api/auth/me.
    const load = request('/api/auth/me', 'GET');
    await session(load);
    const { identity } = (await me(load)) as { identity: string | null };
    if (renders === 'signed-in') {
      expect(identity).toMatch(/^[0-9a-f]{16}\.[0-9a-f]{16}$/);
    } else {
      expect(identity).toBe(renders);
    }
    const header = identity ?? undefined;

    // The page's identity check, with the cookies the load left.
    const check = request('/api/auth/identity', 'GET', header);
    await session(check);
    const checked = await answerOf(() => identityCheck(check));

    // A write from the same page.
    const write = request('/api/cart/items', 'POST', header);
    await session(write);
    const written = await answerOf(() => guardPageIdentity(write));

    if (stillRefused) {
      expect(checked).toEqual({ refused: stillRefused });
      expect(written).toEqual({ refused: stillRefused });
    } else {
      expect(checked).toEqual({ answer: { changed: false } });
      expect(written).toEqual({ answer: undefined });
    }
  });
});
