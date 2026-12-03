import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ZodError } from 'zod';
import type { H3Event } from 'h3';

// ---------------------------------------------------------------------------
// Mock at the SDK boundary — let service functions run for real
// ---------------------------------------------------------------------------
const mockGraphqlQuery = vi.fn();

// The configurator seam. What the flag depends on belongs to the seam's own
// tests; here the fake marks what it was handed, so the test sees which list
// went through it.
const mockWithConfigurableFlags = vi.fn(
  (_event: unknown, products: Array<Record<string, unknown> | null>) =>
    products.map((p) => (p ? { ...p, flagged: true } : p)),
);
vi.mock('../../../server/services/configurator', () => ({
  withConfigurableFlags: (event: unknown, products: never) =>
    mockWithConfigurableFlags(event, products),
}));

const mockSDK = {
  core: {
    geinsSettings: { channel: '1', locale: 'sv-SE', market: 'se' },
    graphql: { query: mockGraphqlQuery, mutation: vi.fn() },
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
}));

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

vi.mock('../../../server/utils/logger', () => ({
  createTenantLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Stub Nitro auto-imports
vi.stubGlobal('withErrorHandling', async (fn: () => Promise<unknown>) => fn());
// The status the real createAppError gives each code, so a test can assert it.
const STATUS_OF: Record<string, number> = { NOT_FOUND: 404 };
vi.stubGlobal(
  'createAppError',
  vi.fn((code: string, msg: string) =>
    Object.assign(new Error(msg), { statusCode: STATUS_OF[code] }),
  ),
);
vi.stubGlobal('ErrorCode', { NOT_FOUND: 'NOT_FOUND' });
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
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('getResponseHeader', vi.fn());

// Breadcrumb ancestors are resolved by a server/utils auto-import. These tests
// mock at the SDK boundary, so stub it to the empty chain — a top-level entity
// resolves to exactly that and issues no query of its own.
vi.stubGlobal(
  'resolveEntityAncestors',
  vi.fn(async () => []),
);
vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal('optionalAuth', vi.fn().mockResolvedValue(null));
vi.stubGlobal('wrapServiceCall', async (fn: () => Promise<unknown>) => fn());
vi.stubGlobal('getRequestLocale', vi.fn().mockReturnValue(undefined));
vi.stubGlobal('getRequestMarket', vi.fn().mockReturnValue(undefined));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const createMockEvent = (): H3Event =>
  ({
    node: {
      res: { setHeader: vi.fn(), statusCode: 200 },
      req: { url: '/api/product-lists', method: 'GET' },
    },
    context: {
      tenant: { id: 'test-tenant', hostname: 'test.example.com' },
    },
  }) as unknown as H3Event;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Product List API Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ---------------------------------------------------------------------------
  // GET /api/product-lists/products
  // ---------------------------------------------------------------------------
  describe('GET /api/product-lists/products', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/product-lists/products.get');
      handler = mod.default as (event: H3Event) => Promise<unknown>;
    });

    it('should return products from SDK', async () => {
      const query = { skip: '0', take: '10', categoryAlias: 'shoes' };
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue(query);
      mockGraphqlQuery.mockResolvedValue({
        products: { products: [], count: 0 },
      });

      const event = createMockEvent();
      const result = await handler(event);

      expect(result).toEqual({ products: [], count: 0 });
    });

    it('sends every listed product through the configurable flag', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({});
      const raw = [
        { productId: 1101, alias: 'arbetsbord-pro', type: 'product' },
        { productId: 42, alias: 'wood-screw', type: 'product' },
      ];
      mockGraphqlQuery.mockResolvedValue({
        products: { products: raw, count: 2 },
      });

      const event = createMockEvent();
      const result = await handler(event);

      expect(mockWithConfigurableFlags).toHaveBeenCalledWith(event, raw);
      expect(result).toEqual({
        products: [
          { ...raw[0], flagged: true },
          { ...raw[1], flagged: true },
        ],
        count: 2,
      });
    });

    it('returns a response without a product list as it came', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({});
      mockGraphqlQuery.mockResolvedValue({ products: null });

      const result = await handler(createMockEvent());

      expect(result).toBeNull();
      expect(mockWithConfigurableFlags).not.toHaveBeenCalled();
    });

    it('should accept empty query (all optional)', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({});
      mockGraphqlQuery.mockResolvedValue({
        products: { products: [], count: 0 },
      });

      const event = createMockEvent();
      const result = await handler(event);

      expect(result).toEqual({ products: [], count: 0 });
    });

    it('should throw ZodError for invalid take value', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({ take: '0' });

      const event = createMockEvent();
      await expect(handler(event)).rejects.toThrow(ZodError);
    });

    it('should throw ZodError for take exceeding max', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({ take: '101' });

      const event = createMockEvent();
      await expect(handler(event)).rejects.toThrow(ZodError);
    });

    it('should throw ZodError for negative skip', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({ skip: '-1' });

      const event = createMockEvent();
      await expect(handler(event)).rejects.toThrow(ZodError);
    });
  });

  // ---------------------------------------------------------------------------
  // GET /api/product-lists/filters
  // ---------------------------------------------------------------------------
  describe('GET /api/product-lists/filters', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    beforeEach(async () => {
      vi.resetModules();
      const mod = await import('../../../server/api/product-lists/filters.get');
      handler = mod.default as (event: H3Event) => Promise<unknown>;
    });

    it('should return filters from SDK', async () => {
      const query = { brandAlias: 'nike' };
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue(query);
      mockGraphqlQuery.mockResolvedValue({
        filters: { filters: [], count: 5 },
      });

      const event = createMockEvent();
      const result = await handler(event);

      expect(result).toEqual({ filters: [], count: 5 });
    });

    it('should accept empty query', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({});
      mockGraphqlQuery.mockResolvedValue({
        filters: { filters: [] },
      });

      const event = createMockEvent();
      const result = await handler(event);

      expect(result).toEqual({ filters: [] });
    });

    it('should throw ZodError for invalid take', async () => {
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue({ take: '0' });

      const event = createMockEvent();
      await expect(handler(event)).rejects.toThrow(ZodError);
    });
  });

  // ---------------------------------------------------------------------------
  // GET /api/product-lists/category/[alias]
  // ---------------------------------------------------------------------------
  describe('GET /api/product-lists/category/[alias]', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/product-lists/category/[alias].get');
      handler = mod.default as (event: H3Event) => Promise<unknown>;
    });

    it('should return category page from SDK', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue('shoes');
      mockGraphqlQuery.mockResolvedValue({
        categoryPage: { name: 'Shoes', subCategories: [] },
      });

      const event = createMockEvent();
      const result = await handler(event);

      expect(result).toEqual({
        name: 'Shoes',
        subCategories: [],
        ancestors: [],
      });
    });

    it('should throw NOT_FOUND when SDK returns null in default locale', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue(
        'non-existent',
      );
      mockGraphqlQuery.mockResolvedValue({ categoryPage: null });

      const event = createMockEvent();
      // The page recovers on a 404 alone, so the status is the contract.
      await expect(handler(event)).rejects.toMatchObject({
        message: 'Category page not found',
        statusCode: 404,
      });
    });

    it('sets no-store on a real 404 so the CDN does not pin it', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue('missing');
      mockGraphqlQuery.mockResolvedValue({ categoryPage: null });

      const event = createMockEvent();
      await expect(handler(event)).rejects.toThrow('Category page not found');

      expect(setResponseHeader).toHaveBeenCalledWith(
        event,
        'Cache-Control',
        'no-store',
      );
    });

    it('falls back to the default locale when the requested locale returns null', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue(
        'kategori-1',
      );
      channelVarsReturn = {
        channelId: '1',
        languageId: 'en-US',
        marketId: 'se',
      };
      mockGraphqlQuery
        .mockResolvedValueOnce({ categoryPage: null })
        .mockResolvedValueOnce({
          categoryPage: { name: 'Kategori 1', id: 1 },
        });

      const event = createMockEvent();
      try {
        const result = await handler(event);
        expect(result).toEqual({ name: 'Kategori 1', id: 1, ancestors: [] });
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

    // An alias no category can have is a miss, never a 500: the page
    // reads anything but a 404 as a failed read and shows the error page.
    it.each([
      ['an empty', ''],
      ['a missing', undefined],
      ['an over-long', 'a'.repeat(201)],
    ])('answers 404 for %s alias without asking Geins', async (_, alias) => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue(alias);

      const event = createMockEvent();
      await expect(handler(event)).rejects.toMatchObject({
        message: 'Category page not found',
        statusCode: 404,
      });
      expect(getRouterParam).toHaveBeenCalledWith(event, 'alias');
      expect(createAppError).toHaveBeenCalledWith(
        'NOT_FOUND',
        'Category page not found',
      );
      expect(mockGraphqlQuery).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // GET /api/product-lists/brand/[alias]
  // ---------------------------------------------------------------------------
  describe('GET /api/product-lists/brand/[alias]', () => {
    let handler: (event: H3Event) => Promise<unknown>;

    beforeEach(async () => {
      vi.resetModules();
      const mod =
        await import('../../../server/api/product-lists/brand/[alias].get');
      handler = mod.default as (event: H3Event) => Promise<unknown>;
    });

    it('should return brand page from SDK', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue('nike');
      mockGraphqlQuery.mockResolvedValue({
        brandPage: { name: 'Nike', id: 1 },
      });

      const event = createMockEvent();
      const result = await handler(event);

      expect(result).toEqual({ name: 'Nike', id: 1 });
    });

    it('should throw NOT_FOUND when SDK returns null in default locale', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue(
        'non-existent',
      );
      mockGraphqlQuery.mockResolvedValue({ brandPage: null });

      const event = createMockEvent();
      // The page recovers on a 404 alone, so the status is the contract.
      await expect(handler(event)).rejects.toMatchObject({
        message: 'Brand page not found',
        statusCode: 404,
      });
    });

    it('sets no-store on a real 404 so the CDN does not pin it', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue('missing');
      mockGraphqlQuery.mockResolvedValue({ brandPage: null });

      const event = createMockEvent();
      await expect(handler(event)).rejects.toThrow('Brand page not found');

      expect(setResponseHeader).toHaveBeenCalledWith(
        event,
        'Cache-Control',
        'no-store',
      );
    });

    it('falls back to the default locale when the requested locale returns null', async () => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue('nike');
      channelVarsReturn = {
        channelId: '1',
        languageId: 'en-US',
        marketId: 'se',
      };
      mockGraphqlQuery
        .mockResolvedValueOnce({ brandPage: null })
        .mockResolvedValueOnce({ brandPage: { name: 'Nike', id: 1 } });

      const event = createMockEvent();
      try {
        const result = await handler(event);
        expect(result).toEqual({ name: 'Nike', id: 1 });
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

    // An alias no brand can have is a miss, never a 500: the page
    // reads anything but a 404 as a failed read and shows the error page.
    it.each([
      ['an empty', ''],
      ['a missing', undefined],
      ['an over-long', 'a'.repeat(201)],
    ])('answers 404 for %s alias without asking Geins', async (_, alias) => {
      (getRouterParam as ReturnType<typeof vi.fn>).mockReturnValue(alias);

      const event = createMockEvent();
      await expect(handler(event)).rejects.toMatchObject({
        message: 'Brand page not found',
        statusCode: 404,
      });
      expect(getRouterParam).toHaveBeenCalledWith(event, 'alias');
      expect(createAppError).toHaveBeenCalledWith(
        'NOT_FOUND',
        'Brand page not found',
      );
      expect(mockGraphqlQuery).not.toHaveBeenCalled();
    });
  });

  // An anonymous answer is cached by URL; without a market id in it, the
  // market comes from the cookies, and the cache must key on them.
  describe.each([
    [
      'GET /api/product-lists/products',
      '../../../server/api/product-lists/products.get',
    ],
    [
      'GET /api/product-lists/filters',
      '../../../server/api/product-lists/filters.get',
    ],
  ])('%s and the market', (_name, path) => {
    async function run(query: Record<string, unknown>) {
      vi.resetModules();
      const handler = (await import(path)).default as (
        event: H3Event,
      ) => Promise<unknown>;
      (getQuery as ReturnType<typeof vi.fn>).mockReturnValue(query);
      mockGraphqlQuery.mockResolvedValue({});
      const event = createMockEvent();
      (event.context as Record<string, unknown>).channelMarkets = [
        { id: 'DK|DKK', alias: 'dk' },
      ];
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
