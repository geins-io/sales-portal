import { describe, it, expect, vi, beforeEach } from 'vitest';

type AnyFn = (...args: unknown[]) => unknown;

// ---------------------------------------------------------------------------
// Mock at the SDK boundary — let user service run for real
// ---------------------------------------------------------------------------
const mockUserCreate = vi.fn();

const mockSDK = {
  crm: {
    user: {
      create: mockUserCreate,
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
  registerRateLimiter: {
    check: (...args: unknown[]) => mockCheck(...args),
  },
  getClientIp: vi.fn().mockReturnValue('127.0.0.1'),
}));

const mockSetAuthCookies = vi.fn();
vi.stubGlobal('clearSpoofedByCookie', vi.fn());
vi.stubGlobal('expirePartitionedAuthToken', vi.fn());
vi.stubGlobal('setAuthCookies', mockSetAuthCookies);

vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal('readValidatedBody', vi.fn());
vi.stubGlobal(
  'createAppError',
  vi.fn((code: string, msg: string) => new Error(`${code}: ${msg}`)),
);
vi.stubGlobal('ErrorCode', {
  RATE_LIMITED: 'RATE_LIMITED',
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHORIZED: 'UNAUTHORIZED',
});
vi.stubGlobal('wrapServiceCall', async (fn: () => Promise<unknown>) => fn());

describe('POST /api/auth/register', () => {
  const mockEvent = {} as import('h3').H3Event;

  beforeEach(() => {
    vi.clearAllMocks();
    mockCheck.mockResolvedValue({
      allowed: true,
      remaining: 4,
      resetTime: 0,
    });
    vi.mocked(readValidatedBody).mockResolvedValue({
      username: 'newuser@example.com',
      password: 'password123',
      user: { firstName: 'John', lastName: 'Doe' },
    });
  });

  it('returns user and expiresAt on successful registration', async () => {
    const mockUser = { id: 1, email: 'newuser@example.com' };
    mockUserCreate.mockResolvedValue({
      succeeded: true,
      tokens: {
        token: 'access-token',
        refreshToken: 'refresh-token',
        expiresIn: 3600,
      },
      user: mockUser,
    });

    const handler = (await import('../../../../server/api/auth/register.post'))
      .default;
    const result = await handler(mockEvent);

    expect(mockUserCreate).toHaveBeenCalledWith(
      { username: 'newuser@example.com', password: 'password123' },
      { firstName: 'John', lastName: 'Doe' },
    );
    expect(result).toHaveProperty('user', mockUser);
    expect(result).toHaveProperty('expiresAt');
    expect(result.expiresAt).toBeTruthy();
  });

  it('sets auth cookies on successful registration', async () => {
    mockUserCreate.mockResolvedValue({
      succeeded: true,
      tokens: {
        token: 'access-token',
        refreshToken: 'refresh-token',
        expiresIn: 3600,
      },
      user: { id: 1 },
    });

    const handler = (await import('../../../../server/api/auth/register.post'))
      .default;
    await handler(mockEvent);

    expect(mockSetAuthCookies).toHaveBeenCalledWith(mockEvent, {
      token: 'access-token',
      refreshToken: 'refresh-token',
      expiresIn: 3600,
    });
  });

  it('throws BAD_REQUEST when registration fails', async () => {
    mockUserCreate.mockResolvedValue({ succeeded: false });

    const handler = (await import('../../../../server/api/auth/register.post'))
      .default;
    await expect(handler(mockEvent)).rejects.toThrow('BAD_REQUEST');
  });

  it('throws BAD_REQUEST when tokens are missing', async () => {
    mockUserCreate.mockResolvedValue({
      succeeded: true,
      tokens: { token: null, refreshToken: null },
    });

    const handler = (await import('../../../../server/api/auth/register.post'))
      .default;
    await expect(handler(mockEvent)).rejects.toThrow('BAD_REQUEST');
  });

  it('throws RATE_LIMITED when rate limit exceeded', async () => {
    mockCheck.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetTime: 0,
    });

    const handler = (await import('../../../../server/api/auth/register.post'))
      .default;
    await expect(handler(mockEvent)).rejects.toThrow('RATE_LIMITED');
  });

  it('returns null expiresAt when expiresIn is not provided', async () => {
    mockUserCreate.mockResolvedValue({
      succeeded: true,
      tokens: {
        token: 'access-token',
        refreshToken: 'refresh-token',
        expiresIn: undefined,
      },
      user: { id: 1 },
    });

    const handler = (await import('../../../../server/api/auth/register.post'))
      .default;
    const result = await handler(mockEvent);

    expect(result.expiresAt).toBeNull();
  });

  it('answers the identity of the new sign-in, which the page adopts without a reload', async () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const jwt = `${part({ alg: 'HS256' })}.${part({
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid': 'new-buyer',
      MemberId: '2',
    })}.signature`;
    mockUserCreate.mockResolvedValue({
      succeeded: true,
      tokens: { token: jwt, refreshToken: 'refresh-token', expiresIn: 3600 },
      user: { id: 1 },
    });
    const { pageIdentityOf } =
      await import('../../../../server/utils/page-identity');

    const handler = (await import('../../../../server/api/auth/register.post'))
      .default;
    const result = await handler(mockEvent);

    expect(result.identity).toBe(pageIdentityOf(jwt));
    expect(result.identity).toMatch(/^[0-9a-f]{16}\.[0-9a-f]{16}$/);
  });
});
