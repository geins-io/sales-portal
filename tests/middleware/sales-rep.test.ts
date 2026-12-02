import { describe, it, expect, vi, beforeEach } from 'vitest';
import { computed } from 'vue';
import type { RouteLocationNormalized } from 'vue-router';
import {
  SALES_REP_OPEN_PATH,
  SALES_REP_PICKER_PATH,
} from '#shared/utils/sales-rep-routes';

import salesRepMiddleware from '../../app/middleware/sales-rep.global';

let mockIsRepOnly = false;
let mockIsAuthenticated = true;
let mockInCustomerSession = false;
let mockIsInitialized = true;
let mockMustChoose = false;
const mockFetchUser = vi.fn();

vi.mock('~/composables/useTenant', () => ({
  useTenant: () => ({ tenant: computed(() => null) }),
}));

vi.mock('~/stores/auth', () => ({
  useAuthStore: () => ({
    get isRepOnly() {
      return mockIsRepOnly;
    },
    get isAuthenticated() {
      return mockIsAuthenticated;
    },
    get inCustomerSession() {
      return mockInCustomerSession;
    },
    get isInitialized() {
      return mockIsInitialized;
    },
    get salesRepMustChoose() {
      return mockMustChoose;
    },
    fetchUser: mockFetchUser,
  }),
}));

const mockNavigateTo = vi.fn((opts: { path: string }) => opts);

vi.mock('#app/composables/router', () => ({
  navigateTo: (opts: { path: string }) => mockNavigateTo(opts),
  defineNuxtRouteMiddleware: (fn: (to: RouteLocationNormalized) => unknown) =>
    fn,
}));

vi.mock('#app/composables/cookie', () => ({
  useCookie: (name: string) => ({
    value: name === 'market' ? 'no' : name === 'locale' ? 'nb' : null,
  }),
}));

function routeTo(path: string): RouteLocationNormalized {
  return {
    path,
    name: undefined,
    params: {},
    query: {},
    hash: '',
    fullPath: path,
    matched: [],
    redirectedFrom: undefined,
    meta: {},
  };
}

const run = (path: string) => {
  const to = routeTo(path);
  return salesRepMiddleware(to, to);
};

