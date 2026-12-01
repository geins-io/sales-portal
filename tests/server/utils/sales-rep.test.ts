import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

const mockRequireAuth = vi.fn();
vi.mock('../../../server/utils/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/auth')>()),
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}));
vi.stubGlobal(
  'createAppError',
  vi.fn((code: string, message: string) =>
    Object.assign(new Error(message), { code }),
  ),
);
vi.stubGlobal('ErrorCode', { FORBIDDEN: 'FORBIDDEN' });
const cookies: Record<string, string | undefined> = {};
vi.stubGlobal('getCookie', (_event: unknown, name: string) => cookies[name]);

const {
  customerSessionFor,
  isRepOnlyToken,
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

  it('drops a session whose hour is over, and keeps one with a second left', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: now }))).toBe(
      'drop',
    );
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: now + 5 }))).toBe(
      'use',
    );
    expect(customerSessionFor(REP_ONLY, sessionToken({ exp: undefined }))).toBe(
      'drop',
    );
  });

  it('drops a session when either login lacks a sid', () => {
    const noSid = token({ SalesRepId: '2' });
    expect(customerSessionFor(noSid, sessionToken({ [SID]: undefined }))).toBe(
      'drop',
    );
  });
});

describe('requireSalesRep', () => {
  const event = {} as H3Event;

  beforeEach(() => {
    mockRequireAuth.mockReset();
  });

  it('answers the token of a rep who buys for no company', async () => {
    mockRequireAuth.mockResolvedValue({ authToken: REP_ONLY });

    expect(await requireSalesRep(event)).toBe(REP_ONLY);
  });

  it('answers the token of a rep who also buys', async () => {
    mockRequireAuth.mockResolvedValue({ authToken: REP_BUYER });

    expect(await requireSalesRep(event)).toBe(REP_BUYER);
  });

  it('refuses a buyer and a former rep', async () => {
    for (const authToken of [BUYER, FORMER_REP]) {
      mockRequireAuth.mockResolvedValue({ authToken });

      await expect(requireSalesRep(event)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    }
  });

  describe("in a rep's customer session", () => {
    const SESSION = sessionToken();

    beforeEach(() => {
      delete cookies.auth_token;
    });

    it("answers the rep's own token, not the session's", async () => {
      mockRequireAuth.mockResolvedValue({ authToken: SESSION });
      const decided = {
        context: {
          session: {
            status: 'active',
            tokens: { authToken: SESSION, refreshToken: '' },
            own: { authToken: REP_ONLY, refreshToken: 'r' },
          },
        },
      } as unknown as H3Event;

      expect(await requireSalesRep(decided)).toBe(REP_ONLY);
    });

    it('reads the own token from its cookie when the session is undecided', async () => {
      mockRequireAuth.mockResolvedValue({ authToken: SESSION });
      cookies.auth_token = REP_ONLY;

      expect(await requireSalesRep({ context: {} } as H3Event)).toBe(REP_ONLY);
    });

    it('refuses when no own token can be read', async () => {
      mockRequireAuth.mockResolvedValue({ authToken: SESSION });

      await expect(
        requireSalesRep({ context: {} } as H3Event),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('refuses when the auth cookie itself holds a session', async () => {
      mockRequireAuth.mockResolvedValue({ authToken: SESSION });
      cookies.auth_token = SESSION;

      await expect(
        requireSalesRep({ context: {} } as H3Event),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
  });

  it('lets a missing sign-in fail as requireAuth does', async () => {
    mockRequireAuth.mockRejectedValue(new Error('Authentication required'));

    await expect(requireSalesRep(event)).rejects.toThrow(
      'Authentication required',
    );
  });
});
