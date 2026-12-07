import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import {
  createAppError,
  ErrorCode,
  withErrorHandling,
} from '../../../../../server/utils/errors';
import type {
  ConfiguratorBackend,
  ConfiguratorContext,
} from '../../../../../server/services/configurator';

// ---------------------------------------------------------------------------
// What the configuration routes are tested against.
//
// The backend and the tenant's feature map are mocked; everything else is the
// real implementation, the gate included — `canConfigureServer` runs for real
// over the features returned here, so a rule these tests pass is the rule
// production evaluates. `createAppError` and `withErrorHandling` are the
// real ones too, so the status codes below come from the error table rather
// than from a hand-written map that could drift from it, and the errors the
// mocked backend throws are the same `H3Error` class `withErrorHandling`
// re-throws, which a second copy of h3 would not be.
// ---------------------------------------------------------------------------

export type RouteHandler = (event: H3Event) => Promise<unknown>;

export const CTX: ConfiguratorContext = { hostname: 'tenant.example.com' };

export const backend: Record<
  keyof ConfiguratorBackend,
  ReturnType<typeof vi.fn>
> = {
  isConfigurable: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  applyChanges: vi.fn(),
  renew: vi.fn(),
  release: vi.fn(),
  commit: vi.fn(),
  addToCart: vi.fn(),
  reopen: vi.fn(),
  replaceLine: vi.fn(),
  cartLineConfigurations: vi.fn(),
  orderLineChoices: vi.fn(),
};

export const getFeatures = vi.fn();
export const getConfiguratorBackend = vi.fn();
export const buildConfiguratorRequestContext = vi.fn();

vi.mock('../../../../../server/services/configurator', () => ({
  getConfiguratorBackend: (...args: unknown[]) =>
    getConfiguratorBackend(...args),
  buildConfiguratorRequestContext: (...args: unknown[]) =>
    buildConfiguratorRequestContext(...args),
}));

/** The channel read a route makes when the middleware left no markets. */
export const getChannelMarkets = vi.fn();

vi.mock('../../../../../server/utils/channel-markets', () => ({
  getChannelMarkets: (...args: unknown[]) => getChannelMarkets(...args),
}));

vi.mock('../../../../../server/services/tenant-config', () => ({
  getFeatures: (...args: unknown[]) => getFeatures(...args),
}));

/** The tenant's other features, kept under every stored configurator feature. */
let tenantFeatures: Record<string, unknown> = {};

/**
 * A `features.configurator` left stored from before the switch was retired,
 * in any shape. Nothing may read it.
 */
export function storedConfiguratorFeature(feature: unknown): void {
  getFeatures.mockResolvedValue({
    ...tenantFeatures,
    ...(feature === undefined ? {} : { configurator: feature }),
  });
}

/** A tenant with these features, for the routes that also follow one. */
export function withTenantFeatures(features: Record<string, unknown>): void {
  tenantFeatures = features;
  storedConfiguratorFeature(undefined);
}

// ---------------------------------------------------------------------------
// The event a route sees
// ---------------------------------------------------------------------------

interface RouteEvent {
  context: {
    tenant?: { hostname: string; config?: { mode?: string } };
    channelMarkets?: { id: string; alias: string }[];
  };
  query: Record<string, string>;
  params: Record<string, string>;
  headers: Record<string, string>;
  body?: unknown;
  authToken?: string;
}

function asRouteEvent(event: H3Event): RouteEvent {
  return event as unknown as RouteEvent;
}

export function makeEvent(
  init: {
    id?: string;
    body?: unknown;
    mode?: 'commerce' | 'catalog';
    authenticated?: boolean;
    /** A tenant resolved without a config, as an unconfigured host is. */
    withoutConfig?: boolean;
    /** No tenant on the event at all. */
    withoutTenant?: boolean;
    query?: Record<string, string>;
    /** The channel's markets, as the middleware puts them on the context. */
    channelMarkets?: { id: string; alias: string }[];
  } = {},
): H3Event {
  const tenant = {
    hostname: CTX.hostname,
    ...(init.withoutConfig
      ? {}
      : { config: { mode: init.mode ?? 'commerce' } }),
  };
  const event: RouteEvent = {
    context: {
      ...(init.withoutTenant ? {} : { tenant }),
      ...(init.channelMarkets ? { channelMarkets: init.channelMarkets } : {}),
    },
    query: init.query ?? {},
    params: init.id === undefined ? {} : { id: init.id },
    headers: {},
    body: init.body,
    // Configuring needs a signed-in buyer, so a request is one unless a case
    // says otherwise.
    ...(init.authenticated === false ? {} : { authToken: 'a-user-token' }),
  };
  return event as unknown as H3Event;
}

export function headersOf(event: H3Event): Record<string, string> {
  return asRouteEvent(event).headers;
}