describe('sales-rep middleware', () => {
  beforeEach(() => {
    mockIsRepOnly = false;
    mockIsAuthenticated = true;
    mockInCustomerSession = false;
    mockIsInitialized = true;
    mockMustChoose = false;
    mockFetchUser.mockReset();
    mockNavigateTo.mockClear();
  });

  it.each([
    '/fi/en/',
    '/fi/en/p/kopparror-12-mm',
    '/fi/en/c/ror',
    '/fi/en/om-oss',
    '/fi/en/cart',
    '/fi/en/checkout',
    '/fi/en/portal',
    '/fi/en/portal/orders',
  ])(
    'sends a rep-only login from %s to the picker, keeping the prefix',
    async (path) => {
      mockIsRepOnly = true;

      await run(path);

      expect(mockNavigateTo).toHaveBeenCalledWith({
        path: `/fi/en${SALES_REP_PICKER_PATH}`,
      });
    },
  );

  it.each([
    `/fi/en${SALES_REP_PICKER_PATH}`,
    '/fi/en/login',
    '/fi/en/account/reset-password',
    `/fi/en${SALES_REP_OPEN_PATH}`,
  ])('lets a rep-only login open %s', async (path) => {
    mockIsRepOnly = true;

    expect(await run(path)).toBeUndefined();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it('leaves everyone else alone', async () => {
    mockIsRepOnly = false;

    expect(await run('/fi/en/portal')).toBeUndefined();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it('takes the prefix from the cookies for a path without one', async () => {
    mockIsRepOnly = true;

    await run('/cart');

    expect(mockNavigateTo).toHaveBeenCalledWith({
      path: `/no/nb${SALES_REP_PICKER_PATH}`,
    });
  });

  it('sends anyone who is not a rep-only login from the picker to the start page', async () => {
    mockIsRepOnly = false;

    await run(`/fi/en${SALES_REP_PICKER_PATH}`);

    expect(mockNavigateTo).toHaveBeenCalledWith({ path: '/fi/en/' });
  });

  it('sends anyone who is not a rep-only login from a direct company link to the start page', async () => {
    mockIsRepOnly = false;

    await run(`/fi/en${SALES_REP_OPEN_PATH}`);

    expect(mockNavigateTo).toHaveBeenCalledWith({ path: '/fi/en/' });
  });

  it.each([SALES_REP_PICKER_PATH, SALES_REP_OPEN_PATH])(
    'leaves a signed-out visitor on %s to the sign-in the page asks for',
    async (path) => {
      mockIsAuthenticated = false;

      expect(await run(`/fi/en${path}`)).toBeUndefined();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    },
  );

  it('decides after the session is known', async () => {
    mockIsInitialized = false;
    mockFetchUser.mockImplementation(async () => {
      mockIsRepOnly = true;
    });

    await run('/fi/en/cart');

    expect(mockFetchUser).toHaveBeenCalledTimes(1);
    expect(mockNavigateTo).toHaveBeenCalled();
  });

  it('asks for the session only once it is unknown', async () => {
    await run('/fi/en/cart');

    expect(mockFetchUser).not.toHaveBeenCalled();
  });

  describe('a rep whose customer is gone, who is inactive, or whose session cannot be renewed', () => {
    beforeEach(() => {
      mockMustChoose = true;
    });

    it.each([
      '/fi/en/',
      '/fi/en/p/kopparror-12-mm',
      '/fi/en/cart',
      '/fi/en/portal',
    ])(
      'sends the rep from %s to the picker, also a rep who buys for its own company',
      async (path) => {
        await run(path);

        expect(mockNavigateTo).toHaveBeenCalledWith({
          path: `/fi/en${SALES_REP_PICKER_PATH}`,
        });
      },
    );

    it.each([
      SALES_REP_PICKER_PATH,
      SALES_REP_OPEN_PATH,
      '/login',
      '/account/reset-password',
    ])('lets the rep open %s', async (path) => {
      expect(await run(`/fi/en${path}`)).toBeUndefined();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    });
  });

  describe('a rep working for a customer', () => {
    beforeEach(() => {
      mockInCustomerSession = true;
    });

    it.each([
      '/fi/en/',
      '/fi/en/p/kopparror-12-mm',
      '/fi/en/cart',
      '/fi/en/checkout',
      '/fi/en/portal/orders',
    ])('opens %s', async (path) => {
      expect(await run(path)).toBeUndefined();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it('keeps the picker open, to switch company', async () => {
      expect(await run(`/fi/en${SALES_REP_PICKER_PATH}`)).toBeUndefined();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it.each([
      '/fi/en/portal/organisation',
      '/fi/en/portal/organisation/',
      '/fi/en/portal/organisation/persons',
    ])(
      'sends the rep from the customer organisation page %s to the portal start, keeping the prefix',
      async (path) => {
        await run(path);

        expect(mockNavigateTo).toHaveBeenCalledWith({ path: '/fi/en/portal' });
      },
    );

    it('takes the prefix from the cookies for an organisation page without one', async () => {
      await run('/portal/organisation/persons');

      expect(mockNavigateTo).toHaveBeenCalledWith({ path: '/no/nb/portal' });
    });

    it('opens a sibling path that only starts like the organisation pages', async () => {
      expect(await run('/fi/en/portal/organisations')).toBeUndefined();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    });
  });

  // A buyer, a rep who buys for its own company and a login-as session all
  // answer with no customer session and no rep-only login.
  it.each(['/fi/en/portal/organisation', '/fi/en/portal/organisation/persons'])(
    'opens %s outside a customer session',
    async (path) => {
      expect(await run(path)).toBeUndefined();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    },
  );
});
