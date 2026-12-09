import { defineStore } from 'pinia';
import type { AuthUser } from '@geins/types';
import { logger } from '~/utils/logger';
import { swapMarketInPath } from '#shared/utils/locale-market';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import type {
  SalesRepCompanyRef,
  SalesRepRefusalCode,
  SalesRepStanding,
} from '#shared/types/identity-refusal';

export type AuthSheetView = 'login' | 'forgot';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null);
  const salesRep = ref<SalesRepProfile | null>(null);
  /** Signed in as a rep who buys for no company, whose profile could not be read. */
  const salesRepUnavailable = ref(false);
  /** Why this page load could not work for the customer, if it could not. */
  const salesRepRefusal = ref<SalesRepRefusalCode | null>(null);
  /** The company of the session refused on this page load. */
  const salesRepRefusedCompany = ref<SalesRepCompanyRef | null>(null);
  /** The customer the rep lost, until it opens one again. */
  const salesRepLost = ref<SalesRepCompanyRef | null>(null);
  /** The rep or its organisation is deactivated. */
  const salesRepInactive = ref(false);
  /** A rep who also buys has not chosen where to work since signing in. */
  const salesRepChoosing = ref(false);
  /**
   * Who the page was rendered for, sent with every write. Set by the first
   * `/api/auth/me` answer and by this tab's own register and sign-out, never
   * by a later read: another tab's change must not move it.
   */
  const pageIdentity = ref<string | null>(null);
  /** The buyer's market ids on this channel; null when unknown or empty. */
  const buyerMarkets = ref<string[] | null>(null);
  const isLoading = ref(false);
  const isInitialized = ref(false);
  const error = ref<string | null>(null);
  const sheetOpen = ref(false);
  const sheetView = ref<AuthSheetView>('login');

  // Deduplicates concurrent `/api/auth/me` callers. MUST stay inside the
  // factory: at module scope it is shared across SSR requests, so one request
  // awaits another's promise and its own store never populates. Covered by the
  // SSR isolation test in tests/stores/auth.test.ts.
  let _fetchPromise: Promise<void> | null = null;

  function openSheet(view: AuthSheetView = 'login') {
    sheetView.value = view;
    sheetOpen.value = true;
  }

  function closeSheet() {
    sheetOpen.value = false;
  }

  // Getters
  const isAuthenticated = computed(() => !!user.value);
  const displayName = computed(() => user.value?.username ?? null);
  const isSalesRep = computed(
    () => salesRep.value !== null || salesRepUnavailable.value,
  );
  /** The company a rep works for in a customer session; null outside one. */
  const sessionCompany = computed(() => salesRep.value?.sessionCompany ?? null);
  const inCustomerSession = computed(() => sessionCompany.value !== null);
  /**
   * A rep with no customer session who has to choose one: its customer is
   * gone, it is inactive, or its session could not be renewed. Also a rep who
   * buys for its own company, whose profile read may have failed: it never
   * silently becomes that buyer instead, and after signing in it chooses
   * between that company and a customer. The server answers these for a
   * rep's sign-in only.
   */
  const salesRepMustChoose = computed(
    () =>
      !inCustomerSession.value &&
      (salesRepLost.value !== null ||
        salesRepInactive.value ||
        salesRepRefusal.value !== null ||
        salesRepChoosing.value),
  );
  /** A rep who also buys, working at its own company as a buyer. */
  const salesRepAtOwnCompany = computed(
    () =>
      salesRep.value?.buysForOwnCompany === true &&
      !inCustomerSession.value &&
      !salesRepMustChoose.value,
  );
  /** A rep who buys for no company: no store page until a customer is chosen. */
  const isRepOnly = computed(
    () =>
      salesRepUnavailable.value ||
      (salesRep.value !== null &&
        !salesRep.value.buysForOwnCompany &&
        !inCustomerSession.value),
  );

  // Actions
  async function login(credentials: {
    username: string;
    password: string;
    rememberMe?: boolean;
  }): Promise<AuthUser> {
    isLoading.value = true;
    error.value = null;

    try {
      const response = await $fetch('/api/auth/login', {
        method: 'POST',
        body: credentials,
      });

      error.value = null;

      // Intentionally do NOT assign `user.value = response.user` here.
      // Doing so would trigger a re-render of the topbar (showing the
      // authenticated email) for a frame before the reload tears the page
      // down, producing a visible "email -> white flash -> reload" sequence.
      // The reload below re-runs SSR which re-fetches /api/auth/me and
      // populates the store atomically with the first paint.
      if (import.meta.client) {
        const current = window.location.pathname;
        const target = response.market
          ? swapMarketInPath(current, response.market)
          : current;

        if (target !== current) {
          // Market changed: cross-prefix navigation needs a true external
          // nav so the new SSR pass reads the matching market cookie.
          await navigateTo(target, { external: true, replace: true });
        } else {
          // Same URL: re-run SSR in place so auth-gated prices, CMS slots
          // and the cart pricelist reflect the now-authenticated session.
          // reloadNuxtApp is fire-and-forget, do not await.
          reloadNuxtApp({ force: true, path: target, ttl: 1000 });
        }
      }

      return response.user!;
    } catch (err) {
      if (import.meta.dev) console.error('Login error:', err);
      error.value = 'auth.login_failed';
      throw err;
    } finally {
      isLoading.value = false;
    }
  }

  async function register(credentials: {
    username: string;
    password: string;
    user?: Record<string, unknown>;
  }): Promise<AuthUser> {
    isLoading.value = true;
    error.value = null;

    try {
      const response = await $fetch('/api/auth/register', {
        method: 'POST',
        body: credentials,
      });

      user.value = response.user ?? null;
      // No reload follows: the page is the new sign-in's from here on.
      pageIdentity.value = response.identity ?? null;
      return response.user!;
    } catch (err) {
      if (import.meta.dev) console.error('Register error:', err);
      error.value = 'auth.register_failed';
      throw err;
    } finally {
      isLoading.value = false;
    }
  }

  async function logout(): Promise<void> {
    isLoading.value = true;

    try {
      const response = await $fetch('/api/auth/logout', { method: 'POST' });
      pageIdentity.value = response.identity ?? null;
    } catch {
      // Ignore logout API errors — server cleared cookies regardless
      pageIdentity.value = null;
    } finally {
      user.value = null;
      buyerMarkets.value = null;
      salesRep.value = null;
      salesRepUnavailable.value = false;
      salesRepRefusal.value = null;
      salesRepRefusedCompany.value = null;
      salesRepLost.value = null;
      salesRepInactive.value = false;
      salesRepChoosing.value = false;
      error.value = null;
      isLoading.value = false;
    }
  }

  async function fetchUser(): Promise<void> {
    if (_fetchPromise) return _fetchPromise;

    _fetchPromise = (async () => {
      try {
        const response = await internalFetch<
          {
            user: AuthUser | null;
            market?: string | null;
            marketId?: string | null;
            markets?: string[] | null;
            salesRep?: SalesRepProfile;
            salesRepUnavailable?: boolean;
            identity?: string | null;
          } & SalesRepStanding
        >('/api/auth/me');
        if (!isInitialized.value)
          pageIdentity.value = response.identity ?? null;
        user.value = response.user ?? null;
        salesRep.value = response.salesRep ?? null;
        salesRepUnavailable.value = response.salesRepUnavailable === true;
        salesRepRefusal.value = response.salesRepRefusal ?? null;
        salesRepRefusedCompany.value = response.salesRepRefusedCompany ?? null;
        salesRepLost.value = response.salesRepLost ?? null;
        salesRepInactive.value = response.salesRepInactive === true;
        salesRepChoosing.value = response.salesRepChoosing === true;
        buyerMarkets.value = response.markets ?? null;
        // The server moved the buyer to one of their markets: full reload
        // onto it, even on the same URL when two markets share the alias.
        // The server answers a market id only on a move and has already set
        // the cookie, so the reloaded page answers none. Skip on SSR.
        if (response.market && response.marketId && import.meta.client) {
          const target = swapMarketInPath(
            window.location.pathname,
            response.market,
          );
          await navigateTo(target, { external: true, replace: true });
        }
      } catch {
        user.value = null;
        buyerMarkets.value = null;
        salesRep.value = null;
        salesRepUnavailable.value = false;
        salesRepRefusal.value = null;
        salesRepRefusedCompany.value = null;
        salesRepLost.value = null;
        salesRepInactive.value = false;
        salesRepChoosing.value = false;
        logger.warn('Failed to fetch current user');
      } finally {
        isInitialized.value = true;
        _fetchPromise = null;
      }
    })();

    return _fetchPromise;
  }

  function setUser(newUser: AuthUser) {
    user.value = newUser;
  }

  function clearError() {
    error.value = null;
  }

  async function requestPasswordReset(email: string): Promise<void> {
    isLoading.value = true;
    error.value = null;

    try {
      await $fetch('/api/auth/forgot-password', {
        method: 'POST',
        body: { email },
      });
    } finally {
      isLoading.value = false;
    }
  }

  async function resetPassword(
    resetKey: string,
    password: string,
  ): Promise<void> {
    isLoading.value = true;
    error.value = null;

    try {
      await $fetch('/api/auth/reset-password', {
        method: 'POST',
        body: { resetKey, password },
      });
    } catch (err) {
      if (import.meta.dev) console.error('Reset password error:', err);
      error.value = 'auth.reset_failed';
      throw err;
    } finally {
      isLoading.value = false;
    }
  }

  return {
    // State
    user,
    salesRep,
    salesRepUnavailable,
    pageIdentity,
    buyerMarkets,
    isLoading,
    isInitialized,
    error,
    sheetOpen,
    sheetView,
    // Getters
    isAuthenticated,
    displayName,
    isSalesRep,
    isRepOnly,
    sessionCompany,
    inCustomerSession,
    salesRepRefusal,
    salesRepRefusedCompany,
    salesRepLost,
    salesRepInactive,
    salesRepChoosing,
    salesRepMustChoose,
    salesRepAtOwnCompany,
    // Actions
    login,
    register,
    logout,
    fetchUser,
    setUser,
    clearError,
    requestPasswordReset,
    resetPassword,
    openSheet,
    closeSheet,
  };
});
