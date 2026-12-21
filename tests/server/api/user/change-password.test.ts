import { describe, it, expect, vi, beforeEach } from 'vitest';

type AnyFn = (...args: unknown[]) => unknown;

// ---------------------------------------------------------------------------
// Mock at the SDK boundary — let user service run for real
// ---------------------------------------------------------------------------
const mockPasswordChange = vi.fn();

const mockSDK = {
  crm: {
    user: {
      password: {
        change: mockPasswordChange,
      },
    },
  },
};

vi.mock('../../../../server/services/_sdk', () => ({
  getTenantSDK: vi.fn().mockResolvedValue(mockSDK),
}));

// Rate limiter — uses useStorage('kv'), must stay mocked
const mockCheck = vi
  .fn()
  .mockResolvedValue({ allowed: true, remaining: 4, resetTime: 0 });
vi.mock('../../../../server/utils/rate-limiter', () => ({
  changePasswordRateLimiter: {
    check: (...args: unknown[]) => mockCheck(...args),
  },
  getClientIp: vi.fn().mockReturnValue('127.0.0.1'),
}));

const NAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

/** An unsigned JWT: the route only decodes the payload. */
function tokenWith(payload: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(payload)}.sig`;
}

const BUYER_TOKEN = tokenWith({ [NAME_CLAIM]: 'buyer@example.test' });

// requireAuth reads cookies — must stay mocked; the token decoding stays real
const mockRequireAuth = vi.fn();
vi.mock('../../../../server/utils/auth', async (importOriginal) => ({
  decodeJwtPayload: (
    await importOriginal<typeof import('../../../../server/utils/auth')>()
  ).decodeJwtPayload,
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}));

vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal('readValidatedBody', vi.fn());
vi.stubGlobal(
  'createAppError',
  vi.fn((code: string, msg: string) => new Error(`${code}: ${msg}`)),
);
vi.stubGlobal('ErrorCode', {
  RATE_LIMITED: 'RATE_LIMITED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  BAD_REQUEST: 'BAD_REQUEST',
});
vi.stubGlobal('wrapServiceCall', async (fn: () => Promise<unknown>) => fn());
const mockSetAuthCookies = vi.fn();
vi.stubGlobal('setAuthCookies', mockSetAuthCookies);

describe('POST /api/user/change-password', () => {
  const mockEvent = {} as import('h3').H3Event;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      authToken: BUYER_TOKEN,
      refreshToken: 'test-refresh-token',
    });
    mockCheck.mockResolvedValue({ allowed: true, remaining: 4, resetTime: 0 });
    vi.mocked(readValidatedBody).mockResolvedValue({
      currentPassword: 'old123456',
      newPassword: 'new123456',
    });
  });

  it('changes password via SDK and returns success', async () => {
    mockPasswordChange.mockResolvedValue({ succeeded: true });

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    const result = await handler(mockEvent);

    expect(mockRequireAuth).toHaveBeenCalledWith(mockEvent);
    expect(mockPasswordChange).toHaveBeenCalledWith(
      {
        username: 'buyer@example.test',
        password: 'old123456',
        newPassword: 'new123456',
      },
      'test-refresh-token',
    );
    expect(result).toEqual({ success: true });
  });

  it('sends the signed-in name, not a username in the body', async () => {
    mockPasswordChange.mockResolvedValue({ succeeded: true });
    vi.mocked(readValidatedBody).mockResolvedValue({
      username: 'someone-else@example.test',
      currentPassword: 'old123456',
      newPassword: 'new123456',
    });

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    await handler(mockEvent);

    expect(mockPasswordChange).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'buyer@example.test' }),
      'test-refresh-token',
    );
  });

  it('sends a name with å, ä and ö as written', async () => {
    mockPasswordChange.mockResolvedValue({ succeeded: true });
    mockRequireAuth.mockResolvedValue({
      authToken: tokenWith({ [NAME_CLAIM]: 'åsa.ärlig@företag.se' }),
      refreshToken: 'test-refresh-token',
    });

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    await handler(mockEvent);

    expect(mockPasswordChange).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'åsa.ärlig@företag.se' }),
      'test-refresh-token',
    );
  });

  it.each([
    ['carries no name claim', tokenWith({ MemberId: '42' })],
    ['carries an empty name claim', tokenWith({ [NAME_CLAIM]: '' })],
    [
      'carries a name claim that is not a string',
      tokenWith({ [NAME_CLAIM]: 42 }),
    ],
    ['is not a JWT', 'test-auth-token'],
  ])(
    'refuses without calling Geins when the token %s',
    async (_case, authToken) => {
      mockRequireAuth.mockResolvedValue({
        authToken,
        refreshToken: 'test-refresh-token',
      });

      const handler = (
        await import('../../../../server/api/user/change-password.post')
      ).default;
      await expect(handler(mockEvent)).rejects.toThrow('BAD_REQUEST');
      expect(mockPasswordChange).not.toHaveBeenCalled();
    },
  );

  it('throws RATE_LIMITED when rate limit exceeded', async () => {
    mockCheck.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetTime: 0,
    });

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    await expect(handler(mockEvent)).rejects.toThrow('RATE_LIMITED');
  });

  it('throws BAD_REQUEST when the platform refuses the change', async () => {
    // @geins/crm answers a wrong current password, a Geins error and a timeout
    // alike with { succeeded: false }.
    mockPasswordChange.mockResolvedValue({ succeeded: false });

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    await expect(handler(mockEvent)).rejects.toThrow('BAD_REQUEST');
    expect(mockSetAuthCookies).not.toHaveBeenCalled();
  });

  it('throws BAD_REQUEST when SDK returns undefined', async () => {
    mockPasswordChange.mockResolvedValue(undefined);

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    await expect(handler(mockEvent)).rejects.toThrow('BAD_REQUEST');
  });

  it('keeps the session: sets the pair Geins issued in exchange for the old refresh token', async () => {
    // The password endpoint takes the refresh token and answers with a new one,
    // the same exchange as a refresh.
    mockPasswordChange.mockResolvedValue({
      succeeded: true,
      tokens: {
        token: 'new-token',
        refreshToken: 'new-refresh',
        expiresIn: 900,
      },
    });

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    await handler(mockEvent);

    expect(mockSetAuthCookies).toHaveBeenCalledWith(mockEvent, {
      token: 'new-token',
      refreshToken: 'new-refresh',
      expiresIn: 900,
    });
  });

  it('leaves the cookies alone when the answer carries no new pair', async () => {
    mockPasswordChange.mockResolvedValue({ succeeded: true });

    const handler = (
      await import('../../../../server/api/user/change-password.post')
    ).default;
    await handler(mockEvent);

    expect(mockSetAuthCookies).not.toHaveBeenCalled();
  });
});
