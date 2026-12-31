import { describe, it, expect, vi } from 'vitest';

// The plugin's default export calls defineNitroPlugin() at module scope —
// a Nitro auto-import unavailable in this test tier. Stub it before import
// so the module loads; sanitizeUrl itself has no Nitro dependency.
vi.stubGlobal('defineNitroPlugin', (fn: unknown) => fn);

const { default: plugin, sanitizeUrl } =
  await import('../../../../server/plugins/01.request-logging');

describe('sanitizeUrl', () => {
  it('masks every query value outside the readable keys', () => {
    expect(sanitizeUrl('/search?q=jane%40example.com&page=2')).toBe(
      '/search?q=***&page=2',
    );
    expect(sanitizeUrl('/api/admin/tenants?key=supersecret123')).toBe(
      '/api/admin/tenants?key=***',
    );
  });

  it('masks a secret whatever its param is called', () => {
    expect(sanitizeUrl('/account?loginToken=eyJhbGciOi.payload.sig')).toBe(
      '/account?loginToken=***',
    );
    expect(sanitizeUrl('/reset?resetKey=abc123&KEY=x')).toBe(
      '/reset?resetKey=***&KEY=***',
    );
  });

  it('masks a bare value without a key', () => {
    expect(sanitizeUrl('/s?jane@example.com')).toBe('/s?***');
  });

  it('returns a path with no query string unchanged', () => {
    expect(sanitizeUrl('/api/health')).toBe('/api/health');
  });

  it('returns a path with an empty query string unchanged', () => {
    expect(sanitizeUrl('/api/health?')).toBe('/api/health?');
  });

  it('keeps a literal question mark in a value instead of truncating', () => {
    expect(sanitizeUrl('/s?q=what?next&sort=name')).toBe('/s?q=***&sort=name');
  });

  it('leaves the readable values byte-identical', () => {
    // Re-encoding would silently change every logged path and any metric
    // dimension derived from it.
    expect(sanitizeUrl('/api/products?sort=price:asc&take=10')).toBe(
      '/api/products?sort=price:asc&take=10',
    );
  });
});

describe('the error hook', () => {
  type ErrorHook = (error: Error, ctx: { event?: unknown }) => void;

  function errorHook(): ErrorHook {
    const hooks: Record<string, ErrorHook> = {};
    const install = plugin as unknown as (app: unknown) => void;
    install({
      hooks: {
        hook: (name: string, fn: ErrorHook) => {
          hooks[name] = fn;
        },
      },
    });
    return hooks.error!;
  }

  function errorEvent(tenant?: { hostname: string; tenantId?: string }) {
    const logger = { error: vi.fn(), trackMetric: vi.fn() };
    const event = {
      method: 'GET',
      path: '/se/sv/',
      context: { logger, tenant },
    };
    return { event, logger };
  }

  it('logs the tenant id of the request', () => {
    const { event, logger } = errorEvent({
      hostname: 'shop.example.com',
      tenantId: 'alpha',
    });
    const error = new Error('boom');
    errorHook()(error, { event });
    expect(logger.error).toHaveBeenCalledWith(
      'Request error',
      error,
      expect.objectContaining({ tenantId: 'alpha' }),
    );
  });

  it('still logs an error raised before the tenant was set', () => {
    const { event, logger } = errorEvent();
    const error = new Error('boom');
    errorHook()(error, { event });
    expect(logger.error).toHaveBeenCalledWith(
      'Request error',
      error,
      expect.objectContaining({ tenantId: undefined }),
    );
  });

  it('does not throw for an error without a request', () => {
    expect(() => errorHook()(new Error('boom'), {})).not.toThrow();
  });
});
