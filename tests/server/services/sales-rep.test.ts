import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

const mockQuery = vi.fn();
const mockMutation = vi.fn();
vi.mock('../../../server/services/_sdk', () => ({
  getTenantSDK: vi.fn().mockResolvedValue({
    core: {
      graphql: {
        query: (...args: unknown[]) => mockQuery(...args),
        mutation: (...args: unknown[]) => mockMutation(...args),
      },
    },
  }),
}));

const errors = await import('../../../server/utils/errors');
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);

vi.stubGlobal(
  'wrapServiceCall',
  vi.fn(async (fn: () => Promise<unknown>) => fn()),
);

const {
  getSalesRep,
  getSalesRepCompany,
  listSalesRepCompanies,
  startSalesRepSession,
  SALES_REP_CACHE_TTL_MS,
} = await import('../../../server/services/sales-rep');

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
      sessionCompany: null,
    });
  });

  it('asks for the company of a customer session', async () => {
    await getSalesRep(eventFor('shop.example'), freshRepToken());

    const [request] = mockQuery.mock.calls[0]!;
    expect(request.queryAsString).toMatch(
      /sessionCompany\s*\{\s*id\s+name\s+customerNumber\s*\}/,
    );
  });

  it('answers the company a session is for', async () => {
    mockQuery.mockResolvedValue({
      salesRep: {
        ...ANSWER.salesRep,
        sessionCompany: {
          id: '3',
          name: 'Example Industri AB',
          customerNumber: '777777',
        },
      },
    });

    const profile = await getSalesRep(
      eventFor('shop.example'),
      freshRepToken(),
    );

    expect(profile?.sessionCompany).toEqual({
      id: '3',
      name: 'Example Industri AB',
      customerNumber: '777777',
    });
  });

  it('answers no customer number for a session company with an empty one', async () => {
    mockQuery.mockResolvedValue({
      salesRep: {
        ...ANSWER.salesRep,
        sessionCompany: {
          id: '3',
          name: 'Example Industri AB',
          customerNumber: '',
        },
      },
    });

    const profile = await getSalesRep(
      eventFor('shop.example'),
      freshRepToken(),
    );

    expect(profile?.sessionCompany?.customerNumber).toBeNull();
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

  it('asks every time for a customer session: an ended session must show at once', async () => {
    const sessionToken = freshRepToken({
      MemberId: '3',
      SalesRepSession: 'True',
    });

    await getSalesRep(eventFor('shop.example'), sessionToken);
    await getSalesRep(eventFor('shop.example'), sessionToken);

    expect(mockQuery).toHaveBeenCalledTimes(2);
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

// Shapes as measured on the prod merchant API, 1 Dec 2026.
const RAW_COMPANY = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
  districtId: '1',
  districtName: 'Test district',
  access: 'BOTH',
};
const RAW_NO_DISTRICT = {
  id: '4',
  name: 'Testkund Norr AB',
  customerNumber: '',
  districtId: null,
  districtName: null,
  access: 'DIRECT',
};

describe('listSalesRepCompanies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockResolvedValue({
      salesRepCompanies: {
        count: 3,
        page: 2,
        pageSize: 25,
        companies: [RAW_COMPANY, RAW_NO_DISTRICT],
      },
    });
  });

  it('asks with search, skip and take and no locale variables', async () => {
    const repToken = freshRepToken();

    await listSalesRepCompanies(eventFor('shop.example'), repToken, {
      search: '8888',
      skip: 25,
      take: 25,
    });

    const [request] = mockQuery.mock.calls[0]!;
    expect(request).toMatchObject({
      userToken: repToken,
      variables: { search: '8888', skip: 25, take: 25 },
    });
    expect(request.queryAsString).toMatch(/\bsalesRepCompanies\s*\(/);
    expect(request.queryAsString).not.toMatch(/channelId|languageId|marketId/);
  });

  it('sends no search when there is none', async () => {
    await listSalesRepCompanies(eventFor('shop.example'), freshRepToken(), {
      skip: 0,
      take: 25,
    });

    const [request] = mockQuery.mock.calls[0]!;
    expect(request.variables).toEqual({ skip: 0, take: 25 });
  });

  it('answers the count and the companies with district and access', async () => {
    const answer = await listSalesRepCompanies(
      eventFor('shop.example'),
      freshRepToken(),
      { skip: 0, take: 25 },
    );

    expect(answer).toEqual({
      count: 3,
      companies: [
        {
          id: '3',
          name: 'Example Industri AB',
          customerNumber: '777777',
          district: { id: '1', name: 'Test district' },
          access: 'BOTH',
        },
        {
          id: '4',
          name: 'Testkund Norr AB',
          customerNumber: null,
          district: null,
          access: 'DIRECT',
        },
      ],
    });
  });

  it('names no district unless Geins answers both its id and name', async () => {
    mockQuery.mockResolvedValue({
      salesRepCompanies: {
        count: 2,
        companies: [
          { ...RAW_COMPANY, districtName: null },
          { ...RAW_COMPANY, id: '5', districtId: null },
        ],
      },
    });

    const { companies } = await listSalesRepCompanies(
      eventFor('shop.example'),
      freshRepToken(),
      { skip: 0, take: 25 },
    );

    expect(companies.map((c) => c.district)).toEqual([null, null]);
  });

  it('answers an empty list when Geins answers none', async () => {
    mockQuery.mockResolvedValue({ salesRepCompanies: null });

    expect(
      await listSalesRepCompanies(eventFor('shop.example'), freshRepToken(), {
        skip: 0,
        take: 25,
      }),
    ).toEqual({ count: 0, companies: [] });
  });

  it('asks again every time: a company moved away must be gone', async () => {
    const repToken = freshRepToken();
    const page = { skip: 0, take: 25 };

    await listSalesRepCompanies(eventFor('shop.example'), repToken, page);
    await listSalesRepCompanies(eventFor('shop.example'), repToken, page);

    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('names the service in a failure', async () => {
    await listSalesRepCompanies(eventFor('shop.example'), freshRepToken(), {
      skip: 0,
      take: 25,
    });

    expect(wrapServiceCall).toHaveBeenCalledWith(
      expect.any(Function),
      'sales-rep',
    );
  });
});

describe('getSalesRepCompany', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks salesRepCompany with the id and no locale variables', async () => {
    mockQuery.mockResolvedValue({ salesRepCompany: RAW_COMPANY });
    const repToken = freshRepToken();

    await getSalesRepCompany(eventFor('shop.example'), repToken, '3');

    const [request] = mockQuery.mock.calls[0]!;
    expect(request).toMatchObject({
      userToken: repToken,
      variables: { companyId: '3' },
    });
    expect(request.queryAsString).toMatch(/\bsalesRepCompany\s*\(/);
    expect(request.queryAsString).not.toMatch(/channelId|languageId|marketId/);
  });

  it('answers the company', async () => {
    mockQuery.mockResolvedValue({ salesRepCompany: RAW_NO_DISTRICT });

    expect(
      await getSalesRepCompany(eventFor('shop.example'), freshRepToken(), '4'),
    ).toEqual({
      id: '4',
      name: 'Testkund Norr AB',
      customerNumber: null,
      district: null,
      access: 'DIRECT',
    });
  });

  it("answers null for a company that is not the rep's", async () => {
    mockQuery.mockResolvedValue({ salesRepCompany: null });

    expect(
      await getSalesRepCompany(
        eventFor('shop.example'),
        freshRepToken(),
        '999999',
      ),
    ).toBeNull();
  });

  it('names the service in a failure', async () => {
    mockQuery.mockResolvedValue({ salesRepCompany: null });

    await getSalesRepCompany(eventFor('shop.example'), freshRepToken(), '3');

    expect(wrapServiceCall).toHaveBeenCalledWith(
      expect.any(Function),
      'sales-rep',
    );
  });
});

