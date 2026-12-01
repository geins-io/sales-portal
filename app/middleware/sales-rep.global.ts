import { useAuthStore } from '~/stores/auth';
import { resolveLocalePrefix } from '~/utils/locale-prefix';
import {
  SALES_REP_PICKER_PATH,
  isSalesRepPickerPath,
  repOnlyMayOpen,
} from '#shared/utils/sales-rep-routes';

/** Where to send this visitor instead, without the prefix; null to stay. */
function redirectTarget(isRepOnly: boolean, path: string): string | null {
  if (isRepOnly) return repOnlyMayOpen(path) ? null : SALES_REP_PICKER_PATH;
  // The picker is for a rep who buys for no company only.
  return isSalesRepPickerPath(path) ? '/' : null;
}

/**
 * A rep who buys for no company sees no store or portal page until a customer
 * is chosen: Geins refuses every buyer call for that login. Global route
 * middleware, so it also answers the SSR render of a deep link before any
 * page fetches data. Sorts after `locale-market.global.ts`.
 */
export default defineNuxtRouteMiddleware(async (to) => {
  const authStore = useAuthStore();
  if (!authStore.isInitialized) {
    await authStore.fetchUser();
  }

  const target = redirectTarget(authStore.isRepOnly, to.path);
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
