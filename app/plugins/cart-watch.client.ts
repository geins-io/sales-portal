import type { Pinia } from 'pinia';
import type { Ref } from 'vue';
import { useBroadcastChannel, useDocumentVisibility } from '@vueuse/core';
import { useAuthStore } from '~/stores/auth';
import { useCartStore, type CartRead } from '~/stores/cart';
import { useCheckoutStore } from '~/stores/checkout';
import { createCartWatch, type CartMessage } from '~/utils/cart-watch';

/** The parts of the cart store the watch reads and drives. */
export interface CartWatchStore {
  cartId: string | null | undefined;
  isLoading: boolean;
  isUpdatingLines: boolean;
  fetchCart: () => Promise<CartRead>;
  announceTo: (post: ((cartId: string | null) => void) | null) => void;
  endedElsewhere: (ended: boolean) => void;
}

/** Wires the watch to its sources; exported to test without booting Nuxt. */
export function connectCartWatch(sources: {
  cart: CartWatchStore;
  pageIdentity: () => string | null;
  placingOrder: () => boolean;
  messages: Ref<unknown>;
  post: (message: CartMessage) => void;
  visibility: Ref<DocumentVisibilityState>;
  onPageShow: (listener: (persisted: boolean) => void) => void;
}): void {
  const { cart } = sources;
  const isBusy = () =>
    cart.isLoading || cart.isUpdatingLines || sources.placingOrder();
  const cartWatch = createCartWatch({
    pageIdentity: sources.pageIdentity,
    cartId: () => cart.cartId,
    isVisible: () => sources.visibility.value === 'visible',
    isBusy,
    read: () => cart.fetchCart(),
    post: sources.post,
    ended: (ended) => cart.endedElsewhere(ended),
  });

  cart.announceTo((cartId) => cartWatch.announce(cartId));
  watch(sources.messages, (message) => void cartWatch.message(message));
  watch(
    () => cart.cartId,
    (cartId) => void cartWatch.cartIdChanged(cartId),
  );
  // The watch itself checks whether the tab can read now.
  watch([sources.visibility, isBusy], () => void cartWatch.recheck());
  sources.onPageShow((persisted) => void cartWatch.pageShow(persisted));
}

// Shows a cart another tab on this identity changed, without a click.
export default defineNuxtPlugin({
  name: 'cart-watch',
  setup(nuxtApp) {
    const pinia = nuxtApp.$pinia as Pinia;
    const auth = useAuthStore(pinia);
    const checkout = useCheckoutStore(pinia);
    const channel = useBroadcastChannel<CartMessage, CartMessage>({
      name: 'portal-cart',
    });

    connectCartWatch({
      cart: useCartStore(pinia),
      pageIdentity: () => auth.pageIdentity,
      placingOrder: () => checkout.isPlacingOrder,
      messages: channel.data,
      post: (message) => {
        if (channel.isSupported.value) channel.post(message);
      },
      visibility: useDocumentVisibility(),
      onPageShow: (listener) =>
        window.addEventListener('pageshow', (event) =>
          listener(event.persisted),
        ),
    });
  },
});
