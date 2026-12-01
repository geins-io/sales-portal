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

const { isRepOnlyToken, requireSalesRep, salesRepClaimsOf } =
  await import('../../../server/utils/sales-rep');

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

describe('salesRepClaimsOf', () => {
  it('reads no rep from a buyer token', () => {
    expect(salesRepClaimsOf(BUYER)).toBeNull();
  });

  it('reads a rep who buys for no company from a rep-only token', () => {
    expect(salesRepClaimsOf(REP_ONLY)).toEqual({
      salesRepId: '2',
      buysForOwnCompany: false,
    });
  });

  it('reads a rep who also buys for their own company', () => {
    expect(salesRepClaimsOf(REP_BUYER)).toEqual({
      salesRepId: '3',
      buysForOwnCompany: true,
    });
  });

  it('treats an empty SalesRepId as no rep', () => {
    expect(salesRepClaimsOf(FORMER_REP)).toBeNull();
  });

  it('treats an empty MemberId as buying for no company', () => {
    expect(salesRepClaimsOf(token({ SalesRepId: '2', MemberId: '' }))).toEqual({
      salesRepId: '2',
      buysForOwnCompany: false,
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

  it('lets a missing sign-in fail as requireAuth does', async () => {
    mockRequireAuth.mockRejectedValue(new Error('Authentication required'));

    await expect(requireSalesRep(event)).rejects.toThrow(
      'Authentication required',
    );
  });
});
