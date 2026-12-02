import {
  buildLoginRedirect,
  createRefusalReactor,
  watchApiResponses,
} from '~/utils/api-refusal';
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
    // A refused rep session reloads the page at most once per page life.
    let reloadedBefore = false;
    const currentPath = () => nuxtApp.$router.currentRoute.value.path;

    const reactor = createRefusalReactor({
      'sign-in': () => {
        const route = nuxtApp.$router.currentRoute.value;
        const { prefix } = resolveLocalePrefix({ route });
        const target = buildLoginRedirect({
          loginPath: `${prefix}/login`,
          currentPath: route.fullPath,
        });
        if (target) window.location.assign(target);
      },
      'sales-rep-picker': () => {
        const picker = pickerPathFor(currentPath());
        if (currentPath() !== picker) window.location.assign(picker);
      },
      'sales-rep-retry': () => {
        if (!retryReloads({ currentPath: currentPath(), reloadedBefore })) {
          return;
        }
        reloadedBefore = true;
        window.location.reload();
      },
    });

    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      reactor.reset();
      reloadedBefore = false;
    });

    watchApiResponses(window, {
      origin: () => window.location.origin,
      react: reactor.react,
    });
  },
});
