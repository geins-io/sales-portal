import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Mock at the SDK boundary — let cart service functions run for real
// ---------------------------------------------------------------------------
const mockCartGet = vi.fn();
const mockCartCreate = vi.fn();
const mockCartAddItem = vi.fn();
const mockCartUpdateItem = vi.fn();
const mockCartDeleteItem = vi.fn();
const mockCartSetPromotionCode = vi.fn();
const mockCartRemovePromotionCode = vi.fn();
const mockCartCopy = vi.fn();

const mockSDK = {
  oms: {
    cart: {
      get: mockCartGet,
      create: mockCartCreate,
      addItem: mockCartAddItem,
      updateItem: mockCartUpdateItem,
      deleteItem: mockCartDeleteItem,
      setPromotionCode: mockCartSetPromotionCode,
      removePromotionCode: mockCartRemovePromotionCode,
      copy: mockCartCopy,
    },
  },
};

vi.mock('../../../server/services/_sdk', () => ({
  getTenantSDK: vi.fn().mockResolvedValue(mockSDK),
  getChannelVariables: vi.fn(),
  getRequestChannelVariables: vi
    .fn()
    .mockReturnValue({ channelId: '1', languageId: 'sv-SE', marketId: 'se' }),
  buildRequestContext: vi.fn().mockReturnValue(undefined),
}));

// A guest request: the cart is the SDK's alone.
vi.mock('../../../server/utils/feature-access', () => ({
  canConfigureServer: vi.fn().mockResolvedValue(false),
}));
// The copy at sign-in asks the backend whatever the gate says; here it
// answers no configured lines.
vi.mock('../../../server/services/configurator', () => ({
  getConfiguratorBackend: () => ({
    cartLineConfigurations: async () => new Map(),
  }),
  buildConfiguratorRequestContext: async () => ({ hostname: '' }),
}));

// Rate limiter — uses useStorage('kv'), must stay mocked
vi.mock('../../../server/utils/rate-limiter', () => ({
  promoCodeRateLimiter: {
    check: vi
      .fn()
      .mockResolvedValue({ allowed: true, remaining: 9, resetTime: 0 }),
  },
  getClientIp: vi.fn().mockReturnValue('127.0.0.1'),
}));

// ---------------------------------------------------------------------------
// Stub Nitro / h3 auto-imports
// ---------------------------------------------------------------------------
// eslint-friendly callable type
type AnyFn = (...args: unknown[]) => unknown;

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
vi.stubGlobal(
  'createAppError',
  vi.fn((_code: string, msg: string) => {
    return Object.assign(new Error(msg), { statusCode: 404 });
  }),
);
vi.stubGlobal('ErrorCode', {
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
});
const getQueryMock = vi.fn();
vi.stubGlobal('getQuery', getQueryMock);
vi.stubGlobal(
  'getValidatedQuery',
  vi.fn(async (_event: unknown, validator: (raw: unknown) => unknown) => {
    const query = getQueryMock(_event);
    return validator(query);
  }),
);
vi.stubGlobal('readValidatedBody', vi.fn());
vi.stubGlobal('readBody', vi.fn());
vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal('wrapServiceCall', async (fn: () => Promise<unknown>) => fn());
const sessionToken = vi.fn<() => string | undefined>(() => undefined);
vi.stubGlobal('getSessionToken', () => sessionToken());
vi.stubGlobal('sessionTokenOrRefuse', () => sessionToken());

const rememberCart = vi.fn();
vi.mock('../../../server/utils/cart-owner', () => ({
  rememberCart: (...args: unknown[]) => rememberCart(...args),
  forgetCart: vi.fn(),
}));

const mockEvent = {
  context: {
    tenant: { hostname: 'test.example.com', tenantId: 'test-tenant' },
  },
  node: { req: { headers: {} } },
} as unknown as import('h3').H3Event;

const mockCart = {
  id: 'cart-123',
  items: [],
  summary: { total: { sellingPriceIncVat: 0 } },
};

