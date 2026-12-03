import type { Pinia } from 'pinia';
import { useAuthStore } from '~/stores/auth';
import {
  sendPageLocaleWithFetch,
  type PageMarket,
} from '~/utils/page-locale-fetch';

// First, so every fetch to our own /api routes, the plugins' included, carries
// the page's language and market id, and a write the identity the page was
// rendered for.
// ofetch, and with it useFetch and $fetch, calls the global fetch on each
// request.
export default defineNuxtPlugin({
  name: 'page-locale-fetch',
  enforce: 'pre',
  setup(nuxtApp) {
    // Read at call time; before the store exists nothing is sent, and the
    // server compares nothing.
    const identity = () => {
      try {
        return useAuthStore(nuxtApp?.$pinia as Pinia | undefined).pageIdentity;
      } catch {
        return null;
      }
    };
    // The market the server rendered the page for (useLocaleMarket).
    const pageMarket = useState<PageMarket | null>('market-id', () => null);
    sendPageLocaleWithFetch(
      window,
      () => ({
        origin: window.location.origin,
        pathname: window.location.pathname,
        market: pageMarket.value,
      }),
      identity,
    );
  },
});
