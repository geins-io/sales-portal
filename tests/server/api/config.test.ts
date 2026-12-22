import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';
import { createError, isError } from 'h3';

const mockGetPublicConfig = vi.fn();

vi.mock('../../../server/services/tenant-config', () => ({
  getPublicConfig: (...args: unknown[]) => mockGetPublicConfig(...args),
}));

vi.mock('../../../server/utils/logger', () => ({
  createTenantLogger: () => ({ debug: vi.fn() }),
}));

const defineCached = vi.fn((fn: unknown) => fn);
vi.stubGlobal('defineCachedEventHandler', defineCached);
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('withErrorHandling', (fn: () => unknown) => fn());
vi.stubGlobal('createError', createError);

// Imported once: a resetModules per test re-evaluates the tenant utils graph,
// which pushed tests past the 5 s timeout.
const { default: configHandler } =
  await import('../../../server/api/config.get');
const cachedHandlers = defineCached.mock.calls.length;
const handler = configHandler as unknown as (
  event: H3Event,
) => Promise<unknown>;

beforeEach(() => {
  vi.clearAllMocks();
});

function createEvent(resolution?: string): H3Event {
  return {
    context: { tenant: { hostname: 'nope.litium.test', resolution } },
  } as unknown as H3Event;
}

async function rejection(event: H3Event) {
  const error: unknown = await handler(event).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!isError(error)) throw new Error('expected the handler to throw');
  return error;
}

describe('GET /api/config', () => {
  // The config is already on the request. A cached handler would store a
  // second copy, and set `s-maxage` on the response.
  it('is not a cached handler', () => {
    expect(cachedHandlers).toBe(0);
  });

  it('returns the public config for a resolved tenant', async () => {
    const config = { tenantId: 'acme', hostname: 'acme.litium.store' };
    mockGetPublicConfig.mockResolvedValue(config);

    await expect(handler(createEvent('resolved'))).resolves.toBe(config);
  });

  // A page for the same host answers 404 (tenant-context plugin); a null
  // return here would answer 204 instead.
  it.each(['unknown-tenant', 'invalid-config', 'negative-cache'])(
    'answers 404 for an unresolved tenant (%s), the same as a page',
    async (resolution) => {
      mockGetPublicConfig.mockResolvedValue(null);

      const error = await rejection(createEvent(resolution));

      expect(error.statusCode).toBe(404);
      expect(error.statusMessage).toBe('Not Found');
      expect(error.message).toContain('This site is not available');
    },
  );

  it('answers 503 when the merchant API could not be reached', async () => {
    mockGetPublicConfig.mockResolvedValue(null);

    const error = await rejection(createEvent('transport-failure'));

    expect(error.statusCode).toBe(503);
    expect(error.statusMessage).toBe('Service Unavailable');
  });

  // Refusals the plugin makes before any lookup, as it sets them for a page.
  it.each([
    {
      name: 'a missing host header',
      hostname: '',
      refusal: {
        statusCode: 400,
        statusMessage: 'Bad Request',
        message: 'Missing host header',
      },
    },
    {
      name: 'a loopback host in development',
      hostname: 'localhost',
      refusal: {
        statusCode: 404,
        statusMessage: 'Not Found',
        message:
          'localhost does not name a store. Open http://<name>.litium.test:3000 instead.',
        isDevSetup: true,
      },
    },
  ])('answers $name with the page refusal', async ({ hostname, refusal }) => {
    mockGetPublicConfig.mockResolvedValue(null);
    const event = {
      context: { tenant: { hostname }, tenantRefusal: refusal },
    } as unknown as H3Event;

    const error = await rejection(event);

    expect(error.statusCode).toBe(refusal.statusCode);
    expect(error.statusMessage).toBe(refusal.statusMessage);
    expect(error.message).toBe(refusal.message);
  });
});
