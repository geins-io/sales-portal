import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

const mockCartIdRef = ref<string | null | undefined>(null);
vi.mock('#app/composables/cookie', () => ({
  useCookie: vi.fn(() => mockCartIdRef),
}));

const mockFetch = vi.fn();
vi.stubGlobal('$fetch', mockFetch);
vi.mock('~/utils/internal-fetch', () => ({
  internalFetch: (...args: unknown[]) => mockFetch(...args),
}));

const { useCartStore } = await import('../../../app/stores/cart');

type CartStore = ReturnType<typeof useCartStore>;

function cartOf(id: string, quantity = 1) {
  return {
    id,
    items: [{ id: 'item-1', skuId: 100, quantity }],
    completed: false,
    appliedCampaigns: [],
  };
}

function refused(code: string) {
  return Object.assign(new Error(code), { data: { data: { code } } });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

let announced: Mock<(cartId: string | null) => void>;

function storeOn(cartId: string | null = 'cart-1'): CartStore {
  mockCartIdRef.value = cartId;
  const store = useCartStore();
  store.announceTo(announced);
  if (cartId) store.cart = cartOf(cartId) as never;
  return store;
}

beforeEach(() => {
  setActivePinia(createPinia());
  mockCartIdRef.value = null;
  mockFetch.mockReset();
  announced = vi.fn();
});

describe('the cart store, announcing a change to other tabs', () => {
  it.each<[string, (store: CartStore) => Promise<unknown>]>([
    ['an add', (store) => store.addItem(100, 1)],
    ['a quantity change', (store) => store.updateQuantity('item-1', 3)],
    ['a removal', (store) => store.updateQuantity('item-1', 0)],
    ['a promo code', (store) => store.applyPromoCode('SAVE')],
    ['removing the promo code', (store) => store.removePromoCode()],
  ])('announces the cart once after %s', async (_change, change) => {
    const store = storeOn('cart-1');
    mockFetch.mockResolvedValue(cartOf('cart-1', 3));

    await change(store);

    expect(announced.mock.calls).toEqual([['cart-1']]);
  });

  it('announces the new cart after an add that made it', async () => {
    const store = storeOn(null);
    mockFetch
      .mockResolvedValueOnce(cartOf('cart-new')) // POST /api/cart
      .mockResolvedValueOnce(cartOf('cart-new')); // POST the line

    await store.addItem(100, 1);

    expect(announced.mock.calls).toEqual([['cart-new']]);
  });

  it.each<[string, unknown[]]>([
    ['with the cart in its answer', [{ cart: cartOf('cart-1'), itemId: 'i' }]],
    ['without one, read back', [{ cart: null, itemId: 'i' }, cartOf('cart-1')]],
  ])('announces a configured add once, %s', async (_how, answers) => {
    const store = storeOn('cart-1');
    for (const answer of answers) mockFetch.mockResolvedValueOnce(answer);

    await store.addConfiguredItem('committed-1', 100, 1);

    expect(announced.mock.calls).toEqual([['cart-1']]);
  });

  it.each<[string, unknown[]]>([
    ['with the cart in its answer', [{ cart: cartOf('cart-1'), itemId: 'i' }]],
    ['without one, read back', [{ cart: null, itemId: 'i' }, cartOf('cart-1')]],
  ])('announces a configured swap once, %s', async (_how, answers) => {
    const store = storeOn('cart-1');
    for (const answer of answers) mockFetch.mockResolvedValueOnce(answer);

    await store.replaceConfiguredItem('committed-2', {
      cartId: 'cart-1',
      itemId: 'item-1',
    });

    expect(announced.mock.calls).toEqual([['cart-1']]);
  });

  it('announces the cart id the tab has when the change ends, not the one it started on', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockImplementationOnce(async () => {
      mockCartIdRef.value = 'cart-2';
      return { cart: cartOf('cart-1'), itemId: 'i' };
    });

    await store.addConfiguredItem('committed-1', 100, 1);

    expect(announced.mock.calls).toEqual([['cart-2']]);
  });

  it('announces a bulk add once, not once per line', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockResolvedValue(cartOf('cart-1'));

    await store.addItems(
      [
        { skuId: 1, quantity: 1 },
        { skuId: 2, quantity: 1 },
        { skuId: 3, quantity: 1 },
      ],
      0,
    );

    expect(announced.mock.calls).toEqual([['cart-1']]);
  });

  it('announces a bulk add when only some of its lines went in', async () => {
    const store = storeOn('cart-1');
    mockFetch
      .mockRejectedValueOnce(new Error('502'))
      .mockResolvedValueOnce(cartOf('cart-1'));

    await store.addItems(
      [
        { skuId: 1, quantity: 1 },
        { skuId: 2, quantity: 1 },
      ],
      0,
    );

    expect(announced.mock.calls).toEqual([['cart-1']]);
  });

  it('announces nothing for a bulk add where no line went in', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockRejectedValue(new Error('502'));

    await store.addItems([{ skuId: 1, quantity: 1 }], 0);

    expect(announced).not.toHaveBeenCalled();
  });

  it.each<[string, (store: CartStore) => Promise<unknown>]>([
    ['an add', (store) => store.addItem(100, 1)],
    ['a quantity change', (store) => store.updateQuantity('item-1', 3)],
    ['a removal', (store) => store.updateQuantity('item-1', 0)],
    ['a promo code', (store) => store.applyPromoCode('SAVE')],
    ['removing the promo code', (store) => store.removePromoCode()],
    [
      'a configured add',
      (store) => store.addConfiguredItem('c', 100, 1).catch(() => null),
    ],
    [
      'a configured swap',
      (store) =>
        store
          .replaceConfiguredItem('c', { cartId: 'cart-1', itemId: 'item-1' })
          .catch(() => null),
    ],
    ['a quote request', (store) => store.requestQuote('Cart')],
  ])('announces nothing after %s that failed', async (_change, change) => {
    const store = storeOn('cart-1');
    mockFetch.mockRejectedValue(new Error('502'));

    await change(store);

    expect(announced).not.toHaveBeenCalled();
  });

  it('announces nothing when Geins refused the cart: the id goes, and other tabs follow it', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockRejectedValueOnce(refused('CART_NOT_OWN'));

    await store.updateQuantity('item-1', 0);

    expect(mockCartIdRef.value).toBeNull();
    expect(announced).not.toHaveBeenCalled();
  });

  it('announces nothing when an add turns into the sign-in prompt', async () => {
    const store = storeOn('cart-1');
    store.needsSignIn = true;

    await store.addItem(100, 1);
    await store.addItems([{ skuId: 1, quantity: 1 }], 0);

    expect(mockFetch).not.toHaveBeenCalled();
    expect(announced).not.toHaveBeenCalled();
  });

  it('announces nothing after a read', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockResolvedValueOnce(cartOf('cart-1', 2));

    await store.fetchCart();

    expect(announced).not.toHaveBeenCalled();
  });

  it('announces an ended cart after a quote request', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockResolvedValueOnce({ quote: { id: 'quote-1' } });

    await store.requestQuote('Cart');

    expect(announced.mock.calls).toEqual([[null]]);
  });

  it('ends the cart for an order, and announces it ended', () => {
    const store = storeOn('cart-1');

    store.endCart();

    expect(store.cart).toBeNull();
    expect(mockCartIdRef.value).toBeNull();
    expect(announced.mock.calls).toEqual([[null]]);
  });

  it('announces nothing when no tab listens', async () => {
    mockCartIdRef.value = 'cart-1';
    const store = useCartStore();
    mockFetch.mockResolvedValueOnce(cartOf('cart-1'));

    await expect(store.addItem(100, 1)).resolves.toBeUndefined();
    expect(() => store.endCart()).not.toThrow();
  });
});

