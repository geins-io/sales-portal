import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref, defineComponent, h, Suspense, computed, reactive } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { defaultMountOptions } from '../../utils/component';
import { mockShowIncVat } from '../../setup-components';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { PLACED_ORDERS_KEY } from '../../../app/utils/sales-rep-placed-order';

// ---------------------------------------------------------------------------
// Nuxt auto-import stubs
// ---------------------------------------------------------------------------
// Hoisted so the same spy instance backs the global stub, the module mock and
// the assertions — the page reaches each of these through a different import.
const { mockNavigateTo, mockSafeLocationRedirect, mockFetch } = vi.hoisted(
  () => ({
    mockNavigateTo: vi.fn<typeof navigateTo>(() => Promise.resolve()),
    mockSafeLocationRedirect: vi.fn<(url: string) => void>(),
    mockFetch: vi.fn(),
  }),
);

// The shared passthrough `t` renders a raw key exactly like a translated one;
// marking the error keys tells a banner that went through `t()` from one that did not.
vi.mock('vue-i18n', async () => {
  const { ref: vueRef } = await import('vue');
  return {
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) => {
        // A sales_rep key shows its params, so a test sees what reached it.
        if (key.startsWith('sales_rep.') && params) {
          return `${key}(${Object.values(params).join(',')})`;
        }
        let result = key.startsWith('checkout.error.') ? `t:${key}` : key;
        for (const [k, v] of Object.entries(params ?? {})) {
          result = result.replace(`{${k}}`, String(v));
        }
        return result;
      },
      locale: vueRef('en'),
    }),
  };
});

vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('navigateTo', mockNavigateTo);
vi.stubGlobal('safeLocationRedirect', mockSafeLocationRedirect);
vi.stubGlobal('$fetch', mockFetch);

// safeLocationRedirect is auto-imported from app/utils, so the global stub
// alone does not intercept it.
vi.mock('../../../app/utils/client-helpers', () => ({
  safeLocationRedirect: (url: string) => mockSafeLocationRedirect(url),
  safeConfirm: vi.fn(() => true),
  safeScrollTo: vi.fn(),
  safeHistoryBack: vi.fn(),
}));
vi.stubGlobal(
  'formatPrice',
  vi.fn(() => ''),
);
vi.stubGlobal('watch', vi.fn());
// Stub Nuxt's `callOnce` at the module level. The real impl reaches for
// the Nuxt instance via useNuxtApp() which isn't present under plain
// @vue/test-utils mount.
vi.mock('#app/composables/once', () => ({
  callOnce: vi.fn((_keyOrFn: unknown, maybeFn?: unknown) => {
    const fn = typeof _keyOrFn === 'function' ? _keyOrFn : maybeFn;
    return typeof fn === 'function' ? fn() : Promise.resolve();
  }),
}));