// ---------------------------------------------------------------------------
// Nitro auto-imports
// ---------------------------------------------------------------------------

/** Records every body read, so "the body was never read" can be asserted. */
export const bodyReads = vi.fn();

vi.stubGlobal('defineEventHandler', (fn: RouteHandler) => fn);
vi.stubGlobal('createAppError', createAppError);
vi.stubGlobal('ErrorCode', ErrorCode);
/** Every context `withErrorHandling` was given, so the operation name a
 * failure is logged under can be asserted. */
export const errorContexts: unknown[] = [];

vi.stubGlobal(
  'withErrorHandling',
  (handler: () => Promise<unknown>, context: unknown) => {
    errorContexts.push(context);
    return withErrorHandling(handler, context as { operation?: string });
  },
);
vi.stubGlobal(
  'createError',
  ({
    statusCode,
    statusMessage,
  }: {
    statusCode: number;
    statusMessage?: string;
  }) =>
    Object.assign(new Error(statusMessage ?? String(statusCode)), {
      statusCode,
    }),
);
vi.stubGlobal('getAuthCookies', (event: H3Event) => ({
  authToken: asRouteEvent(event).authToken,
  refreshToken: undefined,
}));
vi.stubGlobal(
  'getSessionToken',
  (event: H3Event) => asRouteEvent(event).authToken,
);
vi.stubGlobal(
  'sessionTokenOrRefuse',
  (event: H3Event) => asRouteEvent(event).authToken,
);
vi.stubGlobal(
  'setResponseHeader',
  (event: H3Event, name: string, value: string) => {
    asRouteEvent(event).headers[name] = value;
  },
);
vi.stubGlobal('getQuery', (event: H3Event) => asRouteEvent(event).query);
vi.stubGlobal(
  'getRouterParam',
  (event: H3Event, name: string) => asRouteEvent(event).params[name],
);
vi.stubGlobal(
  'readValidatedBody',
  async (event: H3Event, validate: (raw: unknown) => unknown) => {
    bodyReads(event);
    try {
      return await validate(asRouteEvent(event).body);
    } catch (error) {
      // h3's own `createValidationError` answers a throwing validator with 400
      // and the message "Validation Error". Reproduced through the repo's
      // helper so the error is the same class the real one would be.
      throw createAppError(
        ErrorCode.BAD_REQUEST,
        `Validation Error: ${(error as Error).message}`,
      );
    }
  },
);

// ---------------------------------------------------------------------------
// Errors the engine raises, exactly as the fixture raises them
// ---------------------------------------------------------------------------

export const unknownConfiguration = () =>
  createAppError(ErrorCode.NOT_FOUND, 'No such configuration');

export const expiredConfiguration = () =>
  createAppError(ErrorCode.GONE, 'The configuration has expired');

export const engineRefusal = () =>
  createAppError(ErrorCode.VALIDATION_ERROR, "No variable 'no-such-variable'");

export function resetHarness(): void {
  vi.clearAllMocks();
  errorContexts.length = 0;
  withTenantFeatures({});
  getConfiguratorBackend.mockReturnValue(backend);
  buildConfiguratorRequestContext.mockResolvedValue(CTX);
  getChannelMarkets.mockRejectedValue(new Error('no channel read expected'));
}

// ---------------------------------------------------------------------------
// The cases every lifecycle route answers the same way
//
// Written once because the gate and the pass-through are the same code in all
// routes: a case that only held for the one route somebody remembered to
// write it for would be the bug worth catching.
// ---------------------------------------------------------------------------

