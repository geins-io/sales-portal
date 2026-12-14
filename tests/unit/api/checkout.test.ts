import { describe, it, expect, vi, beforeEach, assert } from 'vitest';
import type { H3Event } from 'h3';
import type { CreateOrderOptions, CreateOrderResponseType } from '@geins/types';

// ---------------------------------------------------------------------------
// Mock external services at the SDK boundary
// ---------------------------------------------------------------------------
const mockGetCheckout = vi.fn();
const mockValidateOrder = vi.fn();
const mockCreateOrder =
  vi.fn<
    (
      args: CreateOrderOptions,
      event: H3Event,
    ) => Promise<CreateOrderResponseType | undefined>
  >();
const mockGetSummary = vi.fn();

vi.mock('../../../server/services/checkout', () => ({
  getCheckout: (...args: unknown[]) => mockGetCheckout(...args),
  validateOrder: (...args: unknown[]) => mockValidateOrder(...args),
  createOrder: (...args: Parameters<typeof mockCreateOrder>) =>
    mockCreateOrder(...args),
  getSummary: (...args: unknown[]) => mockGetSummary(...args),
}));

const mockGetCompany = vi.fn();
vi.mock('../../../server/services/company', () => ({
  getCompany: (...args: unknown[]) => mockGetCompany(...args),
}));

const mockGetCart = vi.fn();
vi.mock('../../../server/services/cart', () => ({
  getCart: (...args: unknown[]) => mockGetCart(...args),
}));

const mockRequireAuth = vi.fn();
const mockOptionalAuth = vi.fn();
vi.mock('../../../server/utils/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/auth')>()),
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
  optionalAuth: (...args: unknown[]) => mockOptionalAuth(...args),
}));

const mockRateLimitCheck = vi.fn();
vi.mock('../../../server/utils/rate-limiter', () => ({
  createOrderRateLimiter: {
    check: (...args: unknown[]) => mockRateLimitCheck(...args),
  },
  getClientIp: () => '127.0.0.1',
}));

const forgetCart = vi.fn();
vi.mock('../../../server/utils/cart-owner', () => ({
  forgetCart: (...args: unknown[]) => forgetCart(...args),
}));

