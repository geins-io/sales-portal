import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

// ---------------------------------------------------------------------------
// Mock at the SDK boundary — let service functions run for real
// ---------------------------------------------------------------------------
const mockGraphqlQuery = vi.fn();
const mockGraphqlMutation = vi.fn();

const mockSDK = {
  core: {
    geinsSettings: { channel: '1', locale: 'sv-SE', market: 'se' },
    graphql: { query: mockGraphqlQuery, mutation: mockGraphqlMutation },
  },
};

let channelVarsReturn: {
  channelId: string;
  languageId: string;
  marketId: string;
} = { channelId: '1', languageId: 'sv-SE', marketId: 'se' };

vi.mock('../../../server/services/_sdk', () => ({
  getTenantSDK: vi.fn().mockResolvedValue(mockSDK),
  getChannelVariables: vi.fn(),
  getRequestChannelVariables: vi.fn(() => channelVarsReturn),
}));

// Mock graphql loader (depends on #graphql-queries build-time alias)
vi.mock('../../../server/services/graphql/loader', () => ({
  loadQuery: vi.fn((path: string) => `query:${path}`),
  withFragments: vi.fn((query: string) => query),
}));

// Let unwrapGraphQL run for real — it's pure logic
vi.mock('../../../server/services/graphql/unwrap', () => ({
  unwrapGraphQL: vi.fn((result: unknown) => {
    if (result === null || result === undefined) return result;
    if (typeof result !== 'object' || Array.isArray(result)) return result;
    const keys = Object.keys(result as Record<string, unknown>);
    if (keys.length === 1) {
      return (result as Record<string, unknown>)[keys[0]!];
    }
    return result;
  }),
}));

// The configurator seam. The route asks it whether a product is configurable;
// what the answer depends on — the backend switch and the seeds — belongs to
// the seam's own tests, and reaching it from here would pull `useRuntimeConfig`
// into a tier that has no Nuxt instance.
const mockIsConfigurableProduct = vi.fn<(...args: unknown[]) => boolean>(
  () => false,
);
// The list form stands in for the seam's contract: `type` goes no further, and
// `configurable` is spread only for a configurable product.
const mockWithConfigurableFlags = vi.fn(
  (_event: unknown, products: Array<Record<string, unknown> | null>) =>
    products.map((p) => {
      if (!p) return p;
      const { type, ...rest } = p;
      return type === 'configurable' ? { ...rest, configurable: true } : rest;
    }),
);
vi.mock('../../../server/services/configurator', () => ({
  isConfigurableProduct: (...args: unknown[]) =>
    mockIsConfigurableProduct(...args),
  withConfigurableFlags: (event: unknown, products: never) =>
    mockWithConfigurableFlags(event, products),
}));

const mockLoggerWarn = vi.fn();
vi.mock('../../../server/utils/logger', () => ({
  logger: { warn: (...args: unknown[]) => mockLoggerWarn(...args) },
}));

// Rate limiter — uses useStorage('kv'), must stay mocked
vi.mock('../../../server/utils/rate-limiter', () => ({
  reviewPostRateLimiter: {
    check: vi
      .fn()
      .mockResolvedValue({ allowed: true, remaining: 4, resetTime: 0 }),
  },
  monitorAvailabilityRateLimiter: {
    check: vi
      .fn()
      .mockResolvedValue({ allowed: true, remaining: 9, resetTime: 0 }),
  },
  getClientIp: vi.fn().mockReturnValue('127.0.0.1'),
}));

