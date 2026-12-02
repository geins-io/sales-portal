import {
  buildLoginRedirect,
  createRefusalReactor,
  watchApiResponses,
} from '~/utils/api-refusal';
import { resolveLocalePrefix } from '~/utils/locale-prefix';

// Watches the browser's fetch, which ofetch calls on every request, so the
// auto-imported `$fetch` and `useFetch` are covered too. Sorted right after
// 00.page-locale-fetch (both `pre`, by file name). That plugin only wraps
// fetch and fires none, so no call is missed. Leaving is a full page load:
// the server has already cleared the cookies, and the next page starts clean.
export default defineNuxtPlugin({
  name: 'refusal-redirect',
  enforce: 'pre',
  setup(nuxtApp) {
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