vi.mock('#app/composables/router', () => ({
  useRoute: () => ({ params: {}, query: {}, path: '/se/en/checkout' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  navigateTo: (...args: Parameters<typeof mockNavigateTo>) =>
    mockNavigateTo(...args),
}));

// ---------------------------------------------------------------------------
// Mock useFetch — controls company fetch result per test.
// Default: no company data (non-company / consumer user).
// Tests that need isCompanyUser=true set mockCompanyData before mounting.
// ---------------------------------------------------------------------------
const mockCompanyData = ref<{ company: object } | null>(null);

vi.mock('#app/composables/fetch', () => ({
  useFetch: vi.fn((_url: string) => {
    return Promise.resolve({
      data: ref(mockCompanyData.value),
      error: ref(null),
    });
  }),
}));

vi.stubGlobal(
  'useFetch',
  vi.fn((_url: string) => {
    return Promise.resolve({
      data: ref(mockCompanyData.value),
      error: ref(null),
    });
  }),
);

// ---------------------------------------------------------------------------
// Mock useCookie — cart ID present so no redirect fires
// ---------------------------------------------------------------------------
const mockCartIdCookie = ref<string | null>('cart-test-001');

vi.mock('#app/composables/cookie', () => ({
  useCookie: vi.fn(() => mockCartIdCookie),
}));

vi.stubGlobal(
  'useCookie',
  vi.fn(() => mockCartIdCookie),
);

// ---------------------------------------------------------------------------
// Override useTenant for checkout mode — provides checkoutMode needed by page
// ---------------------------------------------------------------------------
// Both fields the page branches on are refs the tests drive; the page reads
// them during setup, so each test sets them before mounting.
const mockCheckoutMode = ref<'custom' | 'hosted'>('custom');
const mockIsCatalogMode = ref(false);

vi.mock('../../../app/composables/useTenant', () => ({
  useTenant: () => ({
    tenant: ref({ locale: 'en' }),
    checkoutMode: mockCheckoutMode,
    isCatalogMode: computed(() => mockIsCatalogMode.value),
    hasFeature: vi.fn(() => true),
    suspense: vi.fn().mockResolvedValue(undefined),
    tenantId: computed(() => 'test-tenant'),
    hostname: computed(() => 'test.example.com'),
    isLoading: ref(false),
    error: ref(null),
    refresh: vi.fn(),
  }),
  useTenantTheme: () => ({
    colors: computed(() => undefined),
    radius: computed(() => '0.625rem'),
    getColor: () => '',
    primaryColor: computed(() => 'oklch(0.205 0 0)'),
    secondaryColor: computed(() => 'oklch(0.97 0 0)'),
    backgroundColor: computed(() => 'oklch(1 0 0)'),
    foregroundColor: computed(() => 'oklch(0.145 0 0)'),
  }),
}));

// ---------------------------------------------------------------------------
// Mock stores
// ---------------------------------------------------------------------------
const mockFetchCheckout = vi.fn().mockResolvedValue(undefined);
// Stable mock fn instances so each test can assert on the exact mock the
// component received at mount time (avoids the tautological re-import pattern).
let mockPlaceOrder = vi.fn().mockResolvedValue(undefined);

vi.mock('../../../app/stores/checkout', () => ({
  useCheckoutStore: vi.fn(() => ({
    isLoading: false,
    isPlacingOrder: false,
    isBlacklisted: false,
    canPlaceOrder: true,
    error: null,
    errorCode: null,
    orderResult: null,
    email: '',
    identityNumber: '',
    customerOrderNumber: '',
    goodsLabel: '',
    desiredDeliveryDate: '',
    billingAddress: {},
    billingAddressId: null,
    shippingAddress: {},
    useSeparateShipping: false,
    message: '',
    paymentOptions: [],
    shippingOptions: [],
    consents: [],
    acceptedConsents: [],
    selectedPaymentId: null,
    selectedShippingId: null,
    checkout: null,
    placeOrder: (...args: Parameters<typeof mockPlaceOrder>) =>
      mockPlaceOrder(...args),
    toggleConsent: vi.fn(),
    fetchCheckout: (...args: Parameters<typeof mockFetchCheckout>) =>
      mockFetchCheckout(...args),
    prefillFromCompany: vi.fn(),
  })),
}));

type CheckoutStore = ReturnType<
  typeof import('../../../app/stores/checkout').useCheckoutStore
>;

/**
 * A checkout-store stand-in for `mockReturnValueOnce`. A Pinia `Store` also
 * carries `$state`/`$patch`/`$subscribe`, which none of these tests touch, so
 * the one widening that needs lives here rather than at each call site. The
 * fields a test varies go through `Partial<CheckoutStore>` and are checked.
 */
function checkoutStoreStub(overrides: Partial<CheckoutStore>): CheckoutStore {
  return {
    isLoading: false,
    isPlacingOrder: false,
    isBlacklisted: false,
    canPlaceOrder: true,
    error: null,
    errorCode: null,
    orderResult: null,
    email: '',
    identityNumber: '',
    customerOrderNumber: '',
    goodsLabel: '',
    desiredDeliveryDate: '',
    billingAddress: {},
    billingAddressId: null,
    shippingAddress: {},
    useSeparateShipping: false,
    message: '',
    paymentOptions: [],
    shippingOptions: [],
    consents: [],
    acceptedConsents: [],
    selectedPaymentId: null,
    selectedShippingId: null,
    checkout: null,
    toggleConsent: vi.fn(),
    prefillFromCompany: vi.fn(),
    ...overrides,
  } as unknown as CheckoutStore;
}

const mockCartStore = {
  cart: null as { items: unknown[]; summary?: unknown } | null,
  cartId: 'cart-test-001' as string | null,
  itemCount: 0,
  discountAmount: 0,
  isUpdatingLines: false,
};

vi.mock('../../../app/stores/cart', () => ({
  useCartStore: vi.fn(() => mockCartStore),
}));

const mockAuthStore = {
  isAuthenticated: false,
  isInitialized: true,
  user: null as { username: string } | null,
  salesRep: null as SalesRepProfile | null,
  fetchUser: vi.fn().mockResolvedValue(undefined),
};

vi.mock('../../../app/stores/auth', () => ({
  useAuthStore: vi.fn(() => mockAuthStore),
}));

vi.mock('#shared/constants/storage', () => ({
  COOKIE_NAMES: { CART_ID: 'cart_id' },
}));

// ---------------------------------------------------------------------------
// Stubs for child components
// ---------------------------------------------------------------------------
const stubs = {
  ...defaultMountOptions.global?.stubs,
  CheckoutCartItems: { template: '<div data-testid="checkout-cart-items" />' },
  CartEmptyState: { template: '<div />' },
  CheckoutCompanyInfo: {
    template:
      '<div data-testid="checkout-company-info" :data-buyer-email="buyerEmail" />',
    props: ['company', 'buyerEmail', 'customerOrderNumber', 'disabled'],
    emits: ['update:customerOrderNumber'],
  },
  CheckoutDeliveryInfo: {
    template: '<div data-testid="checkout-delivery-info" />',
    props: [
      'company',
      'desiredDeliveryDate',
      'goodsLabel',
      'disabled',
      'todayIso',
    ],
    emits: ['update:desiredDeliveryDate', 'update:goodsLabel'],
  },
  CheckoutSalesRepOrderer: {
    template:
      '<div data-testid="checkout-sales-rep-orderer" :data-rep-id="rep.id" :data-buyers="(buyers ?? []).map((b) => b.id).join()" :data-contact-id="contactId" :data-disabled="String(disabled)" />',
    props: ['rep', 'buyers', 'contactId', 'disabled'],
    emits: ['update:contactId'],
  },
  CheckoutInvoiceInfo: {
    template: '<div data-testid="checkout-invoice-info" />',
  },
  CheckoutAddressForm: {
    template: '<div data-testid="checkout-address-form" />',
  },
  CheckoutPaymentOptions: {
    template: '<div data-testid="checkout-payment-options" />',
  },
  CheckoutShippingOptions: {
    template: '<div data-testid="checkout-shipping-options" />',
  },
  CheckoutConsents: {
    template: '<div data-testid="checkout-consents" />',
  },
  CheckoutOrderSummary: {
    // The terms-acceptance checkbox now lives inside the summary, above the
    // button. Auto-accept on mount mirrors a buyer who ticked it, clearing the
    // page's place-order gate (acceptedTerms) the same way the real flow does.
    template:
      '<div data-testid="checkout-order-summary" :data-can-place-order="String(canPlaceOrder)" :data-subtotal="subtotal" :data-shipping-fee="shippingFee" :data-tax="tax" :data-total="total" :data-discount="discount" :data-to-pay="toPayIncVat" :data-action-label="actionLabel"><button data-testid="place-order-button" @click="$emit(\'placeOrder\')" /></div>',
    props: [
      'itemCount',
      'subtotal',
      'shippingFee',
      'tax',
      'total',
      'discount',
      'toPayIncVat',
      'canPlaceOrder',
      'isPlacingOrder',
      'termsAccepted',
      'actionLabel',
    ],
    emits: ['placeOrder', 'update:termsAccepted'],
    mounted() {
      (this as unknown as { $emit: (e: string, v: boolean) => void }).$emit(
        'update:termsAccepted',
        true,
      );
    },
  },
  Card: { template: '<div><slot /></div>' },
  CardHeader: { template: '<div><slot /></div>' },
  CardTitle: { template: '<div><slot /></div>' },
  CardContent: { template: '<div><slot /></div>' },
  Button: {
    template:
      '<button :data-testid="$attrs[\'data-testid\']" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
    props: ['disabled', 'variant'],
    emits: ['click'],
  },
  Input: { template: '<input />' },
  Label: { template: '<label><slot /></label>' },
  Checkbox: { template: '<input type="checkbox" />' },
  Loader2: { template: '<span data-testid="loader2" />' },
  Mail: { template: '<span />' },
  MapPin: { template: '<span />' },
  CreditCard: { template: '<span />' },
  Truck: { template: '<span />' },
  MessageSquare: { template: '<span />' },
  FileCheck: { template: '<span />' },
};

// ---------------------------------------------------------------------------
// Import page after mocks
// ---------------------------------------------------------------------------
const { default: CheckoutPage } =
  await import('../../../app/pages/checkout.vue');

// ---------------------------------------------------------------------------
// Mount helper — wraps in Suspense for top-level await in setup
// ---------------------------------------------------------------------------
async function mountCheckoutPage() {
  const Wrapper = defineComponent({
    components: { CheckoutPage },
    setup() {
      return () => h(Suspense, null, { default: () => h(CheckoutPage) });
    },
  });
  const wrapper = mount(Wrapper, {
    global: {
      ...defaultMountOptions.global,
      stubs,
      mocks: {
        ...defaultMountOptions.global?.mocks,
        $t: (key: string) => key,
      },
    },
  });
  await flushPromises();
  return wrapper;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('checkout page', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockCartIdCookie.value = 'cart-test-001';
    mockCartStore.cart = null;
    mockCartStore.cartId = 'cart-test-001';
    mockCartStore.itemCount = 0;
    mockCartStore.isUpdatingLines = false;
    mockShowIncVat.value = true;
    mockFetchCheckout.mockClear();
    mockPlaceOrder = vi.fn().mockResolvedValue(undefined);
    // Reset to non-company state between tests
    mockCompanyData.value = null;
    mockAuthStore.isAuthenticated = false;
    mockAuthStore.user = null;
    mockAuthStore.salesRep = null;
    mockCheckoutMode.value = 'custom';
    mockIsCatalogMode.value = false;
    mockNavigateTo.mockClear();
    mockSafeLocationRedirect.mockClear();
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({
      token: 'tok-123',
      checkoutUrl: 'https://checkout.geins.services/tok-123',
    });
  });

  describe('catalog mode', () => {
    // Only the redirect is asserted, not the absence of the page: navigateTo is
    // a resolving spy here, so setup runs on past it and the template still
    // renders. Asserting it away would be asserting the mock.
    it('redirects to the start page when mode is catalog', async () => {
      mockIsCatalogMode.value = true;

      await mountCheckoutPage();

      expect(mockNavigateTo).toHaveBeenCalledWith('/se/en/', {
        replace: true,
      });
    });

    it('renders the checkout and does not redirect in commerce mode', async () => {
      const wrapper = await mountCheckoutPage();

      expect(mockNavigateTo).not.toHaveBeenCalledWith('/se/en/', {
        replace: true,
      });
      expect(wrapper.find('[data-testid="checkout-page"]').exists()).toBe(true);
    });
  });

  describe('empty cart', () => {
    it('replaces the form with the empty state when the cart holds no lines', async () => {
      mockCartStore.cart = { items: [] };

      const wrapper = await mountCheckoutPage();

      expect(wrapper.find('[data-testid="checkout-empty"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="checkout-heading"]').exists()).toBe(
        false,
      );
      expect(
        wrapper.find('[data-testid="checkout-order-summary"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="checkout-address-form"]').exists(),
      ).toBe(false);
    });

    it('renders the form while the cart has not been read yet', async () => {
      // cart === null is "not fetched" or "the fetch failed", not "empty";
      // treating it as empty flashes the empty state on every first paint.
      mockCartStore.cart = null;

      const wrapper = await mountCheckoutPage();

      expect(wrapper.find('[data-testid="checkout-empty"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="checkout-heading"]').exists()).toBe(
        true,
      );
    });

    it('shows the empty state instead of the error when the order was rejected as EMPTY_CART', async () => {
      // The cart was emptied elsewhere, so this page's copy still has lines and
      // only the server's rejection knows better.
      mockCartStore.cart = { items: [{ id: 'line-1' }] };
      const { useCheckoutStore } = await import('../../../app/stores/checkout');
      vi.mocked(useCheckoutStore).mockReturnValueOnce(
        checkoutStoreStub({
          error: 'checkout.error.order_failed',
          errorCode: 'EMPTY_CART',
          fetchCheckout: mockFetchCheckout,
          placeOrder: mockPlaceOrder,
        } as Partial<CheckoutStore>),
      );

      const wrapper = await mountCheckoutPage();

      expect(wrapper.find('[data-testid="checkout-empty"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="checkout-error"]').exists()).toBe(
        false,
      );
    });
  });

  describe('the cart ended in another tab', () => {
    /** Mounts on a cart store and a checkout store the test can change. */
    async function mountedOnStores() {
      const cart = reactive({
        ...mockCartStore,
        cart: { items: [{ id: 'line-1' }] },
        cartEndedElsewhere: false,
      });
      const checkout = reactive(
        checkoutStoreStub({
          fetchCheckout: mockFetchCheckout,
          placeOrder: mockPlaceOrder,
          reset: vi.fn(),
        } as Partial<CheckoutStore>),
      );
      const { useCartStore } = await import('../../../app/stores/cart');
      const { useCheckoutStore } = await import('../../../app/stores/checkout');
      vi.mocked(useCartStore).mockReturnValueOnce(
        cart as unknown as ReturnType<typeof useCartStore>,
      );
      vi.mocked(useCheckoutStore).mockReturnValueOnce(checkout);
      await mountCheckoutPage();
      mockNavigateTo.mockClear();
      return { cart, checkout };
    }

    it.each([null, undefined])(
      'goes to the cart page when another tab ended the cart, then the id became %s',
      async (empty) => {
        const { cart } = await mountedOnStores();

        cart.cartEndedElsewhere = true;
        await flushPromises();
        expect(mockNavigateTo).not.toHaveBeenCalled();

        cart.cartId = empty as unknown as null;
        await flushPromises();

        expect(mockNavigateTo).toHaveBeenCalledOnce();
        expect(mockNavigateTo).toHaveBeenCalledWith('/se/en/cart', {
          replace: true,
        });
      },
    );

    it('goes to the cart page when the id emptied first and the message came after', async () => {
      const { cart } = await mountedOnStores();

      cart.cartId = null;
      await flushPromises();
      expect(mockNavigateTo).not.toHaveBeenCalled();

      cart.cartEndedElsewhere = true;
      await flushPromises();

      expect(mockNavigateTo).toHaveBeenCalledWith('/se/en/cart', {
        replace: true,
      });
    });

    it.each([null, undefined])(
      'stays when the id becomes %s with no tab saying the cart ended (a customer switch, a sign-in or out)',
      async (empty) => {
        const { cart } = await mountedOnStores();

        cart.cartId = empty as unknown as null;
        await flushPromises();

        expect(mockNavigateTo).not.toHaveBeenCalled();
      },
    );

    it('goes to the confirmation, never the cart page, after placing the order itself', async () => {
      const { cart, checkout } = await mountedOnStores();

      checkout.orderResult = { orderId: '1001', publicId: 'pub-1' };
      cart.cartId = null;
      cart.cartEndedElsewhere = true;
      await flushPromises();

      expect(mockNavigateTo).toHaveBeenCalledOnce();
      expect(mockNavigateTo).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { orderId: 'pub-1', orderNumber: '1001' },
        }),
      );
    });

    it('stays when the cart id moves to another cart', async () => {
      const { cart } = await mountedOnStores();

      cart.cartId = 'cart-test-002';
      await flushPromises();

      expect(mockNavigateTo).not.toHaveBeenCalled();
    });
  });

  describe('error banner', () => {
    it.each([
      'checkout.error.order_failed',
      'checkout.error.load_failed',
      'checkout.error.invalid_identity_number',
    ])('renders %s translated', async (key) => {
      const { useCheckoutStore } = await import('../../../app/stores/checkout');
      vi.mocked(useCheckoutStore).mockReturnValueOnce(
        checkoutStoreStub({
          error: key,
          errorCode: null,
          fetchCheckout: mockFetchCheckout,
          placeOrder: mockPlaceOrder,
        } as Partial<CheckoutStore>),
      );

      const wrapper = await mountCheckoutPage();

      expect(wrapper.find('[data-testid="checkout-error"]').text()).toBe(
        `t:${key}`,
      );
    });
  });

  describe('checkout mode', () => {
    // In hosted mode the checkout is not ours to render: the page trades the
    // cart id for a token during setup and hands the buyer to Geins.
    it('posts the cart id and redirects to the hosted checkout when checkoutMode is hosted', async () => {
      mockCheckoutMode.value = 'hosted';

      const wrapper = await mountCheckoutPage();

      expect(mockFetch).toHaveBeenCalledWith('/api/checkout/token', {
        method: 'POST',
        body: { cartId: 'cart-test-001' },
      });
      expect(mockSafeLocationRedirect).toHaveBeenCalledWith(
        'https://checkout.geins.services/tok-123',
      );
      expect(wrapper.find('[data-testid="checkout-hosted"]').exists()).toBe(
        true,
      );
      expect(
        wrapper.find('[data-testid="checkout-redirecting"]').exists(),
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="checkout-address-form"]').exists(),
      ).toBe(false);
    });

    it('shows the redirect error when the token call fails', async () => {
      mockCheckoutMode.value = 'hosted';
      mockFetch.mockRejectedValue(new Error('token service down'));

      const wrapper = await mountCheckoutPage();

      expect(mockSafeLocationRedirect).not.toHaveBeenCalled();
      expect(
        wrapper.find('[data-testid="checkout-redirect-error"]').exists(),
      ).toBe(true);
    });

    it('renders the in-app form and requests no token when checkoutMode is custom', async () => {
      const wrapper = await mountCheckoutPage();

      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockSafeLocationRedirect).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="checkout-hosted"]').exists()).toBe(
        false,
      );
      expect(
        wrapper.find('[data-testid="checkout-address-form"]').exists(),
      ).toBe(true);
    });
  });

  it('renders checkout page container', async () => {
    const wrapper = await mountCheckoutPage();
    expect(wrapper.find('[data-testid="checkout-page"]').exists()).toBe(true);
  });

  it('renders checkout heading with checkout.heading i18n key', async () => {
    const wrapper = await mountCheckoutPage();
    const heading = wrapper.find('[data-testid="checkout-heading"]');
    expect(heading.exists()).toBe(true);
    expect(heading.text()).toContain('checkout.heading');
  });

  it('does not render request-quote-button', async () => {
    const wrapper = await mountCheckoutPage();
    expect(wrapper.find('[data-testid="request-quote-button"]').exists()).toBe(
      false,
    );
  });

  it('holds the order while a configured line is still changing', async () => {
    mockCartStore.isUpdatingLines = true;

    const wrapper = await mountCheckoutPage();

    expect(
      wrapper
        .find('[data-testid="checkout-order-summary"]')
        .attributes('data-can-place-order'),
    ).toBe('false');
    await wrapper.find('[data-testid="place-order-button"]').trigger('click');
    await flushPromises();
    expect(mockPlaceOrder).not.toHaveBeenCalled();
  });

  it('offers the order when no line is changing', async () => {
    const wrapper = await mountCheckoutPage();

    expect(
      wrapper
        .find('[data-testid="checkout-order-summary"]')
        .attributes('data-can-place-order'),
    ).toBe('true');
  });

  describe('leaving the page', () => {
    it('clears the checkout fields once the page is left after a placed order', async () => {
      const reset = vi.fn();
      const { useCheckoutStore } = await import('../../../app/stores/checkout');
      vi.mocked(useCheckoutStore).mockReturnValueOnce(
        checkoutStoreStub({
          customerOrderNumber: 'PO-1',
          orderResult: { orderId: '1001', publicId: 'pub-1' },
          fetchCheckout: mockFetchCheckout,
          reset,
        }),
      );

      const wrapper = await mountCheckoutPage();
      expect(reset).not.toHaveBeenCalled();

      wrapper.unmount();
      expect(reset).toHaveBeenCalledOnce();
    });

    it('keeps the checkout fields when the page is left without an order', async () => {
      const reset = vi.fn();
      const { useCheckoutStore } = await import('../../../app/stores/checkout');
      vi.mocked(useCheckoutStore).mockReturnValueOnce(
        checkoutStoreStub({
          customerOrderNumber: 'PO-1',
          error: 'checkout.error.order_failed',
          fetchCheckout: mockFetchCheckout,
          reset,
        }),
      );

      const wrapper = await mountCheckoutPage();
      wrapper.unmount();
      expect(reset).not.toHaveBeenCalled();
    });
  });

  it('calls fetchCheckout on load when cart cookie is present', async () => {
    await mountCheckoutPage();
    expect(mockFetchCheckout).toHaveBeenCalledWith('cart-test-001');
  });

  it('allows handlePlaceOrder when customerOrderNumber is empty for a company user (PO optional)', async () => {
    // Company user context: billingAddressId is set (simulating prefillFromCompany)
    // with an empty customerOrderNumber. The PO number is optional, so with terms
    // auto-accepted the order places successfully.
    const { useCheckoutStore } = await import('../../../app/stores/checkout');
    vi.mocked(useCheckoutStore).mockReturnValueOnce(
      checkoutStoreStub({
        isLoading: false,
        isPlacingOrder: false,
        isBlacklisted: false,
        canPlaceOrder: true,
        error: null,
        orderResult: null,
        email: 'buyer@company.com',
        identityNumber: '',
        customerOrderNumber: '',
        goodsLabel: '',
        desiredDeliveryDate: '',
        billingAddressId: 'addr-b2b-1',
        useSeparateShipping: false,
        message: '',
        paymentOptions: [],
        shippingOptions: [],
        consents: [],
        acceptedConsents: [],
        selectedPaymentId: 1,
        selectedShippingId: 1,
        checkout: null,
        placeOrder: mockPlaceOrder,
        toggleConsent: vi.fn(),
        fetchCheckout: mockFetchCheckout,
        prefillFromCompany: vi.fn(),
      }),
    );

    mockAuthStore.isAuthenticated = true;
    mockAuthStore.user = { username: 'buyer@company.com' };
    mockCompanyData.value = {
      company: {
        id: 'c1',
        name: 'Acme AB',
        addresses: [],
      },
    };

    const wrapper = await mountCheckoutPage();

    const placeOrderButton = wrapper.find('[data-testid="place-order-button"]');
    await placeOrderButton.trigger('click');
    await flushPromises();
    expect(mockPlaceOrder).toHaveBeenCalled();
  });

  it('allows a company user with customerOrderNumber and billingAddressId to place an order', async () => {
    // B2B happy path: billingAddressId is set, customerOrderNumber is non-empty,
    // and terms are accepted. All gates pass and placeOrder is called.
    const { useCheckoutStore } = await import('../../../app/stores/checkout');
    vi.mocked(useCheckoutStore).mockReturnValueOnce(
      checkoutStoreStub({
        isLoading: false,
        isPlacingOrder: false,
        isBlacklisted: false,
        canPlaceOrder: true,
        error: null,
        orderResult: null,
        email: 'buyer@company.com',
        identityNumber: '',
        customerOrderNumber: 'PO-B2B-001',
        goodsLabel: '',
        desiredDeliveryDate: '',
        billingAddressId: 'addr-b2b-1',
        useSeparateShipping: false,
        message: '',
        paymentOptions: [],
        shippingOptions: [],
        consents: [],
        acceptedConsents: [],
        selectedPaymentId: 1,
        selectedShippingId: 1,
        checkout: null,
        placeOrder: mockPlaceOrder,
        toggleConsent: vi.fn(),
        fetchCheckout: mockFetchCheckout,
        prefillFromCompany: vi.fn(),
      }),
    );

    mockAuthStore.isAuthenticated = true;
    mockAuthStore.user = { username: 'buyer@company.com' };
    mockCompanyData.value = {
      company: {
        id: 'c1',
        name: 'Acme AB',
        addresses: [],
      },
    };

    const wrapper = await mountCheckoutPage();

    const placeOrderButton = wrapper.find('[data-testid="place-order-button"]');
    await placeOrderButton.trigger('click');
    await flushPromises();
    expect(mockPlaceOrder).toHaveBeenCalled();
  });

  it('allows a non-company user to place an order with empty customerOrderNumber', async () => {
    // Non-company user: isAuthenticated=false (default), so isCompanyUser is
    // false. The PO gate must NOT fire — placeOrder should be called when
    // canPlaceOrder is true and terms are accepted.
    const { useCheckoutStore } = await import('../../../app/stores/checkout');
    vi.mocked(useCheckoutStore).mockReturnValueOnce(
      checkoutStoreStub({
        isLoading: false,
        isPlacingOrder: false,
        isBlacklisted: false,
        canPlaceOrder: true,
        error: null,
        orderResult: null,
        email: 'consumer@example.com',
        identityNumber: '',
        customerOrderNumber: '',
        goodsLabel: '',
        desiredDeliveryDate: '',
        useSeparateShipping: false,
        message: '',
        paymentOptions: [],
        shippingOptions: [],
        consents: [],
        acceptedConsents: [],
        selectedPaymentId: 1,
        selectedShippingId: 1,
        checkout: null,
        placeOrder: mockPlaceOrder,
        toggleConsent: vi.fn(),
        fetchCheckout: mockFetchCheckout,
        prefillFromCompany: vi.fn(),
      }),
    );

    const wrapper = await mountCheckoutPage();

    const placeOrderButton = wrapper.find('[data-testid="place-order-button"]');
    await placeOrderButton.trigger('click');
    await flushPromises();
    expect(mockPlaceOrder).toHaveBeenCalled();
  });

  it('calls placeOrder when customerOrderNumber is present and canPlaceOrder is true', async () => {
    // The shared CheckoutOrderSummary stub auto-accepts terms on mount, and
    // the store mock provides a non-empty customerOrderNumber, so all gates
    // pass and placeOrder is called.
    const { useCheckoutStore } = await import('../../../app/stores/checkout');
    vi.mocked(useCheckoutStore).mockReturnValueOnce(
      checkoutStoreStub({
        isLoading: false,
        isPlacingOrder: false,
        isBlacklisted: false,
        canPlaceOrder: true,
        error: null,
        orderResult: null,
        email: 'buyer@example.com',
        identityNumber: '',
        customerOrderNumber: 'PO-TEST',
        goodsLabel: '',
        desiredDeliveryDate: '',
        useSeparateShipping: false,
        message: '',
        paymentOptions: [],
        shippingOptions: [],
        consents: [],
        acceptedConsents: [],
        selectedPaymentId: 1,
        selectedShippingId: 1,
        checkout: null,
        placeOrder: mockPlaceOrder,
        toggleConsent: vi.fn(),
        fetchCheckout: mockFetchCheckout,
        prefillFromCompany: vi.fn(),
      }),
    );

    const wrapper = await mountCheckoutPage();

    const placeOrderButton = wrapper.find('[data-testid="place-order-button"]');
    await placeOrderButton.trigger('click');
    await flushPromises();
    expect(mockPlaceOrder).toHaveBeenCalled();
  });

  describe('summary follows the VAT choice', () => {
    function cartWithSummary() {
      return {
        items: [{ id: '1' }],
        summary: {
          subTotal: {
            sellingPriceIncVatFormatted: '250,00 kr',
            sellingPriceExVatFormatted: '200,00 kr',
          },
          shipping: {
            feeIncVatFormatted: '62,50 kr',
            feeExVatFormatted: '50,00 kr',
          },
          total: {
            sellingPriceIncVatFormatted: '312,50 kr',
            sellingPriceExVatFormatted: '250,00 kr',
            vatFormatted: '62,50 kr',
            currency: { code: 'SEK' },
          },
          fixedAmountDiscountIncVat: 25,
          fixedAmountDiscountExVat: 20,
        },
      };
    }

    async function summaryAttrs() {
      mockCartStore.cart = cartWithSummary();
      mockCartStore.itemCount = 1;
      const wrapper = await mountCheckoutPage();
      return wrapper
        .find('[data-testid="checkout-order-summary"]')
        .attributes();
    }

    it('passes the inc-VAT amounts when inc is chosen', async () => {
      mockShowIncVat.value = true;
      const attrs = await summaryAttrs();

      expect(attrs['data-subtotal']).toBe('250,00 kr');
      expect(attrs['data-shipping-fee']).toBe('62,50 kr');
      expect(attrs['data-total']).toBe('312,50 kr');
      expect(attrs['data-tax']).toBe('62,50 kr');
      expect(attrs['data-discount']).toMatch(/25/);
    });

    it('passes the ex-VAT amounts when ex is chosen', async () => {
      mockShowIncVat.value = false;
      const attrs = await summaryAttrs();

      expect(attrs['data-subtotal']).toBe('200,00 kr');
      expect(attrs['data-shipping-fee']).toBe('50,00 kr');
      expect(attrs['data-total']).toBe('250,00 kr');
      // VAT is one number in both modes.
      expect(attrs['data-tax']).toBe('62,50 kr');
      expect(attrs['data-discount']).toMatch(/20/);
      expect(attrs['data-discount']).not.toMatch(/25/);
    });

    it.each([true, false])(
      'hands the summary the inc-VAT total to pay (incl. VAT chosen: %s)',
      async (incVat) => {
        mockShowIncVat.value = incVat;
        const cart = cartWithSummary();
        Object.assign(cart.summary.total, { sellingPriceIncVat: 312.5 });
        mockCartStore.cart = cart;
        mockCartStore.itemCount = 1;
        const wrapper = await mountCheckoutPage();

        expect(
          wrapper
            .find('[data-testid="checkout-order-summary"]')
            .attributes('data-to-pay'),
        ).toBe('312,50 kr');
      },
    );

    it.each([0, undefined])(
      'hands the summary no amount to pay when the inc total is %s',
      async (sellingPriceIncVat) => {
        mockShowIncVat.value = false;
        const cart = cartWithSummary();
        Object.assign(cart.summary.total, { sellingPriceIncVat });
        mockCartStore.cart = cart;
        mockCartStore.itemCount = 1;
        const wrapper = await mountCheckoutPage();

        expect(
          wrapper
            .find('[data-testid="checkout-order-summary"]')
            .attributes('data-to-pay'),
        ).toBeUndefined();
      },
    );

    it('shows nothing rather than the inc amount when an ex amount is missing', async () => {
      mockShowIncVat.value = false;
      const cart = cartWithSummary();
      cart.summary.total = {
        sellingPriceIncVatFormatted: '312,50 kr',
        vatFormatted: '62,50 kr',
        currency: { code: 'SEK' },
      } as typeof cart.summary.total;
      mockCartStore.cart = cart;
      mockCartStore.itemCount = 1;
      const wrapper = await mountCheckoutPage();

      expect(
        wrapper
          .find('[data-testid="checkout-order-summary"]')
          .attributes('data-total') ?? '',
      ).toBe('');
    });
  });
  describe('rep customer session', () => {
    const COMPANY = { id: 'c1', name: 'Acme AB', addresses: [] };

    function rep(
      sessionCompany: SalesRepProfile['sessionCompany'],
    ): SalesRepProfile {
      return {
        id: 'rep-2',
        name: 'Rita Rep',
        email: 'rita@agent.example',
        organization: { id: 'org-2', name: 'Test Agent AB', type: 'AGENT' },
        buysForOwnCompany: false,
        sessionCompany,
      };
    }

    function signedInAs(
      username: string,
      salesRep: SalesRepProfile | null,
    ): void {
      mockAuthStore.isAuthenticated = true;
      mockAuthStore.user = { username };
      mockAuthStore.salesRep = salesRep;
      mockCompanyData.value = { company: COMPANY };
      mockCartStore.cart = { items: [{ id: 'line-1' }] };
    }

    const notice = (wrapper: Awaited<ReturnType<typeof mountCheckoutPage>>) =>
      wrapper.find('[data-testid="checkout-sales-rep-notice"]');

    it('names the customer and its number above the heading', async () => {
      signedInAs(
        'rita@agent.example',
        rep({ id: 'c1', name: 'Acme AB', customerNumber: '888888' }),
      );

      const wrapper = await mountCheckoutPage();

      expect(notice(wrapper).text()).toContain(
        'sales_rep.checkout.notice(Acme AB)',
      );
      expect(notice(wrapper).text()).toContain(
        'sales_rep.customer_number(888888)',
      );
      const html = wrapper.html();
      expect(html.indexOf('checkout-sales-rep-notice')).toBeLessThan(
        html.indexOf('data-testid="checkout-heading"'),
      );
    });

    it('leaves the number out when the customer has none', async () => {
      signedInAs(
        'rita@agent.example',
        rep({ id: 'c1', name: 'Acme AB', customerNumber: null }),
      );

      const wrapper = await mountCheckoutPage();

      expect(notice(wrapper).exists()).toBe(true);
      expect(notice(wrapper).text()).not.toContain('sales_rep.customer_number');
    });

    it('shows the rep as orderer, no buyer on the company card, and the customer on the button', async () => {
      signedInAs(
        'rita@agent.example',
        rep({ id: 'c1', name: 'Acme AB', customerNumber: '888888' }),
      );

      const wrapper = await mountCheckoutPage();

      expect(
        wrapper
          .find('[data-testid="checkout-sales-rep-orderer"]')
          .attributes('data-rep-id'),
      ).toBe('rep-2');
      expect(
        wrapper
          .find('[data-testid="checkout-company-info"]')
          .attributes('data-buyer-email'),
      ).toBeUndefined();
      expect(
        wrapper
          .find('[data-testid="checkout-order-summary"]')
          .attributes('data-action-label'),
      ).toBe('sales_rep.checkout.place_order_for(Acme AB)');
    });

    it("offers the company's buyers as contact and keeps the choice in the store", async () => {
      signedInAs(
        'rita@agent.example',
        rep({ id: 'c1', name: 'Acme AB', customerNumber: '888888' }),
      );
      mockCompanyData.value = {
        company: {
          ...COMPANY,
          buyers: [{ id: 'anna@acme.example' }, { id: 'bo@acme.example' }],
        },
      };
      const store = checkoutStoreStub({
        contactId: 'bo@acme.example',
        fetchCheckout: mockFetchCheckout,
        placeOrder: mockPlaceOrder,
      } as Partial<CheckoutStore>);
      const { useCheckoutStore } = await import('../../../app/stores/checkout');
      vi.mocked(useCheckoutStore).mockReturnValueOnce(store);

      const wrapper = await mountCheckoutPage();
      const orderer = wrapper.find(
        '[data-testid="checkout-sales-rep-orderer"]',
      );

      expect(orderer.attributes('data-buyers')).toBe(
        'anna@acme.example,bo@acme.example',
      );
      expect(orderer.attributes('data-contact-id')).toBe('bo@acme.example');
      expect(orderer.attributes('data-disabled')).toBe('false');
      wrapper
        .findComponent(stubs.CheckoutSalesRepOrderer)
        .vm.$emit('update:contactId', 'anna@acme.example');
      expect(store.contactId).toBe('anna@acme.example');
    });

    describe('saving the order for its confirmation', () => {
      beforeEach(() => {
        sessionStorage.clear();
      });

      /** Mounts with a store the test can place the order on. */
      async function placedWith(contactId: string): Promise<void> {
        const store = reactive(
          checkoutStoreStub({
            contactId,
            fetchCheckout: mockFetchCheckout,
            placeOrder: mockPlaceOrder,
            reset: vi.fn(),
          } as Partial<CheckoutStore>),
        );
        const { useCheckoutStore } =
          await import('../../../app/stores/checkout');
        vi.mocked(useCheckoutStore).mockReturnValueOnce(store);
        await mountCheckoutPage();
        store.orderResult = { orderId: '1001', publicId: 'pub-1' };
        await flushPromises();
      }

      const savedOrders = () =>
        JSON.parse(sessionStorage.getItem(PLACED_ORDERS_KEY) ?? '{}');

      it('saves the customer and the contact by name under the order', async () => {
        signedInAs(
          'rita@agent.example',
          rep({ id: 'c1', name: 'Acme AB', customerNumber: '888888' }),
        );
        mockCompanyData.value = {
          company: {
            ...COMPANY,
            buyers: [
              { id: 'anna@acme.example', firstName: 'Anna', lastName: 'Berg' },
              { id: 'bo@acme.example', firstName: 'Bo', lastName: 'Ek' },
            ],
          },
        };

        await placedWith('bo@acme.example');

        expect(savedOrders()).toEqual({
          'pub-1': { customer: 'Acme AB', contact: 'Bo Ek' },
        });
        expect(mockNavigateTo).toHaveBeenCalledWith(
          expect.objectContaining({
            query: { orderId: 'pub-1', orderNumber: '1001' },
          }),
        );
      });

      it('saves no contact when none was chosen', async () => {
        signedInAs(
          'rita@agent.example',
          rep({ id: 'c1', name: 'Acme AB', customerNumber: '888888' }),
        );

        await placedWith('');

        expect(savedOrders()).toEqual({
          'pub-1': { customer: 'Acme AB', contact: null },
        });
      });

      it.each([
        ['a buyer', null],
        ['a rep buying for their own company', rep(null)],
      ])('saves nothing for %s', async (_who, salesRep) => {
        signedInAs('buyer@company.com', salesRep);

        await placedWith('');

        expect(savedOrders()).toEqual({});
        expect(mockNavigateTo).toHaveBeenCalledWith(
          expect.objectContaining({
            query: { orderId: 'pub-1', orderNumber: '1001' },
          }),
        );
      });
    });

    it.each([
      ['a buyer', null],
      ['a rep buying for their own company', rep(null)],
    ])('leaves the checkout as it is for %s', async (_who, salesRep) => {
      signedInAs('buyer@company.com', salesRep);

      const wrapper = await mountCheckoutPage();

      expect(notice(wrapper).exists()).toBe(false);
      expect(
        wrapper.find('[data-testid="checkout-sales-rep-orderer"]').exists(),
      ).toBe(false);
      expect(
        wrapper
          .find('[data-testid="checkout-company-info"]')
          .attributes('data-buyer-email'),
      ).toBe('buyer@company.com');
      expect(
        wrapper
          .find('[data-testid="checkout-order-summary"]')
          .attributes('data-action-label'),
      ).toBeUndefined();
    });

    it('shows no notice over an empty cart', async () => {
      signedInAs(
        'rita@agent.example',
        rep({ id: 'c1', name: 'Acme AB', customerNumber: '888888' }),
      );
      mockCartStore.cart = { items: [] };

      const wrapper = await mountCheckoutPage();

      expect(wrapper.find('[data-testid="checkout-empty"]').exists()).toBe(
        true,
      );
      expect(notice(wrapper).exists()).toBe(false);
    });

    it('shows no notice while handing over to a hosted checkout', async () => {
      signedInAs(
        'rita@agent.example',
        rep({ id: 'c1', name: 'Acme AB', customerNumber: '888888' }),
      );
      mockCheckoutMode.value = 'hosted';

      const wrapper = await mountCheckoutPage();

      expect(wrapper.find('[data-testid="checkout-hosted"]').exists()).toBe(
        true,
      );
      expect(notice(wrapper).exists()).toBe(false);
    });
  });
});