// ---------------------------------------------------------------------------
// Stub Nitro / h3 auto-imports
// ---------------------------------------------------------------------------
vi.stubGlobal(
  'withErrorHandling',
  vi.fn(async (fn: () => Promise<unknown>) => fn()),
);
// The status the real createAppError gives each code, so a test can assert it.
const STATUS_OF: Record<string, number> = { NOT_FOUND: 404, RATE_LIMITED: 429 };
vi.stubGlobal(
  'createAppError',
  vi.fn((code: string, msg: string) =>
    Object.assign(new Error(msg), { statusCode: STATUS_OF[code] }),
  ),
);
vi.stubGlobal('ErrorCode', {
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
});
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('getResponseHeader', vi.fn());
vi.stubGlobal('getRouterParam', vi.fn());
const getQueryMock = vi.fn();
vi.stubGlobal('getQuery', getQueryMock);
vi.stubGlobal(
  'getValidatedQuery',
  vi.fn(async (_event: unknown, validator: (raw: unknown) => unknown) => {
    const query = getQueryMock(_event);
    return validator(query);
  }),
);
const readBodyMock = vi.fn();
vi.stubGlobal('readBody', readBodyMock);
vi.stubGlobal(
  'readValidatedBody',
  vi.fn(async (_event: unknown, validator: (raw: unknown) => unknown) => {
    const body = await readBodyMock(_event);
    return validator(body);
  }),
);
vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal('optionalAuth', vi.fn().mockResolvedValue(null));
vi.stubGlobal('wrapServiceCall', async (fn: () => Promise<unknown>) => fn());
vi.stubGlobal('getRequestLocale', vi.fn().mockReturnValue(undefined));
vi.stubGlobal('getRequestMarket', vi.fn().mockReturnValue(undefined));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
type Handler = (event: H3Event) => Promise<unknown>;
const fakeEvent = { context: {} } as unknown as H3Event;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Product API Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // `clearAllMocks` clears calls, not return values, so an answer set in one
    // case would otherwise travel into the next.
    mockIsConfigurableProduct.mockReturnValue(false);
  });

  // =======================================================================
  // GET /api/products/[alias]
  // =======================================================================
  describe('GET /api/products/[alias]', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod = await import('../../../server/api/products/[alias].get');
      handler = mod.default as Handler;
    });

    it('returns product data from SDK graphql query', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({
        product: { id: 1, name: 'My Product' },
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual({ id: 1, name: 'My Product', ancestors: [] });
    });

    it('forwards the category closure as ids, dropping the closure itself', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({
        product: {
          id: 1,
          name: 'My Product',
          primaryCategory: { categoryId: 12 },
          categories: [
            { categoryId: 1, parentCategoryId: 0 },
            { categoryId: 7, parentCategoryId: 1 },
            { categoryId: 12, parentCategoryId: 7 },
          ],
        },
      });

      const result = (await handler(fakeEvent)) as Record<string, unknown>;

      // The ids reach the client for the CMS area's Category filters; the
      // closure they came from does not.
      expect(result.categoryIds).toEqual([1, 7, 12]);
      expect(result).not.toHaveProperty('categories');
    });

    it('omits categoryIds when the product carries no closure', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({
        product: { id: 1, name: 'My Product' },
      });

      const result = (await handler(fakeEvent)) as Record<string, unknown>;

      expect(result).not.toHaveProperty('categoryIds');
    });

    it('throws NOT_FOUND when SDK returns null in default locale', async () => {
      vi.mocked(getRouterParam).mockReturnValue('missing');
      mockGraphqlQuery.mockResolvedValue({ product: null });

      // The page recovers on a 404 alone, so the status is the contract.
      await expect(handler(fakeEvent)).rejects.toMatchObject({
        message: 'Product not found',
        statusCode: 404,
      });
    });

    it('sets no-store cache header on 404 so CDN does not cache the miss', async () => {
      vi.mocked(getRouterParam).mockReturnValue('missing');
      mockGraphqlQuery.mockResolvedValue({ product: null });

      await expect(handler(fakeEvent)).rejects.toThrow('Product not found');

      expect(setResponseHeader).toHaveBeenCalledWith(
        fakeEvent,
        'Cache-Control',
        'no-store',
      );
    });

    it('falls back to default locale when non-default locale returns null', async () => {
      vi.mocked(getRouterParam).mockReturnValue('wood-screw-se');
      // SDK default is sv-SE; request was for en-US
      channelVarsReturn = {
        channelId: '1',
        languageId: 'en-US',
        marketId: 'se',
      };
      mockGraphqlQuery
        .mockResolvedValueOnce({ product: null })
        .mockResolvedValueOnce({
          product: { alias: 'wood-screw-se', name: 'Trä SE' },
        });

      try {
        const result = await handler(fakeEvent);

        expect(result).toEqual({
          alias: 'wood-screw-se',
          name: 'Trä SE',
          ancestors: [],
        });
        expect(mockGraphqlQuery).toHaveBeenCalledTimes(2);
        expect(mockGraphqlQuery.mock.calls[0]?.[0].variables.languageId).toBe(
          'en-US',
        );
        expect(mockGraphqlQuery.mock.calls[1]?.[0].variables.languageId).toBe(
          'sv-SE',
        );
      } finally {
        channelVarsReturn = {
          channelId: '1',
          languageId: 'sv-SE',
          marketId: 'se',
        };
      }
    });

    it('does not retry when requested locale equals SDK default', async () => {
      vi.mocked(getRouterParam).mockReturnValue('missing');
      // Both request and default are sv-SE
      mockGraphqlQuery.mockResolvedValue({ product: null });

      await expect(handler(fakeEvent)).rejects.toThrow('Product not found');

      expect(mockGraphqlQuery).toHaveBeenCalledTimes(1);
    });

    // -------------------------------------------------------------------
    // The configurable flag
    //
    // Which page component a product gets is decided from this flag, so the
    // route is where the portal-side name is attached. The question goes to
    // the seam: the day the merchant API carries a field of its own, only the
    // seam changes.
    // -------------------------------------------------------------------
    it('marks a product the configurator stands behind', async () => {
      vi.mocked(getRouterParam).mockReturnValue('arbetsbord-pro');
      mockIsConfigurableProduct.mockReturnValue(true);
      mockGraphqlQuery.mockResolvedValue({
        product: { productId: 1101, name: 'Arbetsbord Pro' },
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual({
        productId: 1101,
        name: 'Arbetsbord Pro',
        ancestors: [],
        configurable: true,
      });
    });

    it("asks the seam with the product id as a string and the product's own type", async () => {
      vi.mocked(getRouterParam).mockReturnValue('digging-bucket');
      mockGraphqlQuery.mockResolvedValue({
        product: { productId: 1359, type: 'configurable', name: 'Bucket' },
      });

      await handler(fakeEvent);

      expect(mockIsConfigurableProduct).toHaveBeenCalledWith(fakeEvent, {
        productId: '1359',
        type: 'configurable',
      });
    });

    it('asks the seam with no type when the response carries none', async () => {
      vi.mocked(getRouterParam).mockReturnValue('arbetsbord-pro');
      mockGraphqlQuery.mockResolvedValue({
        product: { productId: 1101, name: 'Arbetsbord Pro' },
      });

      await handler(fakeEvent);

      expect(mockIsConfigurableProduct).toHaveBeenCalledWith(fakeEvent, {
        productId: '1101',
        type: undefined,
      });
    });

    it('keeps the type out of the response, configurable or not', async () => {
      vi.mocked(getRouterParam).mockReturnValue('arbetsbord-pro');
      mockIsConfigurableProduct.mockReturnValue(true);
      mockGraphqlQuery.mockResolvedValue({
        product: { productId: 1101, type: 'product', name: 'Arbetsbord Pro' },
      });

      // `configurable` is the client's one signal; the type goes to the seam.
      expect(await handler(fakeEvent)).toEqual({
        productId: 1101,
        name: 'Arbetsbord Pro',
        ancestors: [],
        configurable: true,
      });
    });

    it('leaves the payload of an ordinary product untouched', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({
        product: { productId: 42, type: 'product', name: 'My Product' },
      });

      const result = await handler(fakeEvent);

      // Absent, not `false`: an ordinary product's response stays what it was
      // before the configurator existed.
      expect(result).toEqual({
        productId: 42,
        name: 'My Product',
        ancestors: [],
      });
    });

    // An alias no product can have is a miss, never a 500: the page reads
    // anything but a 404 as a failed read and shows the error page.
    it.each([
      ['an empty', ''],
      ['a missing', undefined],
      ['an over-long', 'a'.repeat(201)],
    ])('answers 404 for %s alias without asking Geins', async (_, alias) => {
      vi.mocked(getRouterParam).mockReturnValue(alias);

      await expect(handler(fakeEvent)).rejects.toMatchObject({
        message: 'Product not found',
        statusCode: 404,
      });
      expect(getRouterParam).toHaveBeenCalledWith(fakeEvent, 'alias');
      expect(createAppError).toHaveBeenCalledWith(
        'NOT_FOUND',
        'Product not found',
      );
      expect(mockGraphqlQuery).not.toHaveBeenCalled();
    });
  });

  // =======================================================================
  // GET /api/products/[alias]/related
  // =======================================================================
  describe('GET /api/products/[alias]/related', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/products/[alias]/related.get');
      handler = mod.default as Handler;
    });

    it('returns related products from SDK', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({
        relatedProducts: [{ id: 2, name: 'Related' }],
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual([{ id: 2, name: 'Related' }]);
    });

    it('throws ZodError for empty alias', async () => {
      vi.mocked(getRouterParam).mockReturnValue('');

      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    // -------------------------------------------------------------------
    // The configurable flag
    //
    // The related query's item type carries neither `productId` nor `type`.
    // The id comes from the row's SKUs; the type from a second lookup, made
    // whenever there is anything related.
    // -------------------------------------------------------------------
    const machine = {
      alias: 'machine',
      name: 'Machine',
      skus: [{ skuId: 5001, productId: 1359 }],
    };
    const screw = {
      alias: 'wood-screw',
      name: 'Wood screw',
      skus: [{ skuId: 4201, productId: 42 }],
    };

    function answer(
      types:
        { productId: number; type: string; discountType?: string }[] | Error,
    ) {
      mockGraphqlQuery.mockImplementation(
        async ({ queryAsString }: { queryAsString: string }) => {
          if (queryAsString === 'query:products/related-products.graphql') {
            return { relatedProducts: [machine, screw] };
          }
          if (types instanceof Error) throw types;
          return { products: { products: types, count: types.length } };
        },
      );
    }

    function queries(): string[] {
      return mockGraphqlQuery.mock.calls.map(
        ([args]) => (args as { queryAsString: string }).queryAsString,
      );
    }

    it('gives every related row its product id from its first SKU', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      answer([]);

      const result = await handler(fakeEvent);

      expect(result).toEqual([
        { ...machine, productId: 1359 },
        { ...screw, productId: 42 },
      ]);
    });

    it('flags a configurable related product, with no tenant switch to ask', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      answer([
        { productId: 1359, type: 'configurable' },
        { productId: 42, type: 'product' },
      ]);

      const result = await handler(fakeEvent);

      expect(result).toEqual([
        { ...machine, productId: 1359, configurable: true },
        { ...screw, productId: 42 },
      ]);
    });

    // The related item type has no discount type; the same lookup brings it,
    // so a price-list card reads as the buyer's ordinary price.
    it('gives every related row its discount type from the same lookup', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      answer([
        { productId: 1359, type: 'product', discountType: 'PRICE_CAMPAIGN' },
        { productId: 42, type: 'product', discountType: 'PRICE_LIST' },
      ]);

      const result = await handler(fakeEvent);

      expect(result).toEqual([
        { ...machine, productId: 1359, discountType: 'PRICE_CAMPAIGN' },
        { ...screw, productId: 42, discountType: 'PRICE_LIST' },
      ]);
    });

    it('looks the types up by the related ids, as the buyer', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(optionalAuth).mockResolvedValueOnce({
        authToken: 'tok',
        refreshToken: 'refresh',
      });
      answer([]);

      await handler(fakeEvent);

      expect(getRouterParam).toHaveBeenCalledWith(fakeEvent, 'alias');
      expect(mockGraphqlQuery).toHaveBeenNthCalledWith(1, {
        queryAsString: 'query:products/related-products.graphql',
        variables: {
          alias: 'my-product',
          channelId: '1',
          languageId: 'sv-SE',
          marketId: 'se',
        },
        userToken: 'tok',
      });
      expect(withErrorHandling).toHaveBeenCalledWith(expect.any(Function), {
        operation: 'products.related.get',
      });
      expect(mockGraphqlQuery).toHaveBeenLastCalledWith({
        queryAsString: 'query:products/products-by-ids.graphql',
        variables: {
          filter: { productIds: [1359, 42], includeCollapsed: true },
          take: 2,
          channelId: '1',
          languageId: 'sv-SE',
          marketId: 'se',
        },
        userToken: 'tok',
      });
    });

    it('makes no second call when there is nothing related', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({ relatedProducts: [] });

      expect(await handler(fakeEvent)).toEqual([]);
      expect(queries()).toEqual(['query:products/related-products.graphql']);
    });

    it('renders the list unflagged when the type lookup fails', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      answer(new Error('upstream down'));

      const result = await handler(fakeEvent);

      expect(result).toEqual([
        { ...machine, productId: 1359 },
        { ...screw, productId: 42 },
      ]);
      expect(mockLoggerWarn.mock.calls).toEqual([
        ['[configurator] related product types unavailable'],
      ]);
    });

    it('passes a missing list through', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({ relatedProducts: null });

      expect(await handler(fakeEvent)).toBeNull();
    });

    it('leaves a row with no SKU without a product id', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({
        relatedProducts: [{ alias: 'bare', skus: [] }],
      });

      expect(await handler(fakeEvent)).toStrictEqual([
        { alias: 'bare', skus: [] },
      ]);
      expect(queries()).toEqual(['query:products/related-products.graphql']);
    });
  });

  // =======================================================================
  // GET /api/products/[alias]/reviews
  // =======================================================================
  describe('GET /api/products/[alias]/reviews', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/products/[alias]/reviews.get');
      handler = mod.default as Handler;
    });

    it('returns reviews from SDK with pagination', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(getQuery).mockReturnValue({ skip: '0', take: '10' });
      mockGraphqlQuery.mockResolvedValue({
        reviews: { items: [{ rating: 5, author: 'Alice' }] },
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual({ items: [{ rating: 5, author: 'Alice' }] });
    });

    it('works without optional query params', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(getQuery).mockReturnValue({});
      mockGraphqlQuery.mockResolvedValue({
        reviews: { items: [] },
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual({ items: [] });
    });

    it('throws ZodError for invalid take value', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(getQuery).mockReturnValue({ take: '999' });

      await expect(handler(fakeEvent)).rejects.toThrow();
    });
  });

  // =======================================================================
  // POST /api/products/[alias]/reviews
  // =======================================================================
  describe('POST /api/products/[alias]/reviews', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/products/[alias]/reviews.post');
      handler = mod.default as Handler;
    });

    it('posts review through SDK and returns result', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(readBody).mockResolvedValue({
        rating: 5,
        author: 'Alice',
        comment: 'Great!',
      });
      mockGraphqlMutation.mockResolvedValue({ postReview: { ok: true } });

      const result = await handler(fakeEvent);

      expect(result).toEqual({ ok: true });
    });

    it('works without optional comment', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(readBody).mockResolvedValue({
        rating: 3,
        author: 'Bob',
      });
      mockGraphqlMutation.mockResolvedValue({ postReview: { ok: true } });

      const result = await handler(fakeEvent);

      expect(result).toEqual({ ok: true });
    });

    it('throws ZodError for missing rating', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(readBody).mockResolvedValue({ author: 'Alice' });

      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('throws ZodError for rating out of range', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      vi.mocked(readBody).mockResolvedValue({
        rating: 6,
        author: 'Alice',
      });

      await expect(handler(fakeEvent)).rejects.toThrow();
    });
  });

  // =======================================================================
  // GET /api/products/[alias]/price-history
  // =======================================================================
  describe('GET /api/products/[alias]/price-history', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/products/[alias]/price-history.get');
      handler = mod.default as Handler;
    });

    it('returns price history from SDK', async () => {
      vi.mocked(getRouterParam).mockReturnValue('my-product');
      mockGraphqlQuery.mockResolvedValue({
        priceHistory: [{ price: 100, date: '2026-01-01' }],
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual([{ price: 100, date: '2026-01-01' }]);
    });

    it('throws ZodError for empty alias', async () => {
      vi.mocked(getRouterParam).mockReturnValue('');

      await expect(handler(fakeEvent)).rejects.toThrow();
    });
  });

  // =======================================================================
  // POST /api/products/monitor-availability
  // =======================================================================
  describe('POST /api/products/monitor-availability', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/products/monitor-availability.post');
      handler = mod.default as Handler;
    });

    it('submits monitor request through SDK and returns result', async () => {
      vi.mocked(readBody).mockResolvedValue({
        email: 'user@example.com',
        skuId: 42,
      });
      mockGraphqlMutation.mockResolvedValue({
        monitorAvailability: { ok: true },
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual({ ok: true });
    });

    it('throws ZodError for invalid email', async () => {
      vi.mocked(readBody).mockResolvedValue({
        email: 'not-an-email',
        skuId: 42,
      });

      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('throws ZodError for missing skuId', async () => {
      vi.mocked(readBody).mockResolvedValue({
        email: 'user@example.com',
      });

      await expect(handler(fakeEvent)).rejects.toThrow();
    });
  });

  // =======================================================================
  // GET /api/products/by-aliases
  // =======================================================================
  describe('GET /api/products/by-aliases', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod = await import('../../../server/api/products/by-aliases.get');
      handler = mod.default as Handler;
    });

    // The service looks every alias up in one document, its fields named
    // a<alias index>_<language index>. The fake event names no channel
    // languages, so the language of the page is the only one.
    function answerByAlias(products: Record<string, object | null>) {
      mockGraphqlQuery.mockImplementation(
        async ({ variables }: { variables: Record<string, unknown> }) =>
          Object.fromEntries(
            Object.entries(variables)
              .filter(([key]) => /^a\d+$/.test(key))
              .map(([key, alias]) => [
                `${key}_0`,
                products[alias as string] ?? null,
              ]),
          ),
      );
    }

    it('returns products for valid aliases', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a,b' });
      answerByAlias({
        a: { alias: 'a', name: 'A' },
        b: { alias: 'b', name: 'B' },
      });

      const result = await handler(fakeEvent);

      expect(result).toEqual({
        products: [
          { alias: 'a', name: 'A' },
          { alias: 'b', name: 'B' },
        ],
      });
    });

    it('flags a configurable favourite and leaves an ordinary one as it was', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'bookcase,wood-screw' });
      answerByAlias({
        bookcase: { productId: 1359, alias: 'bookcase', type: 'configurable' },
        'wood-screw': { productId: 42, alias: 'wood-screw', type: 'product' },
      });

      const result = await handler(fakeEvent);

      expect(mockWithConfigurableFlags).toHaveBeenCalledWith(fakeEvent, [
        { productId: 1359, alias: 'bookcase', type: 'configurable' },
        { productId: 42, alias: 'wood-screw', type: 'product' },
      ]);
      expect(result).toEqual({
        products: [
          { productId: 1359, alias: 'bookcase', configurable: true },
          { productId: 42, alias: 'wood-screw' },
        ],
      });
    });

    it('names its operation for the error handler', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a' });
      answerByAlias({ a: { alias: 'a' } });

      await handler(fakeEvent);

      expect(withErrorHandling).toHaveBeenCalledWith(expect.any(Function), {
        operation: 'products.by-aliases',
      });
    });

    it("keeps each product's type out of the response", async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a,b' });
      answerByAlias({
        a: { alias: 'a', type: 'product' },
        b: { alias: 'b', type: 'configurable' },
      });

      // The type is for the seam; a favourites item carries the portal-side
      // flag instead.
      expect(await handler(fakeEvent)).toEqual({
        products: [{ alias: 'a' }, { alias: 'b', configurable: true }],
      });
    });

    it('skips empty entries between commas', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a,,b' });
      answerByAlias({ a: { alias: 'a' }, b: { alias: 'b' } });

      expect(await handler(fakeEvent)).toEqual({
        products: [{ alias: 'a' }, { alias: 'b' }],
      });
    });

    it('rejects empty aliases string', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: '' });
      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('rejects more than 50 aliases', async () => {
      const many = Array.from({ length: 51 }, (_, i) => `p${i}`).join(',');
      vi.mocked(getQuery).mockReturnValue({ aliases: many });
      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('omits products returned as null', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a,missing' });
      answerByAlias({ a: { alias: 'a', name: 'A' }, missing: null });

      const result = await handler(fakeEvent);

      expect(result).toEqual({ products: [{ alias: 'a', name: 'A' }] });
    });

    // A list with a product missing would make the favorites page delete
    // that favorite, so a failed lookup fails the list instead.
    it('fails the list when the lookup fails, rather than answering a part of it', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a,b' });
      mockGraphqlQuery.mockRejectedValue(new Error('SDK exploded'));

      await expect(handler(fakeEvent)).rejects.toThrow('SDK exploded');
    });

    it('sets no cache header when the lookup fails, so no edge caches the failure', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a' });
      vi.mocked(optionalAuth).mockResolvedValue(null);
      mockGraphqlQuery.mockRejectedValue(new Error('SDK exploded'));

      await expect(handler(fakeEvent)).rejects.toThrow();

      expect(setResponseHeader).not.toHaveBeenCalledWith(
        fakeEvent,
        'Cache-Control',
        expect.anything(),
      );
    });

    it('sets public cache header for anonymous requests', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a' });
      vi.mocked(optionalAuth).mockResolvedValue(null);
      answerByAlias({ a: { alias: 'a' } });

      await handler(fakeEvent);

      expect(setResponseHeader).toHaveBeenCalledWith(
        fakeEvent,
        'Cache-Control',
        'public, s-maxage=60, stale-while-revalidate=600',
      );
    });

    it('sets private cache header for authenticated requests', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: 'a' });
      vi.mocked(optionalAuth).mockResolvedValue({
        authToken: 'tok',
        refreshToken: 'refresh-tok',
      });
      answerByAlias({ a: { alias: 'a' } });

      await handler(fakeEvent);

      expect(setResponseHeader).toHaveBeenCalledWith(
        fakeEvent,
        'Cache-Control',
        'private, no-cache',
      );

      // Reset for other tests
      vi.mocked(optionalAuth).mockResolvedValue(null);
    });

    it('accepts aliases with slashes and dots (forwarded as GraphQL variables)', async () => {
      vi.mocked(getQuery).mockReturnValue({
        aliases: 'manifold-100/100-45,s1.200.050',
      });
      answerByAlias({
        'manifold-100/100-45': { alias: 'manifold-100/100-45', name: 'A' },
        's1.200.050': { alias: 's1.200.050', name: 'B' },
      });

      const result = await handler(fakeEvent);

      expect(mockGraphqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            a0: 'manifold-100/100-45',
            a1: 's1.200.050',
          }),
        }),
      );
      expect(result).toEqual({
        products: [
          { alias: 'manifold-100/100-45', name: 'A' },
          { alias: 's1.200.050', name: 'B' },
        ],
      });
    });

    it('trims whitespace-only aliases before validating', async () => {
      vi.mocked(getQuery).mockReturnValue({ aliases: '  ,  , ' });
      await expect(handler(fakeEvent)).rejects.toThrow();
    });
  });

  // =======================================================================
  // GET /api/products/by-ids
  // =======================================================================
  describe('GET /api/products/by-ids', () => {
    let handler: Handler;

    beforeEach(async () => {
      vi.resetModules();
      const mod = await import('../../../server/api/products/by-ids.get');
      handler = mod.default as Handler;
    });

    it('resolves products in a single id-filtered query', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: '1069,1070' });
      mockGraphqlQuery.mockResolvedValue({
        products: {
          products: [
            { productId: 1069, alias: 'a', name: 'A', articleNumber: 'X1' },
            { productId: 1070, alias: 'b', name: 'B', articleNumber: 'X2' },
          ],
          count: 2,
        },
      });

      const result = await handler(fakeEvent);

      // One GraphQL call for the whole batch, not one per id.
      expect(mockGraphqlQuery).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        products: [
          { productId: 1069, alias: 'a', name: 'A', articleNumber: 'X1' },
          { productId: 1070, alias: 'b', name: 'B', articleNumber: 'X2' },
        ],
        count: 2,
      });
    });

    it('keeps the type out of the response', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: '1358,1384' });
      mockGraphqlQuery.mockResolvedValue({
        products: {
          products: [
            { productId: 1358, alias: 'a', type: 'configurable' },
            { productId: 1384, alias: 'b', type: 'product' },
          ],
          count: 2,
        },
      });

      expect(await handler(fakeEvent)).toStrictEqual({
        products: [
          { productId: 1358, alias: 'a' },
          { productId: 1384, alias: 'b' },
        ],
        count: 2,
      });
    });

    it('passes productIds + includeCollapsed + take to the query', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: '1069,1070,1071' });
      mockGraphqlQuery.mockResolvedValue({
        products: { products: [], count: 0 },
      });

      await handler(fakeEvent);

      const variables = mockGraphqlQuery.mock.calls[0]?.[0].variables;
      expect(variables.filter).toEqual({
        productIds: [1069, 1070, 1071],
        includeCollapsed: true,
      });
      // take must equal the id count so every match returns (no default page).
      expect(variables.take).toBe(3);
    });

    it('rejects empty ids string', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: '' });
      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('rejects non-numeric ids', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: 'abc' });
      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('rejects zero and negative ids', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: '0,-5' });
      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('rejects more than 600 ids', async () => {
      const many = Array.from({ length: 601 }, (_, i) => i + 1).join(',');
      vi.mocked(getQuery).mockReturnValue({ ids: many });
      await expect(handler(fakeEvent)).rejects.toThrow();
    });

    it('sets public cache header for anonymous requests', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: '1069' });
      vi.mocked(optionalAuth).mockResolvedValue(null);
      mockGraphqlQuery.mockResolvedValue({
        products: { products: [], count: 0 },
      });

      await handler(fakeEvent);

      expect(setResponseHeader).toHaveBeenCalledWith(
        fakeEvent,
        'Cache-Control',
        'public, s-maxage=60, stale-while-revalidate=600',
      );
    });

    it('sets private cache header for authenticated requests', async () => {
      vi.mocked(getQuery).mockReturnValue({ ids: '1069' });
      vi.mocked(optionalAuth).mockResolvedValue({
        authToken: 'tok',
        refreshToken: 'refresh-tok',
      });
      mockGraphqlQuery.mockResolvedValue({
        products: { products: [], count: 0 },
      });

      await handler(fakeEvent);

      expect(setResponseHeader).toHaveBeenCalledWith(
        fakeEvent,
        'Cache-Control',
        'private, no-cache',
      );

      vi.mocked(optionalAuth).mockResolvedValue(null);
    });
  });

  // An anonymous answer is cached by URL; without a market id in it, the
  // market comes from the cookies, and the cache must key on them.
  describe.each([
    ['GET /api/products/[alias]', '../../../server/api/products/[alias].get'],
    [
      'GET /api/products/by-aliases',
      '../../../server/api/products/by-aliases.get',
    ],
    ['GET /api/products/by-ids', '../../../server/api/products/by-ids.get'],
  ])('%s and the market', (_name, path) => {
    async function run(query: Record<string, unknown>) {
      vi.resetModules();
      const handler = (await import(path)).default as Handler;
      vi.mocked(getRouterParam).mockReturnValue('a');
      vi.mocked(getQuery).mockReturnValue({ ids: '1', aliases: 'a', ...query });
      mockGraphqlQuery.mockResolvedValue({});
      const event = {
        context: { channelMarkets: [{ id: 'DK|DKK', alias: 'dk' }] },
      } as unknown as H3Event;
      await handler(event).catch(() => undefined);
      return event;
    }

    it('varies on Cookie when the call names no market id', async () => {
      const event = await run({});

      expect(setResponseHeader).toHaveBeenCalledWith(event, 'Vary', 'Cookie');
    });

    it('keeps one answer per URL when the call names a market id', async () => {
      const event = await run({ market: 'DK|DKK' });

      expect(setResponseHeader).not.toHaveBeenCalledWith(
        event,
        'Vary',
        expect.anything(),
      );
    });
  });
});
