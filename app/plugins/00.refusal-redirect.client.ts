import {
  buildLoginRedirect,
  createRefusalReactor,
  watchApiResponses,
} from '~/utils/api-refusal';
import type { Pinia } from 'pinia';
import { useIdentityChangeStore } from '~/stores/identity-change';
import { resolveLocalePrefix } from '~/utils/locale-prefix';
import { pickerPathFor, retryReloads } from '~/utils/sales-rep-refusal';

// Watches the browser's fetch, which ofetch calls on every request, so the
// auto-imported `$fetch` and `useFetch` are covered too. Sorted right after
// 00.page-locale-fetch (both `pre`, by file name). That plugin only wraps
// fetch and fires none, so no call is missed. Leaving is a full page load:
// the server has already cleared the cookies, and the next page starts clean.
export default defineNuxtPlugin({
  name: 'refusal-redirect',
  enforce: 'pre',
  setup(nuxtApp) {
    const currentPath = () => nuxtApp.$router.currentRoute.value.path;

    // Each handler answers whether it left the page; once one has, the
    // reactor drops the rest for this page life.
    const reactor = createRefusalReactor({
      'sign-in': () => {
        const route = nuxtApp.$router.currentRoute.value;
        const { prefix } = resolveLocalePrefix({ route });
        const target = buildLoginRedirect({
          loginPath: `${prefix}/login`,
          currentPath: route.fullPath,
        });
        if (!target) return false;
        window.location.assign(target);
        return true;
      },
      // On the picker already, a reload shows what the server now holds: the
      // inactive card, or the lost customer.
      'sales-rep-picker': () => {
        const picker = pickerPathFor(currentPath());
        if (currentPath() === picker) window.location.reload();
        else window.location.assign(picker);
        return true;
      },
      // The dialog stays on the page; a guest page back from history reloads.
      'identity-changed': (reaction) =>
        reaction.kind === 'identity-changed' &&
        useIdentityChangeStore(nuxtApp.$pinia as Pinia | undefined).react(
          reaction.now,
        ),
      'sales-rep-retry': () => {
        if (!retryReloads(currentPath())) return false;
        window.location.reload();
        return true;
      },
    });

    window.addEventListener('pageshow', (event) => {
      if (event.persisted) reactor.reset();
    });

    watchApiResponses(window, {
      origin: () => window.location.origin,
      react: reactor.react,
    });
  },
});