describe('the cart store, a cart another tab ended', () => {
  it('is not marked ended to begin with', () => {
    expect(storeOn('cart-1').cartEndedElsewhere).toBe(false);
  });

  it('is marked ended when another tab says so, and keeps the mark when its id empties', () => {
    const store = storeOn('cart-1');

    store.endedElsewhere(true);
    mockCartIdRef.value = null;

    expect(store.cartEndedElsewhere).toBe(true);
  });

  it('loses the mark once the tab has a cart again', () => {
    const store = storeOn('cart-1');
    store.endedElsewhere(true);
    mockCartIdRef.value = null;

    mockCartIdRef.value = 'cart-2';

    expect(store.cartEndedElsewhere).toBe(false);
  });

  it('loses the mark when another tab then names a cart', () => {
    const store = storeOn('cart-1');
    store.endedElsewhere(true);

    store.endedElsewhere(false);

    expect(store.cartEndedElsewhere).toBe(false);
  });

  it('announces nothing for it', () => {
    storeOn('cart-1').endedElsewhere(true);

    expect(announced).not.toHaveBeenCalled();
  });
});

describe('the cart store, when its cart id empties', () => {
  it.each([null, undefined])(
    'lets the cart go when the id becomes %s',
    (empty) => {
      const store = storeOn('cart-1');

      mockCartIdRef.value = empty;

      expect(store.cart).toBeNull();
    },
  );

  it('lets the cart go when a read finds it completed', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockResolvedValueOnce({ ...cartOf('cart-1'), completed: true });

    await store.fetchCart();

    expect(store.cart).toBeNull();
    expect(mockCartIdRef.value).toBeNull();
  });

  it('keeps the lines it shows when the id moves to another cart, until that one is read', () => {
    const store = storeOn('cart-1');

    mockCartIdRef.value = 'cart-2';

    expect(store.cart).toEqual(cartOf('cart-1'));
  });
});

