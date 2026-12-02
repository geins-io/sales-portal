import { describe, it, expect, vi, afterEach } from 'vitest';

const warn = vi.fn();
vi.mock('../../server/utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
}));

const { ErrorCode, createIdentityChangedError } =
  await import('../../server/utils/errors');

describe('createIdentityChangedError', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = original;
  });

  it.each(['production', 'development', 'test'])(
    'answers 409 IDENTITY_CHANGED with `now` in the data (%s)',
    (env) => {
      process.env.NODE_ENV = env;
      const error = createIdentityChangedError({
        kind: 'customer',
        companyId: '4',
        name: 'Example Industri AB',
      });

      expect(error.statusCode).toBe(409);
      expect(error.data).toEqual({
        code: 'IDENTITY_CHANGED',
        now: { kind: 'customer', companyId: '4', name: 'Example Industri AB' },
      });
    },
  );

  it('is logged as a client error, with its code', () => {
    warn.mockClear();
    createIdentityChangedError({ kind: 'signed-out' });
    expect(warn).toHaveBeenCalledWith(
      'Client error: Signed in as someone else in another tab',
      { code: 'IDENTITY_CHANGED' },
    );
  });

  it('is a code of its own', () => {
    expect(ErrorCode.IDENTITY_CHANGED).toBe('IDENTITY_CHANGED');
  });
});
