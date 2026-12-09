import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SalesRepStanding } from '#shared/types/identity-refusal';
import { setActivePinia, createPinia } from 'pinia';
import { useAuthStore } from '../../app/stores/auth';
import type { AuthUser } from '@geins/types';

// Track the mock implementation for $fetch
let mockFetchImpl = vi.fn();

// Mock ofetch at the module level before imports
vi.mock('#app/composables/fetch', () => ({
  $fetch: (...args: unknown[]) => mockFetchImpl(...args),
}));

// `$fetch` is auto-imported from here, read once when the module loads.
vi.mock('#build/fetch', () => ({
  $fetch: (...args: unknown[]) => mockFetchImpl(...args),
}));

// Also mock the global $fetch for direct usage
vi.stubGlobal('$fetch', (...args: unknown[]) => mockFetchImpl(...args));

// Route the SSR-aware internalFetch helper to the same mock so tests can
// inspect /api/auth/me calls without caring about cookie forwarding.
vi.mock('~/utils/internal-fetch', () => ({
  internalFetch: (...args: unknown[]) => mockFetchImpl(...args),
}));

// Mock the logger
vi.mock('~/utils/logger', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

// Login now drives the post-success reload through Nuxt-native primitives:
// reloadNuxtApp for same-URL refresh, navigateTo for cross-market nav.
// Mock the Nuxt auto-import source modules so the store's auto-imported
// references resolve to our spies.
const mockReloadNuxtApp = vi.fn();
const mockNavigateTo = vi.fn().mockResolvedValue(undefined);
vi.mock('#app/composables/chunk', () => ({
  reloadNuxtApp: (...args: unknown[]) => mockReloadNuxtApp(...args),
}));
vi.mock('#app/composables/router', () => ({
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

function setLocation(path: string) {
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { pathname: path },
    },
    configurable: true,
    writable: true,
  });
}

describe('useAuthStore', () => {
  const mockUser: AuthUser = {
    authenticated: true,
    userId: '123',
    username: 'test@example.com',
    customerType: 'regular',
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    mockFetchImpl = vi.fn();
    vi.stubGlobal('$fetch', (...args: unknown[]) => mockFetchImpl(...args));
    mockReloadNuxtApp.mockReset();
    mockNavigateTo.mockReset();
    mockNavigateTo.mockResolvedValue(undefined);
    setLocation('/se/sv/portal');
  });

  describe('initial state', () => {
    it('should have correct initial state', () => {
      const store = useAuthStore();

      expect(store.user).toBeNull();
      expect(store.isLoading).toBe(false);
      expect(store.isInitialized).toBe(false);
      expect(store.error).toBeNull();
    });
  });

  describe('isAuthenticated getter', () => {
    it('should return false when no user exists', () => {
      const store = useAuthStore();

      expect(store.isAuthenticated).toBe(false);
    });

    it('should return true when user exists', () => {
      const store = useAuthStore();
      store.user = { ...mockUser };

      expect(store.isAuthenticated).toBe(true);
    });
  });

  describe('displayName getter', () => {
    it('should return null when no user exists', () => {
      const store = useAuthStore();

      expect(store.displayName).toBeNull();
    });

    it('should return username when available', () => {
      const store = useAuthStore();
      store.user = { ...mockUser, username: 'test@example.com' };

      expect(store.displayName).toBe('test@example.com');
    });

    it('should return null when username is not set', () => {
      const store = useAuthStore();
      store.user = { authenticated: true, userId: '1' };

      expect(store.displayName).toBeNull();
    });
  });

  describe('login action', () => {
    it('returns the user payload and reloads without mutating user.value', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, market: null });

      const result = await store.login({
        username: 'test@example.com',
        password: 'password',
      });

      // Contract: login resolves with the user but the store state stays
      // untouched until the upcoming reload re-fetches /api/auth/me.
      expect(result).toEqual(mockUser);
      expect(store.user).toBeNull();
      expect(store.isLoading).toBe(false);
      expect(store.error).toBeNull();
      expect(mockReloadNuxtApp).toHaveBeenCalledWith({
        force: true,
        path: '/se/sv/portal',
        ttl: 1000,
      });
    });

    it('should call /api/auth/login with POST method', async () => {
      const store = useAuthStore();
      const creds = { username: 'test@example.com', password: 'pass' };
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser });

      await store.login(creds);

      expect(mockFetchImpl).toHaveBeenCalledWith('/api/auth/login', {
        method: 'POST',
        body: creds,
      });
    });

    it('navigates externally when server resolves a different market', async () => {
      const store = useAuthStore();
      setLocation('/se/sv/portal/orders');
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, market: 'fi' });

      await store.login({ username: 'a@b.c', password: 'x' });

      expect(mockNavigateTo).toHaveBeenCalledWith('/fi/sv/portal/orders', {
        external: true,
        replace: true,
      });
      expect(mockReloadNuxtApp).not.toHaveBeenCalled();
    });

    it('reloads the same URL when server market matches current URL market', async () => {
      const store = useAuthStore();
      setLocation('/fi/sv/portal');
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, market: 'fi' });

      await store.login({ username: 'a@b.c', password: 'x' });

      expect(mockNavigateTo).not.toHaveBeenCalled();
      expect(mockReloadNuxtApp).toHaveBeenCalledWith({
        force: true,
        path: '/fi/sv/portal',
        ttl: 1000,
      });
    });

    it('reloads the current URL when server returns null market', async () => {
      const store = useAuthStore();
      setLocation('/se/sv/');
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, market: null });

      await store.login({ username: 'a@b.c', password: 'x' });

      expect(mockNavigateTo).not.toHaveBeenCalled();
      expect(mockReloadNuxtApp).toHaveBeenCalledWith({
        force: true,
        path: '/se/sv/',
        ttl: 1000,
      });
    });

    it('does not call reloadNuxtApp or navigateTo on login failure', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce(new Error('boom'));

      await expect(
        store.login({ username: 'a@b.c', password: 'x' }),
      ).rejects.toThrow('boom');

      expect(mockReloadNuxtApp).not.toHaveBeenCalled();
      expect(mockNavigateTo).not.toHaveBeenCalled();
      expect(store.user).toBeNull();
    });

    it('should set i18n error key on login failure', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce(new Error('Invalid credentials'));

      await expect(
        store.login({ username: 'test@example.com', password: 'wrong' }),
      ).rejects.toThrow('Invalid credentials');

      expect(store.error).toBe('auth.login_failed');
      expect(store.isLoading).toBe(false);
    });

    it('should set i18n error key for non-Error failures', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce('not an Error object');

      await expect(
        store.login({ username: 'test@example.com', password: 'wrong' }),
      ).rejects.toThrow();

      expect(store.error).toBe('auth.login_failed');
    });

    it('should set loading state during login', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockImplementation(
        () =>
          new Promise((resolve) => {
            expect(store.isLoading).toBe(true);
            resolve({ user: mockUser });
          }),
      );

      await store.login({ username: 'test@example.com', password: 'password' });

      expect(store.isLoading).toBe(false);
    });
  });

  describe('register action', () => {
    it('should register successfully and set user', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser });

      const result = await store.register({
        username: 'new@example.com',
        password: 'password',
      });

      expect(result).toEqual(mockUser);
      expect(store.user).toEqual(mockUser);
      expect(store.isLoading).toBe(false);
      expect(store.error).toBeNull();
    });

    it('should call /api/auth/register with POST method', async () => {
      const store = useAuthStore();
      const creds = { username: 'new@example.com', password: 'pass' };
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser });

      await store.register(creds);

      expect(mockFetchImpl).toHaveBeenCalledWith('/api/auth/register', {
        method: 'POST',
        body: creds,
      });
    });

    it('should set i18n error key on register failure', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce(new Error('Email already exists'));

      await expect(
        store.register({ username: 'dup@example.com', password: 'pass' }),
      ).rejects.toThrow('Email already exists');

      expect(store.error).toBe('auth.register_failed');
      expect(store.isLoading).toBe(false);
    });

    it('should set i18n error key for non-Error failures', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce('not an Error object');

      await expect(
        store.register({ username: 'dup@example.com', password: 'pass' }),
      ).rejects.toThrow();

      expect(store.error).toBe('auth.register_failed');
    });
  });

  describe('logout action', () => {
    it('should clear user on logout', async () => {
      const store = useAuthStore();
      store.user = { ...mockUser };
      mockFetchImpl.mockResolvedValueOnce({});

      await store.logout();

      expect(store.user).toBeNull();
      expect(store.error).toBeNull();
      expect(store.isLoading).toBe(false);
    });

    it('should call /api/auth/logout with POST', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({});

      await store.logout();

      expect(mockFetchImpl).toHaveBeenCalledWith('/api/auth/logout', {
        method: 'POST',
      });
    });

    it('should clear user even if API call fails', async () => {
      const store = useAuthStore();
      store.user = { ...mockUser };
      mockFetchImpl.mockRejectedValueOnce(new Error('Network error'));

      await store.logout();

      expect(store.user).toBeNull();
      expect(store.isLoading).toBe(false);
    });
  });

  describe('fetchUser action', () => {
    it('should fetch current user from /api/auth/me', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser });

      await store.fetchUser();

      expect(store.user).toEqual(mockUser);
      expect(store.isInitialized).toBe(true);
      expect(mockFetchImpl).toHaveBeenCalledWith('/api/auth/me');
    });

    it('should set user to null when no session', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: null });

      await store.fetchUser();

      expect(store.user).toBeNull();
      expect(store.isInitialized).toBe(true);
    });

    it('should set user to null on fetch error', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce(new Error('Network error'));

      await store.fetchUser();

      expect(store.user).toBeNull();
      expect(store.isInitialized).toBe(true);
    });

    it('should deduplicate concurrent fetchUser calls', async () => {
      const store = useAuthStore();
      let resolveCount = 0;
      mockFetchImpl.mockImplementation(() => {
        resolveCount++;
        return Promise.resolve({ user: mockUser });
      });

      // Call fetchUser three times concurrently
      await Promise.all([
        store.fetchUser(),
        store.fetchUser(),
        store.fetchUser(),
      ]);

      // Should only have made ONE $fetch call
      expect(resolveCount).toBe(1);
      expect(store.user).toEqual(mockUser);
      expect(store.isInitialized).toBe(true);
    });

    it('navigates externally on market mismatch during session restore', async () => {
      const store = useAuthStore();
      setLocation('/se/sv/portal');
      mockFetchImpl.mockResolvedValueOnce({
        user: mockUser,
        market: 'fi',
        marketId: 'FI|EUR',
      });

      await store.fetchUser();

      expect(mockNavigateTo).toHaveBeenCalledWith('/fi/sv/portal', {
        external: true,
        replace: true,
      });
    });

    it('does not navigate when fetchUser market matches current URL', async () => {
      const store = useAuthStore();
      setLocation('/fi/sv/portal');
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, market: 'fi' });

      await store.fetchUser();

      expect(mockNavigateTo).not.toHaveBeenCalled();
      expect(mockReloadNuxtApp).not.toHaveBeenCalled();
    });

    // SE|EUR and SE|SEK share `se`; the URL stays, the page reloads.
    it('reloads in place when the server moved the buyer within the alias', async () => {
      const store = useAuthStore();
      setLocation('/se/sv/portal');
      mockFetchImpl.mockResolvedValueOnce({
        user: mockUser,
        market: 'se',
        marketId: 'SE|SEK',
      });

      await store.fetchUser();

      expect(mockNavigateTo).toHaveBeenCalledWith('/se/sv/portal', {
        external: true,
        replace: true,
      });
    });

    it("keeps the buyer's market ids for the market switcher", async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({
        user: mockUser,
        markets: ['SE|SEK', 'DE|EUR'],
      });

      await store.fetchUser();

      expect(store.buyerMarkets).toEqual(['SE|SEK', 'DE|EUR']);
    });

    it('does not navigate when fetchUser returns no market', async () => {
      const store = useAuthStore();
      setLocation('/se/sv/portal');
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser });

      await store.fetchUser();

      expect(mockNavigateTo).not.toHaveBeenCalled();
      expect(mockReloadNuxtApp).not.toHaveBeenCalled();
    });

    it('should allow a new fetchUser call after the first completes', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValue({ user: mockUser });

      await store.fetchUser();
      expect(mockFetchImpl).toHaveBeenCalledTimes(1);

      await store.fetchUser();
      expect(mockFetchImpl).toHaveBeenCalledTimes(2);
    });
  });

  /**
   * Regression guard: `_fetchPromise` at module scope was shared across SSR
   * requests, so one request awaited another's promise and its own store never
   * populated. The single-instance dedup test above cannot catch it — that is
   * the case the bug handled correctly.
   */
  describe('sales rep', () => {
    const REP = {
      id: '2',
      name: 'Test Rep',
      email: 'rep@example.com',
      organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
      buysForOwnCompany: false,
    };

    it('is no rep for a buyer', async () => {
      mockFetchImpl.mockResolvedValue({ user: mockUser });
      const store = useAuthStore();

      await store.fetchUser();

      expect(store.salesRep).toBeNull();
      expect(store.isSalesRep).toBe(false);
      expect(store.isRepOnly).toBe(false);
    });

    it('keeps the rep of a rep-only login', async () => {
      mockFetchImpl.mockResolvedValue({ user: mockUser, salesRep: REP });
      const store = useAuthStore();

      await store.fetchUser();

      expect(store.salesRep).toEqual(REP);
      expect(store.isSalesRep).toBe(true);
      expect(store.isRepOnly).toBe(true);
      expect(store.salesRepUnavailable).toBe(false);
    });

    it('does not gate a rep who also buys for their own company', async () => {
      mockFetchImpl.mockResolvedValue({
        user: mockUser,
        salesRep: { ...REP, buysForOwnCompany: true },
      });
      const store = useAuthStore();

      await store.fetchUser();

      expect(store.isSalesRep).toBe(true);
      expect(store.isRepOnly).toBe(false);
    });

    it('treats an unavailable rep as rep-only', async () => {
      mockFetchImpl.mockResolvedValue({
        user: mockUser,
        salesRepUnavailable: true,
      });
      const store = useAuthStore();

      await store.fetchUser();

      expect(store.salesRep).toBeNull();
      expect(store.salesRepUnavailable).toBe(true);
      expect(store.isSalesRep).toBe(true);
      expect(store.isRepOnly).toBe(true);
    });

    it('forgets the rep when the session restore fails', async () => {
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, salesRep: REP });
      const store = useAuthStore();
      await store.fetchUser();

      mockFetchImpl.mockRejectedValueOnce(new Error('down'));
      await store.fetchUser();

      expect(store.salesRep).toBeNull();
      expect(store.isRepOnly).toBe(false);
    });

    it('lets a rep working for a customer into the store, and says which customer', async () => {
      const company = {
        id: '3',
        name: 'Example Industri AB',
        customerNumber: '777777',
      };
      mockFetchImpl.mockResolvedValue({
        user: mockUser,
        salesRep: { ...REP, sessionCompany: company },
      });
      const store = useAuthStore();

      await store.fetchUser();

      expect(store.isSalesRep).toBe(true);
      expect(store.isRepOnly).toBe(false);
      expect(store.inCustomerSession).toBe(true);
      expect(store.sessionCompany).toEqual(company);
    });

    describe('a rep who has to choose a customer again', () => {
      const LOST = { companyId: '3', name: 'Example Industri AB' };

      it.each<[string, SalesRepStanding]>([
        ['the customer is gone', { salesRepLost: LOST }],
        ['the rep is inactive', { salesRepInactive: true }],
        [
          'the session cannot be renewed',
          { salesRepRefusal: 'SALES_REP_SESSION_UNAVAILABLE' },
        ],
      ])('keeps it when %s, also for a rep who buys', async (_case, answer) => {
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRep: { ...REP, buysForOwnCompany: true, sessionCompany: null },
          ...answer,
        });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepMustChoose).toBe(true);
        expect(store.salesRepLost).toEqual(answer.salesRepLost ?? null);
        expect(store.salesRepInactive).toBe(answer.salesRepInactive === true);
        expect(store.salesRepRefusal).toBe(answer.salesRepRefusal ?? null);
      });

      it('does not hold a rep back who works for a customer', async () => {
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRep: {
            ...REP,
            sessionCompany: {
              id: '2',
              name: 'Sonora Lab AB',
              customerNumber: null,
            },
          },
          salesRepLost: LOST,
        });
        const store = useAuthStore();
        await store.fetchUser();
        expect(store.salesRepMustChoose).toBe(false);
      });

      it('holds back a rep who also buys whose profile read failed', async () => {
        // The server answers a plain buyer then, with the loss still pending.
        mockFetchImpl.mockResolvedValue({ user: mockUser, salesRepLost: LOST });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.isSalesRep).toBe(false);
        expect(store.salesRepMustChoose).toBe(true);
      });

      it('keeps the company of the session it could not renew', async () => {
        const company = { companyId: '3', name: 'Example Industri AB' };
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRep: REP,
          salesRepRefusal: 'SALES_REP_SESSION_UNAVAILABLE',
          salesRepRefusedCompany: company,
        });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepRefusedCompany).toEqual(company);
      });

      it('holds back no rep with nothing lost, inactive or refused', async () => {
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRep: { ...REP, buysForOwnCompany: true },
        });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepMustChoose).toBe(false);
        expect(store.salesRepRefusedCompany).toBeNull();
      });

      it('forgets all of it on logout', async () => {
        mockFetchImpl.mockResolvedValueOnce({
          user: mockUser,
          salesRep: REP,
          salesRepLost: LOST,
          salesRepInactive: true,
          salesRepRefusal: 'SALES_REP_SESSION_UNAVAILABLE',
          salesRepRefusedCompany: LOST,
        });
        const store = useAuthStore();
        await store.fetchUser();

        mockFetchImpl.mockResolvedValueOnce({});
        await store.logout();

        expect(store.salesRepLost).toBeNull();
        expect(store.salesRepInactive).toBe(false);
        expect(store.salesRepRefusal).toBeNull();
        expect(store.salesRepRefusedCompany).toBeNull();
      });

      it('forgets all of it when the session restore fails', async () => {
        mockFetchImpl.mockResolvedValueOnce({
          user: mockUser,
          salesRep: REP,
          salesRepLost: LOST,
          salesRepInactive: true,
          salesRepRefusal: 'SALES_REP_CUSTOMER_GONE',
        });
        const store = useAuthStore();
        await store.fetchUser();

        mockFetchImpl.mockRejectedValueOnce(new Error('down'));
        await store.fetchUser();

        expect(store.salesRepLost).toBeNull();
        expect(store.salesRepInactive).toBe(false);
        expect(store.salesRepRefusal).toBeNull();
      });
    });

    describe('a rep who also buys, choosing where to work', () => {
      const REP_I = { ...REP, buysForOwnCompany: true, sessionCompany: null };

      it('has to choose until it picked a place to work', async () => {
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRep: REP_I,
          salesRepChoosing: true,
        });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepChoosing).toBe(true);
        expect(store.salesRepMustChoose).toBe(true);
        expect(store.salesRepAtOwnCompany).toBe(false);
        expect(store.isRepOnly).toBe(false);
      });

      it('has to choose also when its profile read failed', async () => {
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRepChoosing: true,
        });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepMustChoose).toBe(true);
        expect(store.salesRepAtOwnCompany).toBe(false);
      });

      it('is at the own company once it picked it', async () => {
        mockFetchImpl.mockResolvedValue({ user: mockUser, salesRep: REP_I });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepChoosing).toBe(false);
        expect(store.salesRepMustChoose).toBe(false);
        expect(store.salesRepAtOwnCompany).toBe(true);
      });

      it('is not at the own company while it has to choose again', async () => {
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRep: REP_I,
          salesRepLost: { companyId: '3', name: 'Example Industri AB' },
        });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepAtOwnCompany).toBe(false);
      });

      it('is not at the own company in a customer session', async () => {
        mockFetchImpl.mockResolvedValue({
          user: mockUser,
          salesRep: {
            ...REP_I,
            sessionCompany: { id: '3', name: 'X', customerNumber: null },
          },
        });
        const store = useAuthStore();

        await store.fetchUser();

        expect(store.salesRepAtOwnCompany).toBe(false);
      });

      it('is never at an own company as a rep-only login or a buyer', async () => {
        mockFetchImpl.mockResolvedValueOnce({ user: mockUser, salesRep: REP });
        const store = useAuthStore();
        await store.fetchUser();
        expect(store.salesRepAtOwnCompany).toBe(false);

        mockFetchImpl.mockResolvedValueOnce({ user: mockUser });
        await store.fetchUser();
        expect(store.salesRepAtOwnCompany).toBe(false);
      });

      it('forgets choosing on logout and when the restore fails', async () => {
        const choosing = {
          user: mockUser,
          salesRep: REP_I,
          salesRepChoosing: true,
        };
        mockFetchImpl.mockResolvedValueOnce(choosing);
        const store = useAuthStore();
        await store.fetchUser();
        mockFetchImpl.mockResolvedValueOnce({});
        await store.logout();
        expect(store.salesRepChoosing).toBe(false);

        mockFetchImpl.mockResolvedValueOnce(choosing);
        await store.fetchUser();
        mockFetchImpl.mockRejectedValueOnce(new Error('down'));
        await store.fetchUser();
        expect(store.salesRepChoosing).toBe(false);
      });
    });

    it('is in no customer session for a buyer', async () => {
      mockFetchImpl.mockResolvedValue({ user: mockUser });
      const store = useAuthStore();

      await store.fetchUser();

      expect(store.sessionCompany).toBeNull();
      expect(store.inCustomerSession).toBe(false);
    });

    it('is in no customer session outside one', async () => {
      mockFetchImpl.mockResolvedValue({
        user: mockUser,
        salesRep: { ...REP, sessionCompany: null },
      });
      const store = useAuthStore();

      await store.fetchUser();

      expect(store.inCustomerSession).toBe(false);
      expect(store.sessionCompany).toBeNull();
      expect(store.isRepOnly).toBe(true);
    });

    it('forgets the rep on logout', async () => {
      mockFetchImpl.mockResolvedValueOnce({
        user: mockUser,
        salesRepUnavailable: true,
      });
      const store = useAuthStore();
      await store.fetchUser();

      mockFetchImpl.mockResolvedValueOnce({});
      await store.logout();

      expect(store.salesRep).toBeNull();
      expect(store.salesRepUnavailable).toBe(false);
      expect(store.isRepOnly).toBe(false);
    });
  });

  describe('SSR request isolation', () => {
    it('populates each Pinia instance independently under concurrency', async () => {
      const alice = { ...mockUser, userId: 'a', username: 'alice@example.com' };
      const bob = { ...mockUser, userId: 'b', username: 'bob@example.com' };

      const pending: Array<(value: unknown) => void> = [];
      mockFetchImpl.mockImplementation(
        () => new Promise((resolve) => pending.push(resolve)),
      );

      const storeA = useAuthStore(createPinia());
      const storeB = useAuthStore(createPinia());

      const requestA = storeA.fetchUser();
      const requestB = storeB.fetchUser(); // arrives while A is still in flight

      // Each request must issue its own /api/auth/me, not share A's promise.
      expect(pending).toHaveLength(2);
      pending[0]!({ user: alice });
      pending[1]!({ user: bob });
      await Promise.all([requestA, requestB]);

      expect(storeA.isInitialized).toBe(true);
      expect(storeA.user).toEqual(alice);
      expect(storeB.isInitialized).toBe(true);
      expect(storeB.user).toEqual(bob);
    });
  });

  describe('setUser action', () => {
    it('should set user directly', () => {
      const store = useAuthStore();

      store.setUser(mockUser);

      expect(store.user).toEqual(mockUser);
    });
  });

  describe('clearError action', () => {
    it('should clear error state', () => {
      const store = useAuthStore();
      store.error = 'Some error';

      store.clearError();

      expect(store.error).toBeNull();
    });
  });

  describe('requestPasswordReset action', () => {
    it('should call /api/auth/forgot-password with POST', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ success: true });

      await store.requestPasswordReset('user@example.com');

      expect(mockFetchImpl).toHaveBeenCalledWith('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: 'user@example.com' },
      });
    });

    it('should set loading state during request', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockImplementation(
        () =>
          new Promise((resolve) => {
            expect(store.isLoading).toBe(true);
            resolve({ success: true });
          }),
      );

      await store.requestPasswordReset('user@example.com');
      expect(store.isLoading).toBe(false);
    });

    it('should propagate errors but clear loading', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce(new Error('Server error'));

      await expect(
        store.requestPasswordReset('user@example.com'),
      ).rejects.toThrow('Server error');
      expect(store.isLoading).toBe(false);
    });
  });

  describe('resetPassword action', () => {
    it('should call /api/auth/reset-password with POST', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ success: true });

      await store.resetPassword('key123', 'newpass88');

      expect(mockFetchImpl).toHaveBeenCalledWith('/api/auth/reset-password', {
        method: 'POST',
        body: { resetKey: 'key123', password: 'newpass88' },
      });
    });

    it('should set loading state during request', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockImplementation(
        () =>
          new Promise((resolve) => {
            expect(store.isLoading).toBe(true);
            resolve({ success: true });
          }),
      );

      await store.resetPassword('key123', 'newpass88');
      expect(store.isLoading).toBe(false);
    });

    it('should set i18n error key on failure', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce(new Error('Invalid key'));

      await expect(store.resetPassword('key123', 'newpass88')).rejects.toThrow(
        'Invalid key',
      );
      expect(store.error).toBe('auth.reset_failed');
      expect(store.isLoading).toBe(false);
    });

    it('should set i18n error key for non-Error failures', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce('not an Error');

      await expect(
        store.resetPassword('key123', 'newpass88'),
      ).rejects.toThrow();
      expect(store.error).toBe('auth.reset_failed');
    });
  });

  describe('pageIdentity: who the page was rendered for', () => {
    it('is null until /api/auth/me answers', () => {
      expect(useAuthStore().pageIdentity).toBeNull();
    });

    it('is the identity of the first /api/auth/me answer', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, identity: 'p.c' });

      await store.fetchUser();

      expect(store.pageIdentity).toBe('p.c');
    });

    it('is never moved by a later /api/auth/me answer: another tab caused that', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, identity: 'p.c' });
      await store.fetchUser();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, identity: 'q.d' });

      await store.fetchUser();

      expect(store.pageIdentity).toBe('p.c');
    });

    it('stays null when /api/auth/me fails: no header, so nothing is refused', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockRejectedValueOnce(new Error('down'));

      await store.fetchUser();

      expect(store.pageIdentity).toBeNull();
    });

    it("is the register answer's: the page does not reload after register", async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, identity: 'anon' });
      await store.fetchUser();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, identity: 'n.o' });

      await store.register({ username: 'new@example.com', password: 'pw' });

      expect(store.pageIdentity).toBe('n.o');
    });

    it("is the logout answer's before the page leaves", async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, identity: 'p.c' });
      await store.fetchUser();
      mockFetchImpl.mockResolvedValueOnce({ success: true, identity: 'anon' });

      await store.logout();

      expect(store.pageIdentity).toBe('anon');
    });

    it('is null after a failed logout: the cookies are not known', async () => {
      const store = useAuthStore();
      mockFetchImpl.mockResolvedValueOnce({ user: mockUser, identity: 'p.c' });
      await store.fetchUser();
      mockFetchImpl.mockRejectedValueOnce(new Error('down'));

      await store.logout();

      expect(store.pageIdentity).toBeNull();
    });
  });
});