describe('the cart store, a read and a write in flight together', () => {
  /** Every change, with the answer that makes it succeed. */
  const changes: [string, (store: CartStore) => Promise<unknown>, unknown][] = [
    ['an add', (store) => store.addItem(100, 1), cartOf('cart-1', 3)],
    [
      'a bulk add',
      (store) => store.addItems([{ skuId: 1, quantity: 1 }], 0),
      cartOf('cart-1', 3),
    ],
    [
      'a quantity change',
      (store) => store.updateQuantity('item-1', 3),
      cartOf('cart-1', 3),
    ],
    [
      'a removal',
      (store) => store.updateQuantity('item-1', 0),
      cartOf('cart-1', 3),
    ],
    [
      'a promo code',
      (store) => store.applyPromoCode('SAVE'),
      cartOf('cart-1', 3),
    ],
    [
      'removing the promo code',
      (store) => store.removePromoCode(),
      cartOf('cart-1', 3),
    ],
    [
      'a configured add',
      (store) => store.addConfiguredItem('c', 100, 1),
      { cart: cartOf('cart-1', 3), itemId: 'i' },
    ],
    [
      'a configured swap',
      (store) =>
        store.replaceConfiguredItem('c', {
          cartId: 'cart-1',
          itemId: 'item-1',
        }),
      { cart: cartOf('cart-1', 3), itemId: 'i' },
    ],
    [
      'a quote request',
      (store) => store.requestQuote('Cart'),
      { quote: { id: 'quote-1' } },
    ],
  ];

  it.each(changes)('drops a read %s overtook', async (_change, change, ok) => {
    const store = storeOn('cart-1');
    const read = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => read.promise)
      .mockResolvedValueOnce(ok);

    const reading = store.fetchCart();
    await change(store);
    read.resolve(cartOf('cart-1', 2));

    await expect(reading).resolves.toBe('dropped');
  });

  it.each(changes)(
    'is loading while %s is on its way, and not after',
    async (_change, change, ok) => {
      const store = storeOn('cart-1');
      const write = deferred<unknown>();
      mockFetch.mockImplementationOnce(() => write.promise);

      const changing = change(store);
      expect(store.isLoading).toBe(true);

      write.resolve(ok);
      await changing;
      expect(store.isLoading).toBe(false);
    },
  );

  it("drops a read a write overtook, keeps the write's answer, and says the read was dropped", async () => {
    const store = storeOn('cart-1');
    const read = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => read.promise) // GET /api/cart
      .mockResolvedValueOnce(cartOf('cart-1', 3)); // PUT the quantity

    const reading = store.fetchCart();
    await store.updateQuantity('item-1', 3);
    read.resolve(cartOf('cart-1', 2));

    await expect(reading).resolves.toBe('dropped');
    expect(store.cart).toEqual(cartOf('cart-1', 3));
  });

  it('says a read was dropped even when the write that overtook it failed', async () => {
    const store = storeOn('cart-1');
    const read = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => read.promise)
      .mockRejectedValueOnce(new Error('502'));

    const reading = store.fetchCart();
    await store.updateQuantity('item-1', 3);
    read.resolve(cartOf('cart-1', 2));

    await expect(reading).resolves.toBe('dropped');
    expect(store.cart).toEqual(cartOf('cart-1'));
  });

  it('keeps the cart id when a read a write overtook answers it completed', async () => {
    const store = storeOn('cart-1');
    const read = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => read.promise)
      .mockResolvedValueOnce(cartOf('cart-1', 3));

    const reading = store.fetchCart();
    await store.updateQuantity('item-1', 3);
    read.resolve({ ...cartOf('cart-1'), completed: true });
    await reading;

    expect(mockCartIdRef.value).toBe('cart-1');
    expect(store.cart).toEqual(cartOf('cart-1', 3));
  });

  it('keeps the cart id when a read a write overtook is refused', async () => {
    const store = storeOn('cart-1');
    const read = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => read.promise)
      .mockResolvedValueOnce(cartOf('cart-1', 3));

    const reading = store.fetchCart();
    await store.updateQuantity('item-1', 3);
    read.reject(refused('CART_NOT_OWN'));

    await expect(reading).resolves.toBe('dropped');

    expect(mockCartIdRef.value).toBe('cart-1');
    expect(store.loadFailed).toBe(false);
    expect(store.needsSignIn).toBe(false);
  });

  it('keeps a read no write overtook', async () => {
    const store = storeOn('cart-1');
    mockFetch.mockResolvedValueOnce(cartOf('cart-1', 2));

    await expect(store.fetchCart()).resolves.toBeUndefined();
    expect(store.cart).toEqual(cartOf('cart-1', 2));
  });

  it('keeps a read that started while a write was already on its way', async () => {
    const store = storeOn('cart-1');
    const write = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => write.promise) // PUT
      .mockResolvedValueOnce(cartOf('cart-1', 2)); // GET

    const writing = store.updateQuantity('item-1', 3);
    await expect(store.fetchCart()).resolves.toBeUndefined();
    expect(store.cart).toEqual(cartOf('cart-1', 2));

    write.resolve(cartOf('cart-1', 3));
    await writing;
  });

  it('stays loading when a read ends while a write is still on its way', async () => {
    const store = storeOn('cart-1');
    const write = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => write.promise)
      .mockResolvedValueOnce(cartOf('cart-1', 2));

    const writing = store.updateQuantity('item-1', 3);
    await store.fetchCart();

    expect(store.isLoading).toBe(true);

    write.resolve(cartOf('cart-1', 3));
    await writing;

    expect(store.isLoading).toBe(false);
  });

  it('stays loading when a write ends while a read is still on its way', async () => {
    const store = storeOn('cart-1');
    const read = deferred<unknown>();
    mockFetch
      .mockImplementationOnce(() => read.promise)
      .mockResolvedValueOnce(cartOf('cart-1', 3));

    const reading = store.fetchCart();
    await store.updateQuantity('item-1', 3);

    expect(store.isLoading).toBe(true);

    read.resolve(cartOf('cart-1', 2));
    await reading;

    expect(store.isLoading).toBe(false);
  });
});
