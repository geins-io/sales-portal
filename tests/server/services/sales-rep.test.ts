import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

const mockQuery = vi.fn();
vi.mock('../../../server/services/_sdk', () => ({
  getTenantSDK: vi.fn().mockResolvedValue({
    core: { graphql: { query: (...args: unknown[]) => mockQuery(...args) } },
  }),
}));

vi.stubGlobal(
  'wrapServiceCall',
  vi.fn(async (fn: () => Promise<unknown>) => fn()),
);

const { getSalesRep, SALES_REP_CACHE_TTL_MS } =
  await import('../../../server/services/sales-rep');

const NAME = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

function token(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(claims)}.signature`;
}

function eventFor(hostname: string): H3Event {
  return { context: { tenant: { hostname } } } as unknown as H3Event;
}

const ANSWER = {
  salesRep: {
    id: '2',
    name: 'Test Rep',
    organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
  },
};

let tokenCount = 0;
/** A rep token no earlier test has cached. */
function freshRepToken(claims: Record<string, unknown> = {}): string {
  tokenCount += 1;
  return token({
    [NAME]: 'rep@example.com',
    SalesRepId: '2',
    jti: `t-${tokenCount}`,
    ...claims,
  });
}

describe('getSalesRep', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mockQuery.mockResolvedValue(ANSWER);
  });

  it('asks salesRep with the rep token and no locale variables', async () => {
    const repToken = freshRepToken();

    await getSalesRep(eventFor('shop.example'), repToken);

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [request] = mockQuery.mock.calls[0]!;
    expect(request).toMatchObject({ userToken: repToken });
    expect(request.queryAsString).toMatch(/\bsalesRep\s*\{/);
    expect(request.queryAsString).not.toMatch(/channelId|languageId|marketId/);
    expect(request.variables ?? {}).toEqual({});
  });

  it('answers the profile with the email from the token', async () => {
    const profile = await getSalesRep(
      eventFor('shop.example'),
      freshRepToken(),
    );

    expect(profile).toEqual({
      id: '2',
      name: 'Test Rep',
      email: 'rep@example.com',
      organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
      buysForOwnCompany: false,
    });
  });

  it('answers an empty email for a token without a name claim', async () => {
    const profile = await getSalesRep(
      eventFor('shop.example'),
      token({ SalesRepId: '2', jti: 'no-name' }),
    );

    expect(profile?.email).toBe('');
  });

  it('works on a request without a tenant', async () => {
    const profile = await getSalesRep(
      { context: {} } as unknown as H3Event,
      freshRepToken(),
    );

    expect(profile?.id).toBe('2');
  });

  it('names the service in a failure', async () => {
    await getSalesRep(eventFor('shop.example'), freshRepToken());

    expect(wrapServiceCall).toHaveBeenCalledWith(
      expect.any(Function),
      'sales-rep',
    );
  });

  it('marks a rep who also buys for their own company', async () => {
    const profile = await getSalesRep(
      eventFor('shop.example'),
      freshRepToken({ MemberId: '4' }),
    );

    expect(profile?.buysForOwnCompany).toBe(true);
  });

  it('answers null for a token without a rep, without asking', async () => {
    const profile = await getSalesRep(
      eventFor('shop.example'),
      token({ [NAME]: 'buyer@example.com', MemberId: '2' }),
    );

    expect(profile).toBeNull();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('answers null when Geins answers no rep', async () => {
    mockQuery.mockResolvedValue({ salesRep: null });

    expect(
      await getSalesRep(eventFor('shop.example'), freshRepToken()),
    ).toBeNull();
  });

  it('asks once for the same token within the cache time', async () => {
    const repToken = freshRepToken();

    await getSalesRep(eventFor('shop.example'), repToken);
    const second = await getSalesRep(eventFor('shop.example'), repToken);

    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(second?.name).toBe('Test Rep');
  });

  it('asks again once the cache time has passed', async () => {
    vi.useFakeTimers();
    const repToken = freshRepToken();

    await getSalesRep(eventFor('shop.example'), repToken);
    vi.advanceTimersByTime(SALES_REP_CACHE_TTL_MS + 1);
    await getSalesRep(eventFor('shop.example'), repToken);

    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('asks again exactly when the cache time runs out', async () => {
    vi.useFakeTimers();
    const repToken = freshRepToken();

    await getSalesRep(eventFor('shop.example'), repToken);
    vi.advanceTimersByTime(SALES_REP_CACHE_TTL_MS);
    await getSalesRep(eventFor('shop.example'), repToken);

    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('keeps one entry per storefront for the same token', async () => {
    const repToken = freshRepToken();

    await getSalesRep(eventFor('a.example'), repToken);
    await getSalesRep(eventFor('b.example'), repToken);

    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('keeps no failure, so the next request asks again', async () => {
    const repToken = freshRepToken();
    mockQuery.mockRejectedValueOnce(new Error('Geins down'));

    await expect(
      getSalesRep(eventFor('shop.example'), repToken),
    ).rejects.toThrow('Geins down');
    const profile = await getSalesRep(eventFor('shop.example'), repToken);

    expect(profile?.id).toBe('2');
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('keeps no empty answer either', async () => {
    const repToken = freshRepToken();
    mockQuery.mockResolvedValueOnce({ salesRep: null });

    await getSalesRep(eventFor('shop.example'), repToken);
    await getSalesRep(eventFor('shop.example'), repToken);

    expect(mockQuery).toHaveBeenCalledTimes(2);
  });
});
