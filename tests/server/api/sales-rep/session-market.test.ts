import { describe, it, expect, vi } from 'vitest';
import type { H3Event } from 'h3';

// ---------------------------------------------------------------------------
// Opening a customer while the current session is refused still answers the
// customer's market: the market read uses the new session's token, never the
// refused request's own. Real route, resolver and company service; the SDK is
// the boundary.
// ---------------------------------------------------------------------------
interface FakeEvent {
  context: Record<string, unknown>;
  request: Record<string, string | undefined>;
  response: Record<string, string | null>;
  body: unknown;
}

vi.stubGlobal(
  'getCookie',
  (event: FakeEvent, name: string) => event.request[name],
);
vi.stubGlobal('setCookie', (event: FakeEvent, name: string, value: string) => {
  event.response[name] = value;
});
vi.stubGlobal('deleteCookie', (event: FakeEvent, name: string) => {
  event.response[name] = null;
});
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal(
  'readValidatedBody',
  async (event: FakeEvent, parse: (body: unknown) => unknown) =>
    parse(event.body),
);
vi.stubGlobal('withErrorHandling', async (fn: () => Promise<unknown>) => fn());
vi.stubGlobal(
  'wrapServiceCall',
  async (fn: () => Promise<unknown>) => await fn(),
);

const errors = await import('../../../../server/utils/errors');
vi.stubGlobal('createAppError', errors.createAppError);
vi.stubGlobal('ErrorCode', errors.ErrorCode);

const cookies = await import('../../../../server/utils/cookies');
vi.stubGlobal('setCartCookie', cookies.setCartCookie);
vi.stubGlobal('clearCartCookie', cookies.clearCartCookie);

vi.mock('../../../../server/utils/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const query = vi.fn();
const requestContext = vi.fn(() => {
  throw errors.createAppError(errors.ErrorCode.SALES_REP_SESSION_UNAVAILABLE);
});
vi.mock('../../../../server/services/_sdk', () => ({
  getTenantSDK: async () => ({
    core: {
      geinsSettings: { channel: '1', tld: 'se' },
      graphql: { query: (...args: unknown[]) => query(...args) },
    },
  }),
  getRequestChannelVariables: () => ({}),
  buildRequestContext: () => requestContext(),
}));

const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const now = () => Math.floor(Date.now() / 1000);
function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(claims)}.signature`;
}
const OWN = jwt({ [SID]: 'rep-sid', SalesRepId: '2', exp: now() + 900 });
const SESSION_3 = jwt({
  [SID]: 'rep-sid',
  SalesRepId: '2',
  MemberId: '3',
  SalesRepSession: 'True',
  exp: now() + 3600,
});

vi.mock('../../../../server/services/sales-rep', () => ({
  startSalesRepSession: async () => ({
    token: SESSION_3,
    expiresAt: '',
    company: { id: '3', name: 'Example Industri AB', customerNumber: null },
  }),
}));

const handler = (await import('../../../../server/api/sales-rep/session.post'))
  .default as unknown as (event: FakeEvent) => Promise<{ market: unknown }>;

describe('POST /api/sales-rep/session while the current session is refused', () => {
  it("answers the new company's market, read with the new session", async () => {
    query.mockImplementation(async ({ queryAsString, userToken }) => {
      if (String(queryAsString).includes('getCompany')) {
        expect(userToken).toBe(SESSION_3);
        return {
          getCompany: {
            id: '3',
            name: 'Example Industri AB',
            addresses: [
              { addressId: 'a', country: 'FI', addressType: 'shipping' },
            ],
          },
        };
      }
      return {
        channel: {
          markets: [
            {
              id: 'SE|SEK',
              alias: 'se',
              country: { code: 'SE' },
              currency: { code: 'SEK' },
            },
            {
              id: 'FI|EUR',
              alias: 'fi',
              country: { code: 'FI' },
              currency: { code: 'EUR' },
            },
          ],
        },
      };
    });
    const event = {
      context: {
        tenant: {
          hostname: 'shop.example',
          config: {
            channelSettings: { channelId: '1|se', defaultMarket: 'se' },
          },
        },
        session: {
          status: 'refused',
          code: 'SALES_REP_SESSION_UNAVAILABLE',
          own: { authToken: OWN, refreshToken: 'r' },
          company: { id: '2', name: null },
        },
      },
      request: { auth_token: OWN, market: 'se' },
      response: {},
      body: { companyId: '3' },
    } as unknown as FakeEvent & H3Event;

    const answer = await handler(event);

    expect(answer.market).toBe('fi');
    expect(requestContext).not.toHaveBeenCalled();
  });
});