export function lifecycleCases(spec: {
  /** Read lazily: the handler is imported in the caller's `beforeEach`. */
  handler: () => RouteHandler;
  /** The backend method this route is expected to reach. */
  method: keyof ConfiguratorBackend;
  /** A request this route accepts, apart from what the case changes. */
  event: (init?: {
    authenticated?: boolean;
    mode?: 'commerce' | 'catalog';
    withoutConfig?: boolean;
    withoutTenant?: boolean;
  }) => H3Event;
  /** What the backend resolves with when the route is expected to reach it. */
  result: unknown;
  /** The name an unexpected failure is logged under. */
  operation: string;
}): void {
  const reach = () => backend[spec.method].mockResolvedValue(spec.result);

  describe('the gate', () => {
    it('answers 404 for an anonymous request, before the body is read', async () => {
      // Unparseable for every schema here, so a route that read it first would
      // answer 400 and fail this case rather than pass it by accident.
      const event = spec.event({ authenticated: false });
      (event as unknown as { body: unknown }).body = { nonsense: true };

      await expect(spec.handler()(event)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(bodyReads).not.toHaveBeenCalled();
      expect(getConfiguratorBackend).not.toHaveBeenCalled();
    });

    it('sets Cache-Control even on the 404 the gate answers', async () => {
      const event = spec.event({ authenticated: false });

      await expect(spec.handler()(event)).rejects.toThrow();
      expect(headersOf(event)['Cache-Control']).toBe('private, no-store');
    });

    it('lets a signed-in request through with no configurator feature stored', async () => {
      reach();

      await spec.handler()(spec.event({ authenticated: true }));

      expect(backend[spec.method]).toHaveBeenCalled();
    });

    it.each([
      ['{ enabled: false }', { enabled: false }],
      ['a bare false', false],
    ])(
      'lets a signed-in request through with a stored %s',
      async (_label, feature) => {
        storedConfiguratorFeature(feature);
        reach();

        await spec.handler()(spec.event({ authenticated: true }));

        expect(backend[spec.method]).toHaveBeenCalled();
      },
    );

    it("answers 404 for an anonymous request even with a stored access 'all'", async () => {
      storedConfiguratorFeature({ enabled: true, access: 'all' });
      const event = spec.event({ authenticated: false });

      await expect(spec.handler()(event)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(bodyReads).not.toHaveBeenCalled();
    });

    it('refuses a catalogue-mode tenant with 403', async () => {
      const event = spec.event({ mode: 'catalog' });

      await expect(spec.handler()(event)).rejects.toMatchObject({
        statusCode: 403,
        message: 'Not available in catalogue mode',
      });
      expect(bodyReads).not.toHaveBeenCalled();
    });

    it.each([
      ['a tenant resolved without a config', { withoutConfig: true }],
      ['no tenant on the event at all', { withoutTenant: true }],
    ])('treats %s as not in catalogue mode', async (_case, init) => {
      reach();

      await spec.handler()(spec.event(init));

      expect(backend[spec.method]).toHaveBeenCalled();
    });
  });

  it('reports an unexpected failure under its own operation name', async () => {
    reach();

    await spec.handler()(spec.event());

    expect(errorContexts).toContainEqual({ operation: spec.operation });
  });

  describe('what the engine raises', () => {
    it('passes 404 for an unknown configuration through unchanged', async () => {
      backend[spec.method].mockRejectedValue(unknownConfiguration());

      await expect(spec.handler()(spec.event())).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it('passes 410 for an expired configuration through unchanged', async () => {
      backend[spec.method].mockRejectedValue(expiredConfiguration());

      await expect(spec.handler()(spec.event())).rejects.toMatchObject({
        statusCode: 410,
      });
    });

    it('passes 422 for a refusal through unchanged', async () => {
      backend[spec.method].mockRejectedValue(engineRefusal());

      await expect(spec.handler()(spec.event())).rejects.toMatchObject({
        statusCode: 422,
      });
    });

    it.each([
      [ErrorCode.CONFIGURATOR_NOT_AVAILABLE, 404],
      [ErrorCode.CURRENCY_MISMATCH, 409],
    ])(
      'passes %s through with its status and its code',
      async (code, status) => {
        backend[spec.method].mockRejectedValue(createAppError(code));

        await expect(spec.handler()(spec.event())).rejects.toMatchObject({
          statusCode: status,
          data: { code },
        });
      },
    );
  });
}

// ---------------------------------------------------------------------------
// The routes that work on a quote request draft
// ---------------------------------------------------------------------------

/** A tenant where buyers may work on quote requests. */
export const QUOTE_REQUESTS_ON = {
  quotes: { enabled: true },
  quoteRequests: { enabled: true },
};

export function quoteRequestCases(spec: {
  handler: () => RouteHandler;
  event: (init?: { authenticated?: boolean }) => H3Event;
  /** The draft call the route makes once let through. */
  draftCall: ReturnType<typeof vi.fn>;
}): void {
  describe('the quotes and quoteRequests switches', () => {
    it.each([
      [
        'quoteRequests is disabled',
        { ...QUOTE_REQUESTS_ON, quoteRequests: { enabled: false } },
      ],
      [
        'quotes is disabled',
        { ...QUOTE_REQUESTS_ON, quotes: { enabled: false } },
      ],
      ['the tenant stores no quoteRequests', { quotes: { enabled: true } }],
    ])(
      'answers 403 when %s, before the body, the draft and the engine',
      async (_case, features) => {
        withTenantFeatures(features);

        await expect(spec.handler()(spec.event())).rejects.toMatchObject({
          statusCode: 403,
        });
        expect(bodyReads).not.toHaveBeenCalled();
        expect(spec.draftCall).not.toHaveBeenCalled();
        for (const method of Object.values(backend)) {
          expect(method).not.toHaveBeenCalled();
        }
      },
    );

    it('answers 404, not 403, to an anonymous request when the switch is off', async () => {
      withTenantFeatures({});

      await expect(
        spec.handler()(spec.event({ authenticated: false })),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('reaches the draft when both are enabled', async () => {
      await spec
        .handler()(spec.event())
        .catch(() => undefined);

      expect(spec.draftCall).toHaveBeenCalled();
    });
  });
}