describe('Cart API Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/cart', () => {
    it('returns cart data from SDK', async () => {
      const getQueryMock = vi.mocked(getQuery);
      getQueryMock.mockReturnValue({ cartId: 'cart-123' });
      mockCartGet.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/index.get'))
        .default;
      const result = await handler(mockEvent);

      expect(mockCartGet).toHaveBeenCalledWith('cart-123', false, undefined);
      expect(result).toEqual(mockCart);
    });

    it('throws NOT_FOUND when SDK returns null', async () => {
      const getQueryMock = vi.mocked(getQuery);
      getQueryMock.mockReturnValue({ cartId: 'missing-cart' });
      mockCartGet.mockResolvedValue(null);

      const handler = (await import('../../../server/api/cart/index.get'))
        .default;

      await expect(handler(mockEvent)).rejects.toThrow('Cart not found');
    });

    it('returns null when cartId is absent (first-visit users)', async () => {
      const getQueryMock = vi.mocked(getQuery);
      getQueryMock.mockReturnValue({});

      const handler = (await import('../../../server/api/cart/index.get'))
        .default;
      const result = await handler(mockEvent);

      expect(result).toBeNull();
      expect(mockCartGet).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/cart', () => {
    it('creates cart via SDK and returns result', async () => {
      mockCartCreate.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/index.post'))
        .default;
      const result = await handler(mockEvent);

      expect(mockCartCreate).toHaveBeenCalledWith(undefined);
      expect(result).toEqual(mockCart);
    });

    it("notes the new cart as the signed-in buyer's", async () => {
      sessionToken.mockReturnValue('buyer-token');
      mockCartCreate.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/index.post'))
        .default;
      await handler(mockEvent);

      expect(rememberCart).toHaveBeenCalledWith(
        mockEvent,
        'buyer-token',
        'cart-123',
      );
      sessionToken.mockReturnValue(undefined);
    });

    it('notes nothing it can tie to a buyer for a visitor signed out', async () => {
      mockCartCreate.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/index.post'))
        .default;
      await handler(mockEvent);

      expect(rememberCart).toHaveBeenCalledWith(
        mockEvent,
        undefined,
        'cart-123',
      );
    });
  });

  describe('POST /api/cart/items', () => {
    it('adds item via SDK with cartId, skuId, and quantity', async () => {
      const readBodyMock = vi.mocked(readValidatedBody);
      readBodyMock.mockImplementation(async (_event, parse) => {
        return (parse as AnyFn)({
          cartId: 'cart-123',
          skuId: 456,
          quantity: 2,
        });
      });
      mockCartAddItem.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/items.post'))
        .default;
      const result = await handler(mockEvent);

      expect(mockCartAddItem).toHaveBeenCalledWith(
        'cart-123',
        {
          skuId: 456,
          quantity: 2,
        },
        undefined,
      );
      expect(result).toEqual(mockCart);
    });

    it('throws on invalid body (missing skuId)', async () => {
      const readBodyMock = vi.mocked(readValidatedBody);
      readBodyMock.mockImplementation(async (_event, parse) => {
        return (parse as AnyFn)({ cartId: 'cart-123', quantity: 2 });
      });

      const handler = (await import('../../../server/api/cart/items.post'))
        .default;

      await expect(handler(mockEvent)).rejects.toThrow();
    });
  });

  describe('PUT /api/cart/items', () => {
    it('updates item via SDK with cartId, itemId, and quantity', async () => {
      const readBodyMock = vi.mocked(readValidatedBody);
      readBodyMock.mockImplementation(async (_event, parse) => {
        return (parse as AnyFn)({
          cartId: 'cart-123',
          itemId: 'item-789',
          quantity: 5,
        });
      });
      mockCartUpdateItem.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/items.put'))
        .default;
      const result = await handler(mockEvent);

      expect(mockCartUpdateItem).toHaveBeenCalledWith(
        'cart-123',
        {
          id: 'item-789',
          quantity: 5,
        },
        undefined,
      );
      expect(result).toEqual(mockCart);
    });

    it('throws on invalid body (missing itemId)', async () => {
      const readBodyMock = vi.mocked(readValidatedBody);
      readBodyMock.mockImplementation(async (_event, parse) => {
        return (parse as AnyFn)({ cartId: 'cart-123', quantity: 3 });
      });

      const handler = (await import('../../../server/api/cart/items.put'))
        .default;

      await expect(handler(mockEvent)).rejects.toThrow();
    });
  });

  describe('DELETE /api/cart/items', () => {
    it('deletes item via SDK with cartId and itemId', async () => {
      const getQueryMock = vi.mocked(getQuery);
      getQueryMock.mockReturnValue({ cartId: 'cart-123', itemId: 'item-789' });
      mockCartDeleteItem.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/items.delete'))
        .default;
      const result = await handler(mockEvent);

      expect(mockCartDeleteItem).toHaveBeenCalledWith(
        'cart-123',
        'item-789',
        undefined,
      );
      expect(result).toEqual(mockCart);
    });

    it('throws on invalid query (missing itemId)', async () => {
      const getQueryMock = vi.mocked(getQuery);
      getQueryMock.mockReturnValue({ cartId: 'cart-123' });

      const handler = (await import('../../../server/api/cart/items.delete'))
        .default;

      await expect(handler(mockEvent)).rejects.toThrow();
    });
  });

  describe('POST /api/cart/promo', () => {
    it('applies promo code via SDK', async () => {
      const readBodyMock = vi.mocked(readValidatedBody);
      readBodyMock.mockImplementation(async (_event, parse) => {
        return (parse as AnyFn)({
          cartId: 'cart-123',
          promoCode: 'SAVE10',
        });
      });
      mockCartSetPromotionCode.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/promo.post'))
        .default;
      const result = await handler(mockEvent);

      expect(mockCartSetPromotionCode).toHaveBeenCalledWith(
        'cart-123',
        'SAVE10',
        undefined,
      );
      expect(result).toEqual(mockCart);
    });

    it('refuses with RATE_LIMITED once the attempts are spent', async () => {
      const { promoCodeRateLimiter } =
        await import('../../../server/utils/rate-limiter');
      vi.mocked(promoCodeRateLimiter.check).mockResolvedValueOnce({
        allowed: false,
        remaining: 0,
        resetTime: 0,
      });

      const handler = (await import('../../../server/api/cart/promo.post'))
        .default;

      await expect(handler(mockEvent)).rejects.toThrow(
        'Too many promo code attempts',
      );
      expect(createAppError).toHaveBeenCalledWith(
        'RATE_LIMITED',
        'Too many promo code attempts',
      );
      expect(readValidatedBody).not.toHaveBeenCalled();
      expect(mockCartSetPromotionCode).not.toHaveBeenCalled();
    });

    it('throws on invalid body (missing promoCode)', async () => {
      const readBodyMock = vi.mocked(readValidatedBody);
      readBodyMock.mockImplementation(async (_event, parse) => {
        return (parse as AnyFn)({ cartId: 'cart-123' });
      });

      const handler = (await import('../../../server/api/cart/promo.post'))
        .default;

      await expect(handler(mockEvent)).rejects.toThrow();
    });
  });

  describe('DELETE /api/cart/promo', () => {
    it('removes promo code via SDK', async () => {
      const getQueryMock = vi.mocked(getQuery);
      getQueryMock.mockReturnValue({ cartId: 'cart-123' });
      mockCartRemovePromotionCode.mockResolvedValue(mockCart);

      const handler = (await import('../../../server/api/cart/promo.delete'))
        .default;
      const result = await handler(mockEvent);

      expect(mockCartRemovePromotionCode).toHaveBeenCalledWith(
        'cart-123',
        undefined,
      );
      expect(result).toEqual(mockCart);
    });

    it('throws on invalid query (missing cartId)', async () => {
      const getQueryMock = vi.mocked(getQuery);
      getQueryMock.mockReturnValue({});

      const handler = (await import('../../../server/api/cart/promo.delete'))
        .default;

      await expect(handler(mockEvent)).rejects.toThrow();
    });
  });

  describe('copyCart service helper', () => {
    it('re-adds guest cart items into a fresh authenticated cart so pricelist prices are applied', async () => {
      const guestCart = {
        id: 'guest-cart-123',
        items: [
          { skuId: 1075, quantity: 2 },
          { skuId: 2200, quantity: 1, groupKey: 'pkg-1' },
        ],
      };
      const authedCart = { id: 'authed-cart-789', items: [] };
      const finalCart = {
        id: 'authed-cart-789',
        items: [
          { skuId: 1075, quantity: 2, unitPrice: { sellingPriceIncVat: 62.5 } },
          { skuId: 2200, quantity: 1, unitPrice: { sellingPriceIncVat: 35 } },
        ],
      };
      mockCartGet
        .mockResolvedValueOnce(guestCart)
        .mockResolvedValueOnce(finalCart);
      mockCartCreate.mockResolvedValue(authedCart);
      mockCartAddItem.mockResolvedValue(authedCart);

      const { copyCart } = await import('../../../server/services/cart');
      const result = await copyCart(
        'guest-cart-123',
        mockEvent,
        'user-token-abc',
      );

      expect(mockCartCreate).toHaveBeenCalledWith(
        expect.objectContaining({ userToken: 'user-token-abc' }),
      );
      expect(mockCartAddItem).toHaveBeenCalledTimes(2);
      expect(mockCartAddItem).toHaveBeenNthCalledWith(
        1,
        'authed-cart-789',
        { skuId: 1075, quantity: 2 },
        expect.objectContaining({ userToken: 'user-token-abc' }),
      );
      expect(mockCartAddItem).toHaveBeenNthCalledWith(
        2,
        'authed-cart-789',
        { skuId: 2200, quantity: 1, groupKey: 'pkg-1' },
        expect.objectContaining({ userToken: 'user-token-abc' }),
      );
      expect(result).toEqual(finalCart);
    });

    it('tolerates an item that fails to re-add and continues with the rest', async () => {
      const guestCart = {
        id: 'guest-cart-123',
        items: [
          { skuId: 1075, quantity: 1 },
          { skuId: 9999, quantity: 1 },
        ],
      };
      const authedCart = { id: 'authed-cart-789', items: [] };
      const finalCart = { id: 'authed-cart-789', items: [{ skuId: 1075 }] };
      mockCartGet
        .mockResolvedValueOnce(guestCart)
        .mockResolvedValueOnce(finalCart);
      mockCartCreate.mockResolvedValue(authedCart);
      mockCartAddItem
        .mockResolvedValueOnce(authedCart)
        .mockRejectedValueOnce(new Error('SKU unavailable'));

      const { copyCart } = await import('../../../server/services/cart');
      const result = await copyCart(
        'guest-cart-123',
        mockEvent,
        'user-token-abc',
      );

      expect(mockCartAddItem).toHaveBeenCalledTimes(2);
      expect(result).toEqual(finalCart);
    });

    it('throws when the guest cart cannot be read', async () => {
      mockCartGet.mockRejectedValueOnce(new Error('Failed to read cart'));

      const { copyCart } = await import('../../../server/services/cart');
      await expect(
        copyCart('missing-cart', mockEvent, 'user-token-abc'),
      ).rejects.toThrow('Failed to read cart');
    });
  });

  describe('catalog mode guard', () => {
    const catalogModeEvent = {
      context: {
        tenant: {
          hostname: 'test.example.com',
          tenantId: 'test-tenant',
          config: { mode: 'catalog' },
        },
      },
      node: { req: { headers: {} } },
    } as unknown as import('h3').H3Event;

    it('POST /api/cart returns 403 in catalog mode', async () => {
      const handler = (await import('../../../server/api/cart/index.post'))
        .default;
      await expect(handler(catalogModeEvent)).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    it('POST /api/cart/items returns 403 in catalog mode', async () => {
      const readBodyMock = vi.mocked(readValidatedBody);
      readBodyMock.mockImplementation(async (_event, parse) => {
        return (parse as (...args: unknown[]) => unknown)({
          cartId: 'cart-123',
          skuId: 456,
          quantity: 1,
        });
      });
      const handler = (await import('../../../server/api/cart/items.post'))
        .default;
      await expect(handler(catalogModeEvent)).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    // A cart left over from before the switch to catalogue mode cannot be
    // edited either; the refusal comes before the request is read.
    it.each([
      [
        'PUT /api/cart/items',
        () => import('../../../server/api/cart/items.put'),
      ],
      [
        'DELETE /api/cart/items',
        () => import('../../../server/api/cart/items.delete'),
      ],
      [
        'POST /api/cart/promo',
        () => import('../../../server/api/cart/promo.post'),
      ],
      [
        'DELETE /api/cart/promo',
        () => import('../../../server/api/cart/promo.delete'),
      ],
    ])('%s returns 403 in catalog mode', async (_route, load) => {
      const handler = (await load()).default;
      await expect(handler(catalogModeEvent)).rejects.toMatchObject({
        statusCode: 403,
        message: 'Not available in catalogue mode',
      });
      expect(readValidatedBody).not.toHaveBeenCalled();
      expect(getValidatedQuery).not.toHaveBeenCalled();
      expect(mockCartUpdateItem).not.toHaveBeenCalled();
      expect(mockCartDeleteItem).not.toHaveBeenCalled();
      expect(mockCartSetPromotionCode).not.toHaveBeenCalled();
      expect(mockCartRemovePromotionCode).not.toHaveBeenCalled();
    });

    it('POST /api/cart/promo spends no rate-limit attempt in catalog mode', async () => {
      const { promoCodeRateLimiter } =
        await import('../../../server/utils/rate-limiter');
      const handler = (await import('../../../server/api/cart/promo.post'))
        .default;
      await expect(handler(catalogModeEvent)).rejects.toMatchObject({
        statusCode: 403,
      });
      expect(promoCodeRateLimiter.check).not.toHaveBeenCalled();
    });
  });
});
