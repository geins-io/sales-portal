import { describe, it, expect, vi, beforeEach } from 'vitest';
import { reactive, ref, type Ref } from 'vue';
import { flushPromises } from '@vue/test-utils';
import {
  connectCartWatch,
  type CartWatchStore,
} from '../../app/plugins/cart-watch.client';

let cart: CartWatchStore;
let messages: Ref<unknown>;
let visibility: Ref<DocumentVisibilityState>;
let placingOrder: Ref<boolean>;
let pageShow: (persisted: boolean) => void;
let fetchCart: ReturnType<typeof vi.fn<() => Promise<'dropped' | undefined>>>;
const post = vi.fn();

function connect() {
  connectCartWatch({
    cart,
    pageIdentity: () => 'p.c',
    placingOrder: () => placingOrder.value,
    messages,
    post,
    visibility,
    onPageShow: (listener) => {
      pageShow = listener;
    },
  });
}

/** What another tab on this identity posts after it changed the cart. */
async function otherTabChanged(cartId: string | null) {
  messages.value = { identity: 'p.c', cartId };
  await flushPromises();
}

beforeEach(() => {
  fetchCart = vi.fn().mockResolvedValue(undefined);
  cart = reactive({
    cartId: 'cart-1' as string | null | undefined,
    isLoading: false,
    isUpdatingLines: false,
    fetchCart,
    announceTo: vi.fn(),
    endedElsewhere: vi.fn(),
  });
  messages = ref<unknown>(undefined);
  visibility = ref<DocumentVisibilityState>('visible');
  placingOrder = ref(false);
  post.mockReset();
  connect();
});

describe('cart watch plugin', () => {
  it("posts this tab's changes with its identity", () => {
    const [[announce]] = vi.mocked(cart.announceTo).mock.calls as [
      [(cartId: string | null) => void],
    ];

    announce('cart-1');

    expect(post).toHaveBeenCalledWith({ identity: 'p.c', cartId: 'cart-1' });
  });

  it('reads the cart once when another tab changed it', async () => {
    await otherTabChanged('cart-1');

    expect(fetchCart).toHaveBeenCalledOnce();
  });

  it('reads a cart another tab made once its own cart id has followed', async () => {
    await otherTabChanged('cart-2');
    expect(fetchCart).not.toHaveBeenCalled();

    cart.cartId = 'cart-2';
    await flushPromises();

    expect(fetchCart).toHaveBeenCalledOnce();
  });

  it('reads when the tab comes into view, not while hidden', async () => {
    visibility.value = 'hidden';
    await otherTabChanged('cart-1');
    expect(fetchCart).not.toHaveBeenCalled();

    visibility.value = 'visible';
    await flushPromises();

    expect(fetchCart).toHaveBeenCalledOnce();
  });

  it.each<[string, () => void, () => void]>([
    [
      'its own change is on its way',
      () => (cart.isLoading = true),
      () => (cart.isLoading = false),
    ],
    [
      'a configured quantity waits to be sent',
      () => (cart.isUpdatingLines = true),
      () => (cart.isUpdatingLines = false),
    ],
    [
      'it is placing an order',
      () => (placingOrder.value = true),
      () => (placingOrder.value = false),
    ],
  ])('reads once %s no longer, not before', async (_while, start, end) => {
    start();
    await otherTabChanged('cart-1');
    expect(fetchCart).not.toHaveBeenCalled();

    end();
    await flushPromises();

    expect(fetchCart).toHaveBeenCalledOnce();
  });

  it('tells the cart store when another tab ended the cart', async () => {
    await otherTabChanged(null);

    expect(cart.endedElsewhere).toHaveBeenCalledWith(true);
    expect(fetchCart).not.toHaveBeenCalled();
  });

  it('reads once when the page comes back from the back-forward cache', async () => {
    pageShow(true);
    await flushPromises();

    expect(fetchCart).toHaveBeenCalledOnce();
  });
});
