import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';
import type { SessionState } from '../../../../server/utils/session';

type AnyFn = (...args: unknown[]) => unknown;

const headers = new Map<string, string>();
const setResponseHeader = vi.fn(
  (_event: H3Event, name: string, value: string) => headers.set(name, value),
);
vi.stubGlobal('setResponseHeader', setResponseHeader);
vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal('getCookie', () => undefined);

const handler = (await import('../../../../server/api/auth/identity.get'))
  .default as AnyFn;
const { pageIdentityOf } =
  await import('../../../../server/utils/page-identity');

const SID = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const NAME = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';
function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(claims)}.sig`;
}
const A = jwt({ [SID]: 'buyer-a', [NAME]: 'a@example.com', MemberId: '2' });
const B = jwt({ [SID]: 'buyer-b', [NAME]: 'b@example.com', MemberId: '2' });
const active = (authToken: string): SessionState => ({
  status: 'active',
  tokens: { authToken, refreshToken: 'r' },
});

function request(session: SessionState | undefined, page?: string): H3Event {
  return {
    context: session ? { session } : {},
    node: { req: { headers: page ? { 'x-portal-identity': page } : {} } },
  } as unknown as H3Event;
}

async function answer(event: H3Event) {
  try {
    return { body: await handler(event) };
  } catch (error) {
    return { error: error as { statusCode: number; data: unknown } };
  }
}

beforeEach(() => {
  headers.clear();
});

describe('GET /api/auth/identity', () => {
  it('answers unchanged for the same identity, never cached', async () => {
    const { body } = await answer(request(active(A), pageIdentityOf(A)!));

    expect(body).toEqual({ changed: false });
    expect(headers.get('Cache-Control')).toBe('no-store');
    expect(headers.get('Vary')).toBe('Cookie');
  });

  it("answers the refusal a write would get, with the new identity's name", async () => {
    const { error, body } = await answer(
      request(active(B), pageIdentityOf(A)!),
    );

    expect(body).toBeUndefined();
    expect(error).toMatchObject({
      statusCode: 409,
      data: {
        code: 'IDENTITY_CHANGED',
        now: { kind: 'buyer', name: 'b@example.com' },
      },
    });
    expect(JSON.stringify(error?.data)).not.toContain('buyer-b');
  });

  it('answers unchanged without the header', async () => {
    expect((await answer(request(active(B)))).body).toEqual({ changed: false });
  });

  it('answers unchanged when the sign-in expired: the next real call says so', async () => {
    const { body } = await answer(
      request({ status: 'expired' }, pageIdentityOf(A)!),
    );
    expect(body).toEqual({ changed: false });
  });

  it('answers unchanged when no session was decided', async () => {
    const { body } = await answer(request(undefined, pageIdentityOf(A)!));
    expect(body).toEqual({ changed: false });
  });

  it("answers a refused rep session's own code", async () => {
    const session: SessionState = {
      status: 'refused',
      code: 'SALES_REP_SESSION_UNAVAILABLE',
      own: { authToken: A, refreshToken: 'r' },
      company: { id: '3', name: null },
    };
    const { error } = await answer(request(session, pageIdentityOf(A)!));
    expect(error).toMatchObject({
      statusCode: 503,
      data: { code: 'SALES_REP_SESSION_UNAVAILABLE' },
    });
  });
});
