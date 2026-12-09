import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';
import type { SessionState } from '../../../server/utils/session';

const cookies = new Map<string, string>();
vi.stubGlobal('getCookie', (_event: unknown, name: string) =>
  cookies.get(name),
);

const {
  pageIdentityOf,
  identityChangeOf,
  currentPageToken,
  guardPageIdentity,
} = await import('../../../server/utils/page-identity');
const { buyerIdOf } = await import('../../../server/utils/cart-owner');

const NAME = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';
const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const HOUR = 3600;
const now = () => Math.floor(Date.now() / 1000);

function token(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part({ exp: now() + HOUR, ...claims })}.sig`;
}

const buyer = (sid: string, extra: Record<string, unknown> = {}) =>
  token({ [NAME]: `${sid}@example.com`, [SID]: sid, MemberId: '2', ...extra });
const repOnly = (sid: string) =>
  token({ [NAME]: `${sid}@example.com`, [SID]: sid, SalesRepId: '7' });
const repBuyer = (sid: string) =>
  token({
    [NAME]: `${sid}@example.com`,
    [SID]: sid,
    SalesRepId: '8',
    MemberId: '4',
  });
const repSession = (sid: string, companyId: string, extra = {}) =>
  token({
    [NAME]: `${sid}@example.com`,
    [SID]: sid,
    SalesRepId: '7',
    SalesRepSession: 'True',
    MemberId: companyId,
    ...extra,
  });

function eventWith(session: SessionState | undefined): H3Event {
  return { context: session ? { session } : {} } as unknown as H3Event;
}
const active = (authToken: string): SessionState => ({
  status: 'active',
  tokens: { authToken, refreshToken: '' },
});
const ANONYMOUS: SessionState = { status: 'anonymous' };

function dataOf(error: unknown) {
  return (error as { data?: unknown; statusCode?: number }) ?? {};
}

beforeEach(() => {
  cookies.clear();
});

describe('pageIdentityOf', () => {
  it('is anon without a token', () => {
    expect(pageIdentityOf(undefined)).toBe('anon');
  });

  it('is null for a sign-in with no sid: never checked', () => {
    expect(pageIdentityOf(token({ [NAME]: 'x', MemberId: '2' }))).toBeNull();
  });

  it('is null for a sign-in whose sid is empty', () => {
    expect(pageIdentityOf(token({ [SID]: '', MemberId: '2' }))).toBeNull();
  });

  it("tells one rep's own buying from its having no customer", () => {
    const own = pageIdentityOf(repBuyer('r-1'))!;
    const none = pageIdentityOf(repOnly('r-1'))!;
    expect(own.split('.')[0]).toBe(none.split('.')[0]);
    expect(own).not.toBe(none);
    expect(own).not.toBe(pageIdentityOf(repSession('r-1', '3')));
  });

  it('is two opaque parts, never the sid or the company id', () => {
    const value = pageIdentityOf(repSession('rep-sid-1', '3'))!;
    expect(value).toMatch(/^[0-9a-f]{16}\.[0-9a-f]{16}$/);
    expect(value).not.toContain('rep-sid-1');
    expect(value).not.toContain('3.');
  });

  it('is the same for two tokens of one buyer (rotation)', () => {
    expect(pageIdentityOf(buyer('b-1', { jti: 'one', exp: now() + 60 }))).toBe(
      pageIdentityOf(buyer('b-1', { jti: 'two', exp: now() + 900 })),
    );
  });

  it("is the same for a rep's renewed session for the same company", () => {
    expect(pageIdentityOf(repSession('r-1', '3', { jti: 'a' }))).toBe(
      pageIdentityOf(repSession('r-1', '3', { jti: 'b', exp: now() + 7200 })),
    );
  });

  it('tells a rep with no customer from anon, and from the same rep in a session', () => {
    const none = pageIdentityOf(repOnly('r-1'));
    expect(none).not.toBe('anon');
    expect(none).not.toBe(pageIdentityOf(repSession('r-1', '3')));
  });

  it('tells two companies and two people apart', () => {
    expect(pageIdentityOf(repSession('r-1', '3'))).not.toBe(
      pageIdentityOf(repSession('r-1', '4')),
    );
    expect(pageIdentityOf(buyer('b-1'))).not.toBe(pageIdentityOf(buyer('b-2')));
  });

  it('is equal exactly when buyerIdOf is equal, wherever buyerIdOf is defined', () => {
    const tokens = [
      buyer('b-1'),
      buyer('b-1', { jti: 'x' }),
      buyer('b-2'),
      repBuyer('r-2'),
      // The same sign-in once the rep is deactivated: no rep claim left.
      token({ [NAME]: 'r-2@example.com', [SID]: 'r-2', MemberId: '4' }),
      repSession('r-1', '3'),
      repSession('r-1', '3', { jti: 'renewed' }),
      repSession('r-1', '4'),
      repSession('r-2', '3'),
    ];
    for (const a of tokens) {
      for (const b of tokens) {
        expect(pageIdentityOf(a) === pageIdentityOf(b)).toBe(
          buyerIdOf(a) === buyerIdOf(b),
        );
      }
    }
  });
});

describe('currentPageToken', () => {
  it('has nothing to compare when no session was decided', () => {
    expect(currentPageToken(eventWith(undefined))).toBeNull();
  });

  it('has nothing to compare when the sign-in expired', () => {
    expect(currentPageToken(eventWith({ status: 'expired' }))).toBeNull();
  });

  it('is no token when anonymous, the session token when active', () => {
    expect(currentPageToken(eventWith(ANONYMOUS))).toEqual({
      token: undefined,
    });
    const t = buyer('b-1');
    expect(currentPageToken(eventWith(active(t)))).toEqual({ token: t });
  });

  it.each([
    ['SALES_REP_SESSION_UNAVAILABLE', 503],
    ['SALES_REP_CUSTOMER_GONE', 409],
    ['SALES_REP_INACTIVE', 403],
  ] as const)(
    "throws the rep session's own refusal %s, never an anon reading",
    (code, statusCode) => {
      const session: SessionState = {
        status: 'refused',
        code,
        own: { authToken: repBuyer('r-2'), refreshToken: 'r' },
        company: { id: '3', name: 'Sonora Lab AB' },
      };
      let thrown: unknown;
      try {
        currentPageToken(eventWith(session));
      } catch (error) {
        thrown = error;
      }
      expect(dataOf(thrown)).toMatchObject({ statusCode, data: { code } });
    },
  );
});

describe('identityChangeOf', () => {
  const change = (page: string, current: string | undefined) =>
    identityChangeOf(eventWith(active(current ?? '')), page, current);

  it('is nothing when the identity is the same', () => {
    const t = buyer('b-1');
    expect(change(pageIdentityOf(t)!, t)).toBeNull();
  });

  it('is nothing when the current sign-in has no sid', () => {
    expect(change('anon', token({ [NAME]: 'x' }))).toBeNull();
  });

  it('is nothing for a header that is not an identity', () => {
    expect(change('not-an-identity', buyer('b-1'))).toBeNull();
  });

  it.each([
    (hex: string) => `${hex}.${hex}.${hex}`,
    (hex: string) => `${hex}.zz${hex.slice(2)}`,
    (hex: string) => `x${hex}.${hex}`,
    (hex: string) => `${hex}.${hex}x`,
    (hex: string) => hex,
  ])('is nothing for a header shaped wrong: %s', (shape) => {
    const [hex] = pageIdentityOf(buyer('b-1'))!.split('.');
    expect(change(shape(hex!), buyer('b-2'))).toBeNull();
  });

  it('answers signed-out when the browser signed out', () => {
    expect(
      dataOf(change(pageIdentityOf(buyer('b-1'))!, undefined)),
    ).toMatchObject({
      statusCode: 409,
      data: { code: 'IDENTITY_CHANGED', now: { kind: 'signed-out' } },
    });
  });

  it('answers the new buyer, by the name claim, after anon or another buyer', () => {
    const expected = {
      statusCode: 409,
      data: {
        code: 'IDENTITY_CHANGED',
        now: { kind: 'buyer', name: 'b-2@example.com' },
      },
    };
    expect(dataOf(change('anon', buyer('b-2')))).toMatchObject(expected);
    expect(
      dataOf(change(pageIdentityOf(buyer('b-1'))!, buyer('b-2'))),
    ).toMatchObject(expected);
  });

  it("answers a rep's own pair as a buyer, and a rep with no customer as a rep", () => {
    expect(dataOf(change('anon', repBuyer('r-2'))).data).toMatchObject({
      now: { kind: 'buyer', name: 'r-2@example.com' },
    });
    expect(dataOf(change('anon', repOnly('r-1'))).data).toMatchObject({
      now: { kind: 'rep', name: 'r-1@example.com' },
    });
  });

  it('answers the new company, named from the company cookie', () => {
    cookies.set('sales_rep_company', '4|active|Example Industri AB');
    expect(
      dataOf(
        change(pageIdentityOf(repSession('r-1', '3'))!, repSession('r-1', '4')),
      ).data,
    ).toEqual({
      code: 'IDENTITY_CHANGED',
      now: { kind: 'customer', companyId: '4', name: 'Example Industri AB' },
    });
  });

  it('answers an empty company name when the cookie names another company', () => {
    cookies.set('sales_rep_company', '9|active|Other AB');
    expect(
      dataOf(
        change(pageIdentityOf(repSession('r-1', '3'))!, repSession('r-1', '4')),
      ).data,
    ).toMatchObject({ now: { kind: 'customer', companyId: '4', name: '' } });
  });

  it('answers an empty name when the token carries none', () => {
    const nameless = token({ [SID]: 'b-9', MemberId: '2' });
    expect(dataOf(change('anon', nameless)).data).toMatchObject({
      now: { kind: 'buyer', name: '' },
    });
  });

  it('answers an empty company name without a company cookie', () => {
    const page = pageIdentityOf(repSession('r-1', '3'))!;
    expect(dataOf(change(page, repSession('r-1', '4'))).data).toMatchObject({
      now: { kind: 'customer', companyId: '4', name: '' },
    });
  });

  it('answers an empty company name when the cookie kept none', () => {
    cookies.set('sales_rep_company', '4|active|');
    const page = pageIdentityOf(repSession('r-1', '3'))!;
    expect(dataOf(change(page, repSession('r-1', '4'))).data).toMatchObject({
      now: { kind: 'customer', companyId: '4', name: '' },
    });
  });

  describe('the lost customer', () => {
    it.each([
      ['rep only', repOnly],
      ['rep who buys', repBuyer],
    ])(
      "answers the lost-customer SALES_REP_CUSTOMER_GONE when the page's company is the lost one (%s)",
      (_label, own) => {
        cookies.set('sales_rep_company', '3|lost|Sonora Lab AB');
        const page = pageIdentityOf(repSession('r-x', '3'))!;
        const error = change(page, own('r-x'));
        expect(dataOf(error)).toMatchObject({
          statusCode: 409,
          data: { code: 'SALES_REP_CUSTOMER_GONE' },
        });
        expect(dataOf(error).data).not.toHaveProperty('now');
      },
    );

    it('answers IDENTITY_CHANGED when another company was lost', () => {
      cookies.set('sales_rep_company', '5|lost|Other AB');
      const page = pageIdentityOf(repSession('r-x', '3'))!;
      expect(dataOf(change(page, repOnly('r-x'))).data).toMatchObject({
        code: 'IDENTITY_CHANGED',
        now: { kind: 'rep' },
      });
    });

    it('answers IDENTITY_CHANGED with no company kept as lost', () => {
      const page = pageIdentityOf(repSession('r-x', '3'))!;
      expect(dataOf(change(page, repOnly('r-x'))).data).toMatchObject({
        code: 'IDENTITY_CHANGED',
        now: { kind: 'rep' },
      });
    });

    it('answers the new customer when the rep moved on to another company', () => {
      cookies.set('sales_rep_company', '3|lost|Sonora Lab AB');
      const page = pageIdentityOf(repSession('r-x', '3'))!;
      expect(dataOf(change(page, repSession('r-x', '4'))).data).toMatchObject({
        code: 'IDENTITY_CHANGED',
        now: { kind: 'customer', companyId: '4' },
      });
    });

    it('answers the buyer, not the lost customer, when another tab chose the own company', () => {
      // Picking the own company deletes the company cookie, so nothing is lost.
      const page = pageIdentityOf(repSession('r-x', '3'))!;
      const error = change(page, repBuyer('r-x'));
      expect(dataOf(error).data).toMatchObject({
        code: 'IDENTITY_CHANGED',
        now: { kind: 'buyer', name: 'r-x@example.com' },
      });
    });

    it('answers IDENTITY_CHANGED when another person signed in', () => {
      cookies.set('sales_rep_company', '3|lost|Sonora Lab AB');
      const page = pageIdentityOf(repSession('r-x', '3'))!;
      expect(dataOf(change(page, repOnly('r-y'))).data).toMatchObject({
        code: 'IDENTITY_CHANGED',
      });
    });
  });
});

describe('guardPageIdentity', () => {
  const post = (
    path: string,
    session: SessionState | undefined,
    header?: string,
    method = 'POST',
  ) =>
    ({
      path,
      method,
      context: session ? { session } : {},
      node: { req: { headers: header ? { 'x-portal-identity': header } : {} } },
    }) as unknown as H3Event;

  const t = buyer('b-1');
  const mine = pageIdentityOf(t)!;
  const other = pageIdentityOf(buyer('b-2'))!;

  it('passes a matching write', () => {
    expect(() =>
      guardPageIdentity(post('/api/cart/items', active(t), mine)),
    ).not.toThrow();
  });

  it('refuses a write rendered for someone else', () => {
    expect(() =>
      guardPageIdentity(post('/api/cart/items', active(t), other)),
    ).toThrow(expect.objectContaining({ statusCode: 409 }));
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])('passes %s', (method) => {
    expect(() =>
      guardPageIdentity(post('/api/cart', active(t), other, method)),
    ).not.toThrow();
  });

  it('passes a path outside /api/', () => {
    expect(() =>
      guardPageIdentity(post('/se/sv/cart', active(t), other)),
    ).not.toThrow();
  });

  it.each([
    '/api/auth/login',
    '/api/auth/logout',
    '/api/auth/register',
    '/api/sales-rep/session',
    '/api/sales-rep/own-company',
    '/api/internal/webhook/config-refresh',
    '/api/newsletter/subscribe',
    '/api/external/anything',
  ])('passes the exempt route %s', (path) => {
    expect(() => guardPageIdentity(post(path, active(t), other))).not.toThrow();
  });

  it('passes a write without the header', () => {
    expect(() =>
      guardPageIdentity(post('/api/cart/items', active(t))),
    ).not.toThrow();
  });

  it('passes when no session was decided', () => {
    expect(() =>
      guardPageIdentity(post('/api/cart/items', undefined, other)),
    ).not.toThrow();
  });

  it('passes an expired sign-in, so the route answers SESSION_EXPIRED as today', () => {
    expect(() =>
      guardPageIdentity(
        post('/api/quotes/drafts', { status: 'expired' }, mine),
      ),
    ).not.toThrow();
  });

  it('reads the query-less path', () => {
    expect(() =>
      guardPageIdentity(post('/api/auth/login?locale=sv', active(t), other)),
    ).not.toThrow();
    expect(() =>
      guardPageIdentity(post('/api/cart/items?locale=sv', active(t), other)),
    ).toThrow();
  });

  it.each([
    ['SALES_REP_SESSION_UNAVAILABLE', 503],
    ['SALES_REP_CUSTOMER_GONE', 409],
    ['SALES_REP_INACTIVE', 403],
  ] as const)(
    "answers the refused rep session's %s, never IDENTITY_CHANGED",
    (code, statusCode) => {
      const session: SessionState = {
        status: 'refused',
        code,
        own: { authToken: repBuyer('r-2'), refreshToken: 'r' },
        company: { id: '3', name: 'Sonora Lab AB' },
      };
      expect(() =>
        guardPageIdentity(
          post(
            '/api/cart/items',
            session,
            pageIdentityOf(repSession('r-2', '3'))!,
          ),
        ),
      ).toThrow(expect.objectContaining({ statusCode, data: { code } }));
    },
  );

  it('passes picking the own company while the customer session is refused', () => {
    const session: SessionState = {
      status: 'refused',
      code: 'SALES_REP_SESSION_UNAVAILABLE',
      own: { authToken: repBuyer('r-2'), refreshToken: 'r' },
      company: { id: '3', name: 'Sonora Lab AB' },
    };
    expect(() =>
      guardPageIdentity(
        post(
          '/api/sales-rep/own-company',
          session,
          pageIdentityOf(repSession('r-2', '3'))!,
        ),
      ),
    ).not.toThrow();
  });
});
