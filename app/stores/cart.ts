import { defineStore } from 'pinia';
import { useDebounceFn } from '@vueuse/core';
import type { CartType } from '#shared/types/commerce';
import type { Quote } from '#shared/types/quote';
import { filterVisibleCampaigns } from '#shared/types/commerce';
import { COOKIE_NAMES } from '#shared/constants/storage';
import { internalFetch } from '~/utils/internal-fetch';

/** The portal's own error code on a failed call to an `/api` route. */
function errorCodeOf(failure: unknown): unknown {
  return (failure as { data?: { data?: { code?: unknown } } } | null)?.data
    ?.data?.code;
}

/**
 * How long a configured line waits for the buyer to stop changing its quantity.
 * Each change is a reopen and a commit upstream, seconds long, so a run of
 * clicks is sent as one.
 */
export const CONFIGURED_QUANTITY_SETTLE_MS = 700;

/** A read's answer was dropped: a change of this tab's own started after it. */
export type CartRead = 'dropped' | undefined;

export const useCartStore = defineStore('cart', () => {
  const cartId = useCookie<string | null>(COOKIE_NAMES.CART_ID, {
    maxAge: 60 * 60 * 24 * 30,
    path: '/',
  });
  const cart = ref<CartType | null>(null);
  const isOpen = ref(false);
  const isLoading = ref(false);
  const error = ref<string | null>(null);
  /**
   * How many configurable products the last bulk add left out, for the note
   * above the cart's lines. It holds until the next add or another cart, not
   * through quantity changes: the buyer reads the cart while adjusting it.
   */
  const skippedConfigurable = ref(0);
  /** The same for products in several SKUs, which a bulk add cannot choose between. */
  const skippedMultiSku = ref(0);
  /**
   * The cart is there but answers only to the buyer signed in, so it is kept
   * by id and the cart asks for sign-in in place of its lines. Set by the
   * read's answer alone.
   */
  const needsSignIn = ref(false);
  /**
   * The last read of this cart failed. The id is kept: the lines are still in
   * Geins, and a new cart would orphan them.
   */
  const loadFailed = ref(false);
  /** Why the last "cart to quote request" failed, as a locale key. */
  const quoteRequestError = ref<string | null>(null);
  /**
   * The last cart message from another tab on this identity said the cart
   * ended (an order, a quote request). An id that empties without one is an
   * identity change, which is not the cart's to answer.
   */
  const cartEndedElsewhere = ref(false);
  watch(
    cartId,
    (id) => {
      skippedConfigurable.value = 0;
      skippedMultiSku.value = 0;
      needsSignIn.value = false;
      loadFailed.value = false;
      // However the cart ended: a read, a refusal, or another tab's cookie.
      if (!id) cart.value = null;
      else cartEndedElsewhere.value = false;
    },
    { flush: 'sync' },
  );

  /** Tells the page's other tabs the cart changed; set by the cart-watch plugin. */
  let announcer: ((cartId: string | null) => void) | null = null;
  function announceTo(post: ((cartId: string | null) => void) | null) {
    announcer = post;
  }
  /** After a change: the id as it is now, which may have moved meanwhile. */
  function announce() {
    announcer?.(cartId.value || null);
  }

  /** Changes started, so a read can tell one began after it did. */
  let writes = 0;
  /** Calls in flight; `isLoading` holds until the last one ends. */
  let inFlight = 0;
  function started() {
    inFlight += 1;
    isLoading.value = true;
  }
  function ended() {
    inFlight -= 1;
    isLoading.value = inFlight > 0;
  }
  function startedWrite() {
    writes += 1;
    started();
  }

  /** A configured line's quantity the buyer chose, until its change answers. */
  const pendingQuantities = ref(new Map<string, number>());
  /** Configured lines whose change is on its way; their controls hold. */
  const updatingItems = ref(new Set<string>());
  /** Lines whose last quantity change failed and left them as they were. */
  const quantityFailed = ref(new Set<string>());
  const isUpdatingLines = computed(
    () => pendingQuantities.value.size > 0 || updatingItems.value.size > 0,
  );

  const itemCount = computed(
    () =>
      cart.value?.items?.reduce((sum, item) => sum + (item.quantity ?? 1), 0) ??
      0,
  );
  const isEmpty = computed(() => itemCount.value === 0);

  const discountAmount = computed(
    () => cart.value?.summary?.fixedAmountDiscountIncVat ?? 0,
  );

  /** A cart the server just answered: whatever failed before, it is current now. */
  function answered(next: CartType) {
    cart.value = next;
    loadFailed.value = false;
  }

  /**
   * Geins refused the cart: another buyer owns it. It is gone for this buyer,
   * like a completed cart, so the id goes and the next add makes a new one.
   */
  function droppedRefused(failure: unknown): boolean {
    if (errorCodeOf(failure) !== 'CART_NOT_OWN') return false;
    cart.value = null;
    cartId.value = null;
    return true;
  }

  const visibleCartCampaigns = computed(() =>
    filterVisibleCampaigns(cart.value?.appliedCampaigns ?? []),
  );

  async function fetchCart(): Promise<CartRead> {
    if (!cartId.value) return;
    const writesBefore = writes;
    started();
    error.value = null;
    try {
      const answer = await internalFetch<CartType>('/api/cart', {
        query: { cartId: cartId.value },
      });
      if (writes !== writesBefore) return 'dropped';
      needsSignIn.value = false;
      // Geins answers any id with a cart, so only a completed one is gone.
      if (answer.completed) {
        cart.value = null;
        cartId.value = null;
        return;
      }
      answered(answer);
    } catch (failure) {
      if (writes !== writesBefore) return 'dropped';
      if (errorCodeOf(failure) === 'CART_LOGIN_REQUIRED') {
        cart.value = null;
        needsSignIn.value = true;
        return;
      }
      if (droppedRefused(failure)) return;
      loadFailed.value = true;
    } finally {
      ended();
    }
  }

  async function ensuredCartId(): Promise<string> {
    if (!cartId.value) {
      cartId.value = (
        await $fetch<CartType>('/api/cart', { method: 'POST' })
      ).id;
    }
    return cartId.value;
  }

  /** Runs `add`, and once more on a new cart when Geins refused this one. */
  async function onOwnCart<T>(add: () => Promise<T>): Promise<T> {
    try {
      return await add();
    } catch (failure) {
      if (!droppedRefused(failure)) throw failure;
      return await add();
    }
  }

  /** An add that does not announce, so a bulk add announces once. Answers whether it went in. */
  async function add(skuId: number, quantity: number): Promise<boolean> {
    skippedConfigurable.value = 0;
    skippedMultiSku.value = 0;
    // An add would be refused too, and a new cart would orphan this one.
    if (needsSignIn.value) {
      isOpen.value = true;
      return false;
    }
    startedWrite();
    error.value = null;
    try {
      await onOwnCart(async () => {
        const id = await ensuredCartId();
        answered(
          await $fetch<CartType>('/api/cart/items', {
            method: 'POST',
            body: { cartId: id, skuId, quantity },
          }),
        );
      });
      isOpen.value = true;
      return true;
    } catch (failure) {
      droppedRefused(failure);
      error.value = 'Failed to add item';
      return false;
    } finally {
      ended();
    }
  }

  async function addItem(skuId: number, quantity: number) {
    if (await add(skuId, quantity)) announce();
  }

  /**
   * A committed configuration as a cart line, answering the line it landed on.
   * Unlike `addItem` it throws: the configurator says at its own action why the
   * add failed, and offers a retry.
   */
  async function addConfiguredItem(
    committedConfigurationId: string,
    skuId: number,
    quantity: number,
  ): Promise<{ cartId: string; itemId: string } | null> {
    skippedConfigurable.value = 0;
    skippedMultiSku.value = 0;
    if (needsSignIn.value) {
      isOpen.value = true;
      throw new Error('The cart needs the buyer signed in');
    }
    startedWrite();
    try {
      const { id, answer } = await onOwnCart(async () => {
        const id = await ensuredCartId();
        const answer = await $fetch<{
          cart: CartType | null;
          itemId: string | null;
        }>(`/api/configurations/${committedConfigurationId}/cart`, {
          method: 'POST',
          body: { cartId: id, skuId, quantity },
        });
        return { id, answer };
      });
      // The line is in even when the route could not read the cart back.
      if (answer.cart) answered(answer.cart);
      else await fetchCart();
      isOpen.value = true;
      announce();
      return answer.itemId ? { cartId: id, itemId: answer.itemId } : null;
    } catch (failure) {
      droppedRefused(failure);
      throw failure;
    } finally {
      ended();
    }
  }

  /**
   * A committed configuration onto a configured line, which keeps its id. It
   * throws like `addConfiguredItem`: the configurator says at its own action
   * that the line kept its old choices.
   */
  async function replaceConfiguredItem(
    committedConfigurationId: string,
    line: { cartId: string; itemId: string },
  ): Promise<{ cartId: string; itemId: string }> {
    startedWrite();
    try {
      const answer = await $fetch<{
        cart: CartType | null;
        itemId: string;
      }>(`/api/configurations/${committedConfigurationId}/cart`, {
        method: 'PUT',
        body: line,
      });
      // The line is swapped even when the route could not read the cart back.
      if (answer.cart) answered(answer.cart);
      else await fetchCart();
      isOpen.value = true;
      announce();
      return { cartId: line.cartId, itemId: answer.itemId };
    } catch (failure) {
      droppedRefused(failure);
      throw failure;
    } finally {
      ended();
    }
  }

  /**
   * A bulk add (reorder, a saved list's "add all") that left `skipped`
   * configurable products and `skippedSeveralSkus` products in several SKUs
   * out. The drawer opens on a skip even when nothing was added, since the
   * note in it is the only place the buyer reads why.
   */
  async function addItems(
    lines: { skuId: number; quantity: number }[],
    skipped: number,
    skippedSeveralSkus = 0,
  ) {
    let added = false;
    for (const line of lines) {
      if (await add(line.skuId, line.quantity)) added = true;
    }
    if (added) announce();
    skippedConfigurable.value = skipped;
    skippedMultiSku.value = skippedSeveralSkus;
    if (skipped > 0 || skippedSeveralSkus > 0) isOpen.value = true;
  }

  async function updateQuantity(itemId: string, quantity: number) {
    if (!cartId.value) return;
    if (quantity === 0) return deleteLine(itemId);
    const line = cart.value?.items?.find((item) => item.id === itemId);
    if (line?.configuration) {
      if (updatingItems.value.has(itemId)) return;
      quantityFailed.value.delete(itemId);
      pendingQuantities.value.set(itemId, quantity);
      settledChange(itemId)();
      return;
    }
    quantityFailed.value.delete(itemId);
    await putQuantity(itemId, quantity);
  }

  const settledChanges = new Map<string, () => void>();
  function settledChange(itemId: string) {
    let change = settledChanges.get(itemId);
    if (!change) {
      change = useDebounceFn(
        () => sendConfiguredQuantity(itemId),
        CONFIGURED_QUANTITY_SETTLE_MS,
      );
      settledChanges.set(itemId, change);
    }
    return change;
  }

  async function sendConfiguredQuantity(itemId: string) {
    const quantity = pendingQuantities.value.get(itemId);
    const line = cart.value?.items?.find((item) => item.id === itemId);
    // A line that left the cart while the change settled has nothing to change.
    if (quantity === undefined || !line || line.quantity === quantity) {
      pendingQuantities.value.delete(itemId);
      return;
    }
    updatingItems.value.add(itemId);
    try {
      await putQuantity(itemId, quantity);
    } finally {
      pendingQuantities.value.delete(itemId);
      updatingItems.value.delete(itemId);
    }
  }

  async function putQuantity(itemId: string, quantity: number) {
    startedWrite();
    error.value = null;
    try {
      answered(
        await $fetch<CartType>('/api/cart/items', {
          method: 'PUT',
          body: { cartId: cartId.value, itemId, quantity },
        }),
      );
      announce();
    } catch (failure) {
      if (!droppedRefused(failure)) quantityFailed.value.add(itemId);
    } finally {
      ended();
    }
  }

  async function deleteLine(itemId: string) {
    startedWrite();
    error.value = null;
    try {
      answered(
        await $fetch<CartType>('/api/cart/items', {
          method: 'DELETE',
          query: { cartId: cartId.value, itemId },
        }),
      );
      announce();
    } catch (failure) {
      if (!droppedRefused(failure)) error.value = 'Failed to update item';
    } finally {
      ended();
    }
  }

  async function removeItem(itemId: string) {
    return updateQuantity(itemId, 0);
  }

  async function applyPromoCode(code: string) {
    if (!cartId.value) return;
    startedWrite();
    error.value = null;
    try {
      answered(
        await $fetch<CartType>('/api/cart/promo', {
          method: 'POST',
          body: { cartId: cartId.value, promoCode: code },
        }),
      );
      announce();
    } catch (failure) {
      if (!droppedRefused(failure)) error.value = 'Invalid promo code';
    } finally {
      ended();
    }
  }

  async function removePromoCode() {
    if (!cartId.value) return;
    startedWrite();
    error.value = null;
    try {
      answered(
        await $fetch<CartType>('/api/cart/promo', {
          method: 'DELETE',
          query: { cartId: cartId.value },
        }),
      );
      announce();
    } catch (failure) {
      if (!droppedRefused(failure)) error.value = 'Failed to remove promo code';
    } finally {
      ended();
    }
  }

  /**
   * The cart as a new quote request draft, answering the draft's id, or null
   * when it failed and the cart is as it was. Geins copies the lines and keeps
   * the cart, so the cart is let go here: the server clears its cookie, but
   * this ref is not refreshed from that and would keep sending the old id.
   */
  async function requestQuote(name: string): Promise<string | null> {
    startedWrite();
    quoteRequestError.value = null;
    try {
      const { quote } = await $fetch<{ quote: Quote }>('/api/quotes/requests', {
        method: 'POST',
        body: { name },
      });
      cart.value = null;
      cartId.value = null;
      isOpen.value = false;
      announce();
      return quote.id;
    } catch (failure) {
      quoteRequestError.value =
        errorCodeOf(failure) === 'RATE_LIMITED'
          ? 'cart.add_to_quote_rate_limited'
          : 'cart.add_to_quote_failed';
      return null;
    } finally {
      ended();
    }
  }

  /** Set by the cart watch from each message of another tab on this identity. */
  function endedElsewhere(ended: boolean) {
    cartEndedElsewhere.value = ended;
  }

  /** The cart became an order: it is gone, here and in the page's other tabs. */
  function endCart() {
    cart.value = null;
    cartId.value = null;
    announce();
  }

  return {
    cart,
    cartId,
    isOpen,
    isLoading,
    error,
    skippedConfigurable,
    skippedMultiSku,
    needsSignIn,
    loadFailed,
    quoteRequestError,
    cartEndedElsewhere,
    pendingQuantities,
    updatingItems,
    quantityFailed,
    isUpdatingLines,
    itemCount,
    isEmpty,
    discountAmount,
    visibleCartCampaigns,
    fetchCart,
    addItem,
    addItems,
    addConfiguredItem,
    replaceConfiguredItem,
    updateQuantity,
    removeItem,
    applyPromoCode,
    removePromoCode,
    requestQuote,
    endCart,
    endedElsewhere,
    announceTo,
  };
});
