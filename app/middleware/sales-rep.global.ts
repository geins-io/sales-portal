import { useAuthStore } from '~/stores/auth';
import { resolveLocalePrefix } from '~/utils/locale-prefix';
import {
  CUSTOMER_SESSION_START_PATH,
  SALES_REP_PICKER_PATH,
  customerSessionMayOpen,
  isSalesRepStepPath,
  repOnlyMayOpen,
} from '#shared/utils/sales-rep-routes';

/** Where to send this visitor instead, without the prefix; null to stay. */
function redirectTarget(
  isRepOnly: boolean,
  isAuthenticated: boolean,
  inCustomerSession: boolean,
  mustChoose: boolean,
  path: string,
): string | null {
  // Also a rep who buys for its own company: after losing a customer it never
  // goes on as that buyer without choosing.
  if (isRepOnly || mustChoose) {
    return repOnlyMayOpen(path) ? null : SALES_REP_PICKER_PATH;
  }
  // A rep working for a customer switches company on the picker, and is not
  // part of the customer's organisation, so its pages stay closed.
  if (inCustomerSession) {
    return customerSessionMayOpen(path) ? null : CUSTOMER_SESSION_START_PATH;
  }
  // Otherwise the picker and the direct link are for a rep who buys for no
  // company only. Signed out, the page's `auth` middleware sends to sign-in
  // and back here.
  return isAuthenticated && isSalesRepStepPath(path) ? '/' : null;
}

/**
 * A rep who buys for no company sees no store or portal page until a customer
 * is chosen: Geins refuses every buyer call for that login. In a customer
 * session the rep sees the store and portal, but not the customer's
 * organisation pages. Global route
 * middleware, so it also answers the SSR render of a deep link before any
 * page fetches data. Sorts after `locale-market.global.ts`.
 */
export default defineNuxtRouteMiddleware(async (to) => {
  const authStore = useAuthStore();
  if (!authStore.isInitialized) {
    await authStore.fetchUser();
  }

  const target = redirectTarget(
    authStore.isRepOnly,
    authStore.isAuthenticated,
    authStore.inCustomerSession,
    authStore.salesRepMustChoose,
    to.path,
  );
  if (!target) return;

  const { tenant } = useTenant();
  const { prefix } = resolveLocalePrefix({
    route: to,
    marketCookie: useCookie('market').value,
    localeCookie: useCookie('locale').value,
    tenant: tenant.value,
  });
  return navigateTo({ path: `${prefix}${target}` });
});