// Stub Nitro auto-imports
vi.stubGlobal('getSessionToken', () => 'buyer-token');
vi.stubGlobal('sessionTokenOrRefuse', () => 'buyer-token');
vi.stubGlobal('withErrorHandling', async (fn: () => Promise<unknown>) => fn());
vi.stubGlobal(
  'createError',
  ({
    statusCode,
    statusMessage,
  }: {
    statusCode: number;
    statusMessage?: string;
  }) => {
    const err = new Error(statusMessage ?? String(statusCode)) as Error & {
      statusCode: number;
    };
    err.statusCode = statusCode;
    return err;
  },
);
const { mockLoggerWarn } = vi.hoisted(() => ({ mockLoggerWarn: vi.fn() }));
// Under vitest the route's `logger` is Nuxt's app auto-import, not the global
// or the server one that Nitro resolves at runtime.
vi.mock('../../../app/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: mockLoggerWarn,
    error: vi.fn(),
  },
}));
vi.stubGlobal('logger', {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
});
vi.stubGlobal('createAppError', (code: string, message?: string) => {
  const statusMap: Record<string, number> = {
    NOT_FOUND: 404,
    BAD_REQUEST: 400,
    RATE_LIMITED: 429,
    UNAUTHORIZED: 401,
    EMPTY_CART: 409,
    ORDER_FAILED: 400,
    ORDER_INVALID_IDENTITY_NUMBER: 400,
  };
  const error = new Error(message || code) as Error & {
    statusCode: number;
    code: string;
  };
  error.statusCode = statusMap[code] || 500;
  (error as unknown as { code: string }).code = code;
  return error;
});
vi.stubGlobal('ErrorCode', {
  NOT_FOUND: 'NOT_FOUND',
  BAD_REQUEST: 'BAD_REQUEST',
  RATE_LIMITED: 'RATE_LIMITED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  EMPTY_CART: 'EMPTY_CART',
  ORDER_FAILED: 'ORDER_FAILED',
});
vi.stubGlobal(
  'getValidatedQuery',
  async (_event: unknown, parseFn: (input: unknown) => unknown) => {
    const event = _event as { __query?: Record<string, unknown> };
    return parseFn(event.__query || {});
  },
);
vi.stubGlobal(
  'readValidatedBody',
  async (_event: unknown, parseFn: (input: unknown) => unknown) => {
    const event = _event as { __body?: Record<string, unknown> };
    return parseFn(event.__body || {});
  },
);
vi.stubGlobal(
  'defineEventHandler',
  (fn: (event: unknown) => Promise<unknown>) => fn,
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function mockEvent(
  overrides: {
    query?: Record<string, unknown>;
    body?: Record<string, unknown>;
    /** The tenant's orderPlacement rule; absent means no rule stored. */
    access?: 'all' | 'authenticated';
  } = {},
) {
  const features = overrides.access
    ? { orderPlacement: { enabled: true, access: overrides.access } }
    : {};
  return {
    context: { tenant: { hostname: 'test.com', config: { features } } },
    __query: overrides.query,
    __body: overrides.body,
    node: { req: { socket: { remoteAddress: '127.0.0.1' } } },
  } as unknown as H3Event;
}

const AUTH_TOKENS = { authToken: 'tok', refreshToken: 'ref' };

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('Checkout API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue(AUTH_TOKENS);
    mockOptionalAuth.mockResolvedValue(null);
    mockRateLimitCheck.mockResolvedValue({
      allowed: true,
      remaining: 4,
      resetTime: Date.now() + 60000,
    });
  });

  // --- GET /api/checkout ---------------------------------------------------
  describe('GET /api/checkout', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    beforeEach(async () => {
      const mod = await import('../../../server/api/checkout/index.get');
      handler = mod.default;
    });

    it('returns checkout data for valid cartId', async () => {
      const checkoutData = {
        email: 'test@example.com',
        cart: { id: 'cart-1' },
        paymentOptions: [],
        shippingOptions: [],
      };
      mockGetCheckout.mockResolvedValue(checkoutData);

      const event = mockEvent({ query: { cartId: 'cart-1' } });
      const result = await handler(event);

      expect(mockRequireAuth).toHaveBeenCalledWith(event);
      expect(mockGetCheckout).toHaveBeenCalledWith({ cartId: 'cart-1' }, event);
      expect(result).toEqual(checkoutData);
    });

    it('throws NOT_FOUND when checkout is undefined', async () => {
      mockGetCheckout.mockResolvedValue(undefined);

      const event = mockEvent({ query: { cartId: 'cart-1' } });
      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });

  // --- POST /api/checkout/validate -----------------------------------------
  describe('POST /api/checkout/validate', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    beforeEach(async () => {
      const mod = await import('../../../server/api/checkout/validate.post');
      handler = mod.default;
    });

    it('returns validation result', async () => {
      const validationResult = { isValid: true };
      mockValidateOrder.mockResolvedValue(validationResult);

      const event = mockEvent({
        body: { cartId: 'cart-1', email: 'test@example.com' },
      });
      const result = await handler(event);

      expect(mockRequireAuth).toHaveBeenCalledWith(event);
      expect(mockValidateOrder).toHaveBeenCalledWith(
        { cartId: 'cart-1', checkoutOptions: { email: 'test@example.com' } },
        event,
      );
      expect(result).toEqual(validationResult);
    });
  });

  // --- POST /api/checkout/create-order -------------------------------------
  describe('POST /api/checkout/create-order', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    const validBody = {
      cartId: 'cart-1',
      paymentId: 1,
      shippingId: 2,
      email: 'test@example.com',
      billingAddress: {
        firstName: 'John',
        lastName: 'Doe',
        addressLine1: '123 Main St',
        city: 'Stockholm',
        country: 'SE',
        zip: '11122',
      },
      customerOrderNumber: 'PO-TEST-001',
    };

    beforeEach(async () => {
      mockGetCart.mockResolvedValue({ items: [{ id: 'line-1' }] });
      const mod =
        await import('../../../server/api/checkout/create-order.post');
      handler = mod.default;
    });

    it('returns orderId on success', async () => {
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: '123',
        publicId: 'pub-123',
      });

      const event = mockEvent({ body: validBody });
      const result = await handler(event);

      expect(mockRequireAuth).toHaveBeenCalledWith(event);
      expect(mockRateLimitCheck).toHaveBeenCalledWith('127.0.0.1');
      expect(mockCreateOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          cartId: 'cart-1',
          checkoutOptions: expect.objectContaining({
            paymentId: 1,
            shippingId: 2,
            email: 'test@example.com',
          }),
        }),
        event,
      );
      expect(result).toEqual({ orderId: '123', publicId: 'pub-123' });
    });

    it("forgets the placed cart as the buyer's, so the next sign-in starts a new one", async () => {
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: '123',
        publicId: 'pub-123',
      });

      const event = mockEvent({ body: validBody });
      await handler(event);

      expect(forgetCart).toHaveBeenCalledWith(event, 'buyer-token', 'cart-1');
    });

    it("keeps the cart as the buyer's when the order is refused", async () => {
      forgetCart.mockClear();
      mockCreateOrder.mockResolvedValue({ created: false, code: 'X' });

      await expect(handler(mockEvent({ body: validBody }))).rejects.toThrow();
      expect(forgetCart).not.toHaveBeenCalled();
    });

    it('rejects a cart the platform reports as empty', async () => {
      mockGetCart.mockResolvedValue({ items: [] });

      const event = mockEvent({ body: validBody });
      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 409,
        code: 'EMPTY_CART',
      });
      expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it('places the order when the cart read fails', async () => {
      // Fail-open: a transient read error must not block a paying customer.
      mockGetCart.mockRejectedValue(new Error('cart read failed'));
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: '124',
        publicId: 'pub-124',
      });

      const result = await handler(mockEvent({ body: validBody }));

      expect(mockCreateOrder).toHaveBeenCalled();
      expect(result).toEqual({ orderId: '124', publicId: 'pub-124' });
    });

    it('places the order when the cart carries no items field', async () => {
      mockGetCart.mockResolvedValue({});
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: '125',
        publicId: 'pub-125',
      });

      const result = await handler(mockEvent({ body: validBody }));

      expect(mockCreateOrder).toHaveBeenCalled();
      expect(result).toEqual({ orderId: '125', publicId: 'pub-125' });
    });

    it('refuses with ORDER_FAILED when Geins refuses the order', async () => {
      mockCreateOrder.mockResolvedValue({
        created: false,
        message: 'Stock unavailable',
      });

      const event = mockEvent({ body: validBody });
      const error = await handler(event).catch((e: unknown) => e);

      expect(error).toMatchObject({ statusCode: 400, code: 'ORDER_FAILED' });
      expect((error as Error).message).not.toContain('Stock unavailable');
    });

    it('logs the refusal text Geins sent', async () => {
      mockCreateOrder.mockResolvedValue({
        created: false,
        message: 'Stock unavailable',
      });

      await handler(mockEvent({ body: validBody })).catch(() => undefined);

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        'Order refused by Geins',
        expect.objectContaining({
          cartId: 'cart-1',
          message: 'Stock unavailable',
        }),
      );
    });

    it.each([
      ['INVALID_IDENTITY_NUMBER', 400, 'ORDER_INVALID_IDENTITY_NUMBER'],
      ['CartBelongsToAnotherCompany', 400, 'ORDER_FAILED'],
    ])(
      'answers a refusal with code %s as %i %s',
      async (code, statusCode, expected) => {
        mockCreateOrder.mockResolvedValue({
          created: false,
          message: 'Refused by Geins',
          code,
        });

        const error = await handler(mockEvent({ body: validBody })).catch(
          (e: unknown) => e,
        );

        expect(error).toMatchObject({ statusCode, code: expected });
        expect((error as Error).message).not.toContain('Refused by Geins');
        expect(mockLoggerWarn).toHaveBeenCalledWith(
          'Order refused by Geins',
          expect.objectContaining({ code }),
        );
      },
    );

    it('refuses with ORDER_FAILED when the SDK answers nothing', async () => {
      mockCreateOrder.mockResolvedValue(undefined);

      await expect(
        handler(mockEvent({ body: validBody })),
      ).rejects.toMatchObject({ statusCode: 400, code: 'ORDER_FAILED' });
    });

    it('respects rate limit', async () => {
      mockRateLimitCheck.mockResolvedValue({
        allowed: false,
        remaining: 0,
        resetTime: Date.now() + 60000,
      });

      const event = mockEvent({ body: validBody });
      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 429,
      });

      expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it('passes customerOrderNumber and goodsLabel as strings in checkoutOptions', async () => {
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: 'ord-1',
        publicId: 'pub-1',
      });

      const event = mockEvent({
        body: {
          ...validBody,
          goodsLabel: 'Handle with care',
        },
      });
      await handler(event);

      expect(mockCreateOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          checkoutOptions: expect.objectContaining({
            customerOrderNumber: 'PO-TEST-001',
            goodsLabel: 'Handle with care',
          }),
        }),
        event,
      );
    });

    describe('contact person', () => {
      /** An unsigned token carrying `claims`; only its payload is read. */
      function tokenWith(claims: Record<string, string>): string {
        const part = (o: object) =>
          Buffer.from(JSON.stringify(o)).toString('base64url');
        return `${part({ alg: 'none' })}.${part(claims)}.sig`;
      }

      const SESSION = tokenWith({
        SalesRepId: '2',
        MemberId: '17',
        SalesRepSession: 'True',
      });

      function companyWith(buyers: { id: string; active: boolean }[]) {
        return { id: '2', name: 'Acme AB', addresses: [], buyers };
      }

      beforeEach(() => {
        mockGetCompany.mockReset();
        mockGetCompany.mockResolvedValue(
          companyWith([
            { id: 'buyer@company.example', active: true },
            { id: 'gone@company.example', active: false },
          ]),
        );
        mockCreateOrder.mockReset();
        mockCreateOrder.mockResolvedValue({
          created: true,
          orderId: 'ord-1',
          publicId: 'pub-1',
        });
      });

      /** Places an order as `token` naming `contactId`; answers the outcome. */
      async function placeAs(token: string, contactId?: string) {
        vi.stubGlobal('getSessionToken', () => token);
        try {
          await handler(
            mockEvent({
              body: { ...validBody, ...(contactId && { contactId }) },
            }),
          );
          return {
            error: null,
            options: mockCreateOrder.mock.calls.at(-1)?.[0].checkoutOptions,
          };
        } catch (error) {
          return { error: error as Error & { code: string }, options: null };
        } finally {
          vi.stubGlobal('getSessionToken', () => 'buyer-token');
        }
      }

      it("passes an active buyer of the session's company on as contactId", async () => {
        const { error, options } = await placeAs(
          SESSION,
          'buyer@company.example',
        );

        expect(error).toBeNull();
        expect(options).toEqual(
          expect.objectContaining({ contactId: 'buyer@company.example' }),
        );
        expect(mockGetCompany).toHaveBeenCalledTimes(1);
      });

      it('reads the company alongside the cart, not after it', async () => {
        let releaseCart = () => {};
        mockGetCart.mockReturnValueOnce(
          new Promise((resolve) => {
            releaseCart = () => resolve({ items: [{ id: 'line-1' }] });
          }),
        );

        const placing = placeAs(SESSION, 'buyer@company.example');
        await vi.waitFor(() => expect(mockGetCompany).toHaveBeenCalled());
        releaseCart();

        expect((await placing).error).toBeNull();
      });

      it.each([
        ['an inactive buyer', 'gone@company.example'],
        ['an email that is no buyer of the company', 'stranger@other.example'],
      ])('refuses %s without placing the order', async (_what, contactId) => {
        const { error } = await placeAs(SESSION, contactId);

        expect(error?.code).toBe('BAD_REQUEST');
        expect(error?.message).toContain('contactId');
        expect(Reflect.get(Object(error), 'statusCode')).toBe(400);
        expect(mockCreateOrder).not.toHaveBeenCalled();
      });

      it('refuses as an ordinary failed order, and logs why, when the company read fails', async () => {
        mockGetCompany.mockRejectedValue(new Error('down'));
        mockLoggerWarn.mockClear();

        const { error } = await placeAs(SESSION, 'buyer@company.example');

        expect(error?.code).toBe('ORDER_FAILED');
        expect(mockCreateOrder).not.toHaveBeenCalled();
        expect(mockLoggerWarn).toHaveBeenCalledWith(
          'Company read before naming a contact failed',
          { error: 'down' },
        );
      });

      it('refuses as an ordinary failed order when the read answers no company', async () => {
        mockGetCompany.mockResolvedValue(null);
        mockLoggerWarn.mockClear();

        const { error } = await placeAs(SESSION, 'buyer@company.example');

        expect(error?.code).toBe('ORDER_FAILED');
        expect(mockCreateOrder).not.toHaveBeenCalled();
        // An answer is no failed read.
        expect(mockLoggerWarn).not.toHaveBeenCalled();
      });

      it('reads no company for a session order without a contact', async () => {
        const { error, options } = await placeAs(SESSION);

        expect(error).toBeNull();
        expect(options).not.toHaveProperty('contactId', expect.anything());
        expect(mockGetCompany).not.toHaveBeenCalled();
      });

      it.each([
        ['a buyer', tokenWith({ MemberId: '17' })],
        [
          'a rep buying for their own company',
          tokenWith({ SalesRepId: '2', MemberId: '17' }),
        ],
        ['a token that cannot be read', 'buyer-token'],
      ])('drops it for %s, with no company read', async (_who, token) => {
        const { error, options } = await placeAs(
          token,
          'buyer@company.example',
        );

        expect(error).toBeNull();
        assert.isDefined(options);
        expect(options).not.toHaveProperty(
          'contactId',
          'buyer@company.example',
        );
        expect(mockGetCompany).not.toHaveBeenCalled();
      });
    });

    it('converts desiredDeliveryDate ISO string to a Date instance in checkoutOptions', async () => {
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: 'ord-2',
        publicId: 'pub-2',
      });

      const event = mockEvent({
        body: {
          ...validBody,
          desiredDeliveryDate: '2026-08-20',
        },
      });
      await handler(event);

      const call = mockCreateOrder.mock.calls[0];
      assert.isDefined(call);
      const d = call[0].checkoutOptions.desiredDeliveryDate;
      expect(d).toBeInstanceOf(Date);
      assert.isDefined(d);
      expect(d.toISOString().startsWith('2026-08-20')).toBe(true);
    });

    it('omits desiredDeliveryDate from checkoutOptions when not provided', async () => {
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: 'ord-3',
        publicId: 'pub-3',
      });

      const event = mockEvent({ body: validBody });
      await handler(event);

      const call = mockCreateOrder.mock.calls[0];
      assert.isDefined(call);
      expect(call[0].checkoutOptions.desiredDeliveryDate).toBeUndefined();
    });
  });

  // --- GET /api/checkout/summary -------------------------------------------
  describe('GET /api/checkout/summary', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    beforeEach(async () => {
      const mod = await import('../../../server/api/checkout/summary.get');
      handler = mod.default;
    });

    it('returns summary data for authenticated users', async () => {
      const summaryData = {
        htmlSnippet: '<div>Thanks</div>',
        order: { orderId: '123' },
      };
      mockGetSummary.mockResolvedValue(summaryData);

      const event = mockEvent({
        query: { orderId: '123', paymentMethod: 'STANDARD' },
      });
      const result = await handler(event);

      expect(mockOptionalAuth).toHaveBeenCalledWith(event);
      expect(mockGetSummary).toHaveBeenCalledWith(
        { orderId: '123', paymentMethod: 'STANDARD' },
        event,
      );
      expect(result).toEqual(summaryData);
    });

    it('returns summary data for guest checkout (no auth token)', async () => {
      mockOptionalAuth.mockResolvedValueOnce(null);
      mockGetSummary.mockResolvedValue({ order: { orderId: '123' } });

      const event = mockEvent({
        query: { orderId: '123', paymentMethod: 'STANDARD' },
      });
      await handler(event);

      expect(mockOptionalAuth).toHaveBeenCalledWith(event);
      expect(mockRequireAuth).not.toHaveBeenCalled();
    });

    it('refuses a value Geins does not know as a payment type, without calling it', async () => {
      const event = mockEvent({
        query: { orderId: '123', paymentMethod: 'invoice' },
      });

      await expect(handler(event)).rejects.toThrow();
      expect(mockGetSummary).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND when summary is undefined', async () => {
      mockGetSummary.mockResolvedValue(undefined);

      const event = mockEvent({
        query: { orderId: '123', paymentMethod: 'STANDARD' },
      });
      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });

  // --- Auth check across all routes ----------------------------------------
  describe('auth enforcement', () => {
    const unauthorized = Object.assign(new Error('Unauthorized'), {
      statusCode: 401,
    });

    async function routes() {
      const [getCheckout, validate, createOrderMod] = await Promise.all([
        import('../../../server/api/checkout/index.get'),
        import('../../../server/api/checkout/validate.post'),
        import('../../../server/api/checkout/create-order.post'),
      ]);
      return {
        get: getCheckout.default,
        validate: validate.default,
        createOrder: createOrderMod.default,
      };
    }

    const validBody = {
      cartId: 'cart-1',
      paymentId: 1,
      shippingId: 2,
      email: 'guest@example.com',
      billingAddress: {
        firstName: 'Guest',
        lastName: 'Buyer',
        addressLine1: '1 Street',
        city: 'Stockholm',
        country: 'SE',
        zip: '11122',
      },
    };

    it('every custom checkout route answers 401 to a signed-out buyer when orderPlacement access is authenticated', async () => {
      mockRequireAuth.mockRejectedValue(unauthorized);
      const r = await routes();
      const event = mockEvent({ access: 'authenticated' });

      await expect(r.get(event)).rejects.toMatchObject({ statusCode: 401 });
      await expect(r.validate(event)).rejects.toMatchObject({
        statusCode: 401,
      });
      await expect(r.createOrder(event)).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(mockOptionalAuth).not.toHaveBeenCalled();
      expect(mockGetCheckout).not.toHaveBeenCalled();
      expect(mockValidateOrder).not.toHaveBeenCalled();
      expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it('every custom checkout route answers 401 to a signed-out buyer when the tenant stores no orderPlacement rule', async () => {
      mockRequireAuth.mockRejectedValue(unauthorized);
      const r = await routes();
      const event = mockEvent();

      await expect(r.get(event)).rejects.toMatchObject({ statusCode: 401 });
      await expect(r.validate(event)).rejects.toMatchObject({
        statusCode: 401,
      });
      await expect(r.createOrder(event)).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(mockOptionalAuth).not.toHaveBeenCalled();
    });

    it('GET /api/checkout serves a signed-out buyer when orderPlacement access is all', async () => {
      mockOptionalAuth.mockResolvedValue(null);
      mockGetCheckout.mockResolvedValue({ paymentOptions: [] });
      const r = await routes();
      const event = mockEvent({ query: { cartId: 'cart-1' }, access: 'all' });

      await expect(r.get(event)).resolves.toEqual({ paymentOptions: [] });
      expect(mockRequireAuth).not.toHaveBeenCalled();
      expect(mockGetCheckout).toHaveBeenCalledWith({ cartId: 'cart-1' }, event);
    });

    it('POST /api/checkout/validate serves a signed-out buyer when orderPlacement access is all', async () => {
      mockOptionalAuth.mockResolvedValue(null);
      mockValidateOrder.mockResolvedValue({ isValid: true });
      const r = await routes();
      const event = mockEvent({
        body: { cartId: 'cart-1', email: 'guest@example.com' },
        access: 'all',
      });

      await expect(r.validate(event)).resolves.toEqual({ isValid: true });
      expect(mockRequireAuth).not.toHaveBeenCalled();
      expect(mockValidateOrder).toHaveBeenCalled();
    });

    it('POST /api/checkout/create-order places a signed-out order when orderPlacement access is all', async () => {
      mockOptionalAuth.mockResolvedValue(null);
      mockGetCart.mockResolvedValue({ items: [{ id: 'line-1' }] });
      mockCreateOrder.mockResolvedValue({
        created: true,
        orderId: '77',
        publicId: 'pub-77',
      });
      const r = await routes();
      const event = mockEvent({ body: validBody, access: 'all' });

      await expect(r.createOrder(event)).resolves.toEqual({
        orderId: '77',
        publicId: 'pub-77',
      });
      expect(mockRequireAuth).not.toHaveBeenCalled();
      expect(mockCreateOrder).toHaveBeenCalled();
    });
  });

  // --- Catalog mode guard --------------------------------------------------
  describe('catalog mode guard', () => {
    function catalogModeEvent(
      overrides: {
        query?: Record<string, unknown>;
        body?: Record<string, unknown>;
      } = {},
    ) {
      return {
        context: {
          tenant: { hostname: 'test.com', config: { mode: 'catalog' } },
        },
        __query: overrides.query,
        __body: overrides.body,
        node: { req: { socket: { remoteAddress: '127.0.0.1' } } },
      } as unknown as H3Event;
    }

    it('POST /api/checkout/token returns 403 in catalog mode', async () => {
      const mod = await import('../../../server/api/checkout/token.post');
      const event = catalogModeEvent({ body: { cartId: 'cart-1' } });
      await expect(mod.default(event)).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    it('POST /api/checkout/validate returns 403 in catalog mode', async () => {
      const mod = await import('../../../server/api/checkout/validate.post');
      const event = catalogModeEvent({
        body: { cartId: 'cart-1', email: 'a@b.com' },
      });
      await expect(mod.default(event)).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    it('POST /api/checkout/create-order returns 403 in catalog mode', async () => {
      const mod =
        await import('../../../server/api/checkout/create-order.post');
      const event = catalogModeEvent({
        body: {
          cartId: 'cart-1',
          paymentId: 1,
          shippingId: 2,
          email: 'a@b.com',
          billingAddress: {
            firstName: 'A',
            lastName: 'B',
            addressLine1: '1 St',
            city: 'Stockholm',
            country: 'SE',
            zip: '11122',
          },
        },
      });
      await expect(mod.default(event)).rejects.toMatchObject({
        statusCode: 403,
      });
    });
  });
});
