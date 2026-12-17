import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { H3Event } from 'h3';

const mockResolveSession = vi.fn();
vi.mock('../../../server/utils/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/auth')>()),
  resolveSession: (...args: unknown[]) => mockResolveSession(...args),
}));
vi.mock('../../../server/utils/errors', () => ({
  createAppError: (code: string, message: string) =>
    Object.assign(new Error(message), { code }),
  ErrorCode: {
    FORBIDDEN: 'FORBIDDEN',
    UNAUTHORIZED: 'UNAUTHORIZED',
    SESSION_EXPIRED: 'SESSION_EXPIRED',
  },
}));
const cookies: Record<string, string | undefined> = {};
vi.stubGlobal('getCookie', (_event: unknown, name: string) => cookies[name]);

const {
  customerSessionFor,
  isLiveToken,
  isRepOnlyToken,
  lostCompanyOf,
  requireOwnSignIn,
  requireSalesRep,
  salesRepClaimsOf,
} = await import('../../../server/utils/sales-rep');

// Claim sets as measured on real Geins sign-in tokens, 1 Dec 2026.
const NAME = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';
const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';

function token(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(claims)}.signature`;
}

const BUYER = token({
  [NAME]: 'buyer@example.com',
  [SID]: 'b-1',
  MemberId: '2',
  CustomerType: '2',
});
const REP_ONLY = token({
  [NAME]: 'rep@example.com',
  [SID]: 'r-1',
  SalesRepId: '2',
});
const REP_BUYER = token({
  [NAME]: 'rep-buyer@example.com',
  [SID]: 'r-2',
  SalesRepId: '3',
  MemberId: '4',
  CustomerType: '2',
});
const FORMER_REP = token({ [NAME]: 'former@example.com', SalesRepId: '' });

const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

/** A customer session for company 3 started by REP_ONLY, as measured on prod. */
function sessionToken(claims: Record<string, unknown> = {}): string {
  return token({
    [NAME]: 'rep@example.com',
    [SID]: 'r-1',
    SalesRepId: '2',
    MemberId: '3',
    CustomerType: '2',
    SalesRepSession: 'True',
    SalesOrganizationId: '2',
    exp: inAnHour(),
    ...claims,
  });
}

describe('salesRepClaimsOf', () => {
  it('reads no rep from a buyer token', () => {
    expect(salesRepClaimsOf(BUYER)).toBeNull();
  });

  it('reads a rep who buys for no company from a rep-only token', () => {
    expect(salesRepClaimsOf(REP_ONLY)).toEqual({
      salesRepId: '2',
      buysForOwnCompany: false,
      sessionCompanyId: null,
    });
  });

  it('reads a rep who also buys for their own company', () => {
    expect(salesRepClaimsOf(REP_BUYER)).toEqual({
      salesRepId: '3',
      buysForOwnCompany: true,
      sessionCompanyId: null,
    });
  });

  it('reads a customer session as working for the company, not buying for its own', () => {
    expect(salesRepClaimsOf(sessionToken())).toEqual({
      salesRepId: '2',
      buysForOwnCompany: false,
      sessionCompanyId: '3',
    });
  });

  it('reads no session without the SalesRepSession claim set to True', () => {
    expect(
      salesRepClaimsOf(sessionToken({ SalesRepSession: 'False' })),
    ).toMatchObject({ buysForOwnCompany: true, sessionCompanyId: null });
    expect(
      salesRepClaimsOf(sessionToken({ SalesRepSession: undefined })),
    ).toMatchObject({ buysForOwnCompany: true, sessionCompanyId: null });
  });

  it('reads no session company from a session with no MemberId', () => {
    expect(salesRepClaimsOf(sessionToken({ MemberId: '' }))).toMatchObject({
      buysForOwnCompany: false,
      sessionCompanyId: null,
    });
  });

  it('treats an empty SalesRepId as no rep', () => {
    expect(salesRepClaimsOf(FORMER_REP)).toBeNull();
  });

  it('treats an empty MemberId as buying for no company', () => {
    expect(salesRepClaimsOf(token({ SalesRepId: '2', MemberId: '' }))).toEqual({
      salesRepId: '2',
      buysForOwnCompany: false,
      sessionCompanyId: null,
    });
  });

  it('reads no rep from a missing or unreadable token', () => {
    expect(salesRepClaimsOf(undefined)).toBeNull();
    expect(salesRepClaimsOf('')).toBeNull();
    expect(salesRepClaimsOf('not-a-token')).toBeNull();
  });

  it('reads no rep from a claim that is not a string', () => {
    expect(salesRepClaimsOf(token({ SalesRepId: 2 }))).toBeNull();
  });
});

describe('isRepOnlyToken', () => {
  it('is true only for a rep who buys for no company', () => {
    expect(isRepOnlyToken(REP_ONLY)).toBe(true);
    expect(isRepOnlyToken(REP_BUYER)).toBe(false);
    expect(isRepOnlyToken(BUYER)).toBe(false);
    expect(isRepOnlyToken(FORMER_REP)).toBe(false);
    expect(isRepOnlyToken(undefined)).toBe(false);
  });

  it('is false in a customer session', () => {
    expect(isRepOnlyToken(sessionToken())).toBe(false);
  });
});

describe('customerSessionFor', () => {
  it('uses a live session started by the same rep login', () => {
    expect(customerSessionFor(REP_ONLY, sessionToken())).toBe('use');
  });

  it('ignores the cookie and keeps it when there is no session or no own token', () => {
    expect(customerSessionFor(REP_ONLY, undefined)).toBe('ignore');
    expect(customerSessionFor(REP_ONLY, '')).toBe('ignore');
    expect(customerSessionFor(undefined, sessionToken())).toBe('ignore');
    expect(customerSessionFor('', sessionToken())).toBe('ignore');
  });

  it('drops a session another login started', () => {
    expect(
      customerSessionFor(REP_ONLY, sessionToken({ [SID]: 'r-other' })),
    ).toBe('drop');
    expect(
      customerSessionFor(REP_ONLY, sessionToken({ SalesRepId: '9' })),
    ).toBe('drop');
    expect(customerSessionFor(REP_BUYER, sessionToken())).toBe('drop');
  });

  it('drops a session next to an own token it cannot read', () => {
    expect(customerSessionFor('not-a-token', sessionToken())).toBe('drop');
  });

  it('drops a session next to a buyer or a former rep', () => {
    expect(customerSessionFor(BUYER, sessionToken({ [SID]: 'b-1' }))).toBe(
      'drop',
    );
    expect(customerSessionFor(FORMER_REP, sessionToken())).toBe('drop');
  });

  it('drops a token that is not a customer session', () => {
    expect(
      customerSessionFor(
        REP_ONLY,
        sessionToken({ SalesRepSession: undefined }),
      ),
    ).toBe('drop');
    expect(customerSessionFor(REP_ONLY, REP_ONLY)).toBe('drop');
    expect(customerSessionFor(REP_ONLY, 'not-a-token')).toBe('drop');
  });

  it('renews a session of the same rep with less than 90 s left, also long after its hour', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: now + 90 }))).toBe(
      'use',
    );
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: now + 89 }))).toBe(
      'renew',
    );
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: now }))).toBe(
      'renew',
    );
    expect(
      customerSessionFor(REP_ONLY, sessionToken({ exp: now - 5 * 3600 })),
    ).toBe('renew');
  });

  it('drops a session it cannot read the end of', () => {
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: undefined }))).toBe(
      'drop',
    );
    const now = Math.floor(Date.now() / 1000);
    expect(
      customerSessionFor(REP_ONLY, sessionToken({ exp: String(now - 10) })),
    ).toBe('drop');
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: 'soon' }))).toBe(
      'drop',
    );
  });

  it('never renews a session another login started, however old', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(
      customerSessionFor(
        REP_ONLY,
        sessionToken({ [SID]: 'r-other', exp: now - 10 }),
      ),
    ).toBe('drop');
  });

  it('counts the sid as the person: a new login of the same rep keeps the session', () => {
    const newLogin = token({
      [NAME]: 'rep@example.com',
      [SID]: 'r-1',
      SalesRepId: '2',
      jti: 'another-sign-in',
    });
    expect(customerSessionFor(newLogin, sessionToken())).toBe('use');
  });

  it('drops a session when either login lacks a sid', () => {
    const noSid = token({ SalesRepId: '2' });
    expect(customerSessionFor(noSid, sessionToken({ [SID]: undefined }))).toBe(
      'drop',
    );
  });
});

describe('requireOwnSignIn', () => {
  const own = { authToken: REP_ONLY, refreshToken: 'r' };

  beforeEach(() => {
    mockResolveSession.mockReset();
    delete cookies.auth_token;
    delete cookies.refresh_token;
  });

  it('answers the own pair under a customer session', async () => {
    mockResolveSession.mockResolvedValue({
      status: 'active',
      tokens: { authToken: sessionToken(), refreshToken: '' },
      own,
    });

    expect(await requireOwnSignIn({} as H3Event)).toEqual(own);
  });

  it('answers the own pair while the customer session is refused', async () => {
    mockResolveSession.mockResolvedValue({
      status: 'refused',
      code: 'SALES_REP_SESSION_UNAVAILABLE',
      own,
      company: { id: '3', name: null },
    });

    expect(await requireOwnSignIn({} as H3Event)).toEqual(own);
  });

  it('answers the pair itself with no session on top', async () => {
    mockResolveSession.mockResolvedValue({ status: 'active', tokens: own });

    expect(await requireOwnSignIn({} as H3Event)).toEqual(own);
  });

  it('reads the auth cookie when nothing decided the session', async () => {
    mockResolveSession.mockResolvedValue(undefined);
    cookies.auth_token = REP_ONLY;
    cookies.refresh_token = 'r';

    expect(await requireOwnSignIn({} as H3Event)).toEqual(own);
  });

  it('refuses an ended login and a visitor', async () => {
    mockResolveSession.mockResolvedValue({ status: 'expired' });
    await expect(requireOwnSignIn({} as H3Event)).rejects.toMatchObject({
      code: 'SESSION_EXPIRED',
    });

    mockResolveSession.mockResolvedValue({ status: 'anonymous' });
    await expect(requireOwnSignIn({} as H3Event)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    mockResolveSession.mockResolvedValue(undefined);
    await expect(requireOwnSignIn({} as H3Event)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('is called only by the routes that act for the rep itself', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const callers = readdirSync('server', { recursive: true })
      .map((file) => `server/${String(file).replaceAll('\\', '/')}`)
      .filter(
        (file) =>
          file.endsWith('.ts') &&
          readFileSync(file, 'utf8').includes('requireOwnSignIn('),
      )
      .sort();

    expect(callers).toEqual([
      'server/api/auth/me.get.ts',
      'server/api/sales-rep/session.post.ts',
      'server/utils/sales-rep.ts',
    ]);
  });
});

describe('requireSalesRep', () => {
  beforeEach(() => {
    mockResolveSession.mockReset();
  });

  const decided = (authToken: string, own?: string) =>
    mockResolveSession.mockResolvedValue({
      status: 'active',
      tokens: { authToken, refreshToken: own ? '' : 'r' },
      ...(own ? { own: { authToken: own, refreshToken: 'r' } } : {}),
    });

  it('answers the token of a rep who buys for no company', async () => {
    decided(REP_ONLY);

    expect(await requireSalesRep({} as H3Event)).toBe(REP_ONLY);
  });

  it('answers the token of a rep who also buys', async () => {
    decided(REP_BUYER);

    expect(await requireSalesRep({} as H3Event)).toBe(REP_BUYER);
  });

  it("answers the rep's own token in a customer session, not the session's", async () => {
    decided(sessionToken(), REP_ONLY);

    expect(await requireSalesRep({} as H3Event)).toBe(REP_ONLY);
  });

  it('refuses a buyer and a former rep', async () => {
    for (const authToken of [BUYER, FORMER_REP]) {
      decided(authToken);

      await expect(requireSalesRep({} as H3Event)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    }
  });

  it('refuses when the auth cookie itself holds a session', async () => {
    decided(sessionToken());

    await expect(requireSalesRep({} as H3Event)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('the company cookie', () => {
  afterEach(() => {
    delete cookies.sales_rep_company;
  });

  it.each(['active', 'lost', 'inactive'] as const)(
    'reads the state %s',
    async (state) => {
      const { getSalesRepCompanyCookie } =
        await import('../../../server/utils/cookies');
      cookies.sales_rep_company = `3|${state}|Example Industri AB`;

      expect(getSalesRepCompanyCookie({} as H3Event)).toEqual({
        id: '3',
        state,
        name: 'Example Industri AB',
      });
    },
  );
});

describe('isLiveToken', () => {
  it('counts a token live while a second is left, not at its end', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(isLiveToken(sessionToken({ exp: now + 1 }))).toBe(true);
    expect(isLiveToken(sessionToken({ exp: now }))).toBe(false);
    expect(isLiveToken(undefined)).toBe(false);
    expect(isLiveToken(sessionToken({ exp: undefined }))).toBe(false);
  });
});

describe('lostCompanyOf', () => {
  afterEach(() => {
    delete cookies.sales_rep_company;
  });

  it('answers the company this browser lost, with its name', () => {
    cookies.sales_rep_company = '3|lost|Example Industri AB';
    expect(lostCompanyOf({} as H3Event)).toEqual({
      companyId: '3',
      name: 'Example Industri AB',
    });
  });

  it('keeps a name with the separator in it whole, and reads no name as null', () => {
    cookies.sales_rep_company = '3|lost|A | B AB';
    expect(lostCompanyOf({} as H3Event)?.name).toBe('A | B AB');

    cookies.sales_rep_company = '3|lost|';
    expect(lostCompanyOf({} as H3Event)?.name).toBeNull();
  });

  it('answers the refused request: the company gone, and nothing for another refusal', () => {
    const refused = (code: string) =>
      ({
        context: {
          session: {
            status: 'refused',
            code,
            own: { authToken: REP_ONLY, refreshToken: 'r' },
            company: { id: '3', name: 'Example Industri AB' },
          },
        },
      }) as unknown as H3Event;
    cookies.sales_rep_company = '3|active|Example Industri AB';

    expect(lostCompanyOf(refused('SALES_REP_CUSTOMER_GONE'))).toEqual({
      companyId: '3',
      name: 'Example Industri AB',
    });
    expect(lostCompanyOf(refused('SALES_REP_SESSION_UNAVAILABLE'))).toBeNull();
  });

  it('answers null for an active or inactive company, or no readable cookie', () => {
    for (const value of [
      '3|active|Example Industri AB',
      '3|inactive|',
      '3|lost',
      '3|gone|X',
      '|lost|X',
      'garbage',
      undefined,
    ]) {
      cookies.sales_rep_company = value;
      expect(lostCompanyOf({} as H3Event)).toBeNull();
    }
  });
});