describe('startSalesRepSession', () => {
  const STARTED = {
    startSalesRepSession: {
      token: 'session-token',
      expiresAt: '2026-12-01T12:38:15+00:00',
      company: {
        id: '3',
        name: 'Example Industri AB',
        customerNumber: '777777',
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockMutation.mockResolvedValue(STARTED);
  });

  it('starts the session with the rep token, the company id and no locale variables', async () => {
    await startSalesRepSession(eventFor('shop.example'), 'own-token', '3');

    expect(mockMutation).toHaveBeenCalledTimes(1);
    const [request] = mockMutation.mock.calls[0]!;
    expect(request).toMatchObject({
      userToken: 'own-token',
      variables: { companyId: '3' },
    });
    expect(request.queryAsString).toMatch(
      /startSalesRepSession\(companyId: \$companyId\)/,
    );
    expect(request.queryAsString).not.toMatch(/channelId|languageId|marketId/);
  });

  it('answers the token, its end and the company', async () => {
    expect(
      await startSalesRepSession(eventFor('shop.example'), 'own-token', '3'),
    ).toEqual({
      token: 'session-token',
      expiresAt: '2026-12-01T12:38:15+00:00',
      company: {
        id: '3',
        name: 'Example Industri AB',
        customerNumber: '777777',
      },
    });
  });

  it('answers no customer number for an empty one', async () => {
    mockMutation.mockResolvedValue({
      startSalesRepSession: {
        ...STARTED.startSalesRepSession,
        company: { id: '3', name: 'Example Industri AB', customerNumber: '' },
      },
    });

    const started = await startSalesRepSession(
      eventFor('shop.example'),
      'own-token',
      '3',
    );

    expect(started.company.customerNumber).toBeNull();
  });

  it("answers NOT_FOUND for a company that is not the rep's", async () => {
    mockMutation.mockRejectedValue(
      Object.assign(new Error('The sales rep cannot act for the company.'), {
        graphQLErrors: [{ extensions: { code: 'SalesRepCompanyOutOfScope' } }],
      }),
    );

    await expect(
      startSalesRepSession(eventFor('shop.example'), 'own-token', '1'),
    ).rejects.toMatchObject({ statusCode: 404, data: { code: 'NOT_FOUND' } });
  });

  it('passes any other failure on as the service failure', async () => {
    const failure = new Error('Geins down');
    mockMutation.mockRejectedValue(failure);

    await expect(
      startSalesRepSession(eventFor('shop.example'), 'own-token', '3'),
    ).rejects.toBe(failure);
    expect(wrapServiceCall).toHaveBeenCalledWith(
      expect.any(Function),
      'sales-rep',
    );
  });

  it('fails when Geins answers no session', async () => {
    mockMutation.mockResolvedValue({ startSalesRepSession: null });

    await expect(
      startSalesRepSession(eventFor('shop.example'), 'own-token', '3'),
    ).rejects.toThrow('startSalesRepSession answered no session');
  });

  it('fails when Geins answers a session with no token', async () => {
    mockMutation.mockResolvedValue({
      startSalesRepSession: { ...STARTED.startSalesRepSession, token: '' },
    });

    await expect(
      startSalesRepSession(eventFor('shop.example'), 'own-token', '3'),
    ).rejects.toThrow('startSalesRepSession answered no session');
  });
});
