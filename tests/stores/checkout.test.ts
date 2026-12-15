import { describe, it, expect, vi, beforeEach, assert } from 'vitest';
import { ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { CheckoutStatus } from '@geins/types';
import type {
  CheckoutType,
  AddressInputType,
  PaymentOptionType,
  ShippingOptionType,
  ConsentType,
  CreateOrderResponseType,
} from '#shared/types/commerce';

// Mock $fetch at module level. The signature is the one the store calls it
// with, so both the arguments and every `mock.calls` read are checked.
type CheckoutFetchOptions = {
  method?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
};
type CheckoutFetch = (
  url: string,
  options?: CheckoutFetchOptions,
) => Promise<unknown>;

let mockFetchImpl = vi.fn<CheckoutFetch>();

vi.mock('#app/composables/fetch', () => ({
  $fetch: (...args: Parameters<CheckoutFetch>) => mockFetchImpl(...args),
}));

vi.stubGlobal('$fetch', (...args: Parameters<CheckoutFetch>) =>
  mockFetchImpl(...args),
);

// Route the SSR-aware internalFetch helper to the same mock so tests can
// inspect calls without caring about cookie forwarding.
vi.mock('~/utils/internal-fetch', () => ({
  internalFetch: (...args: Parameters<CheckoutFetch>) => mockFetchImpl(...args),
}));

// Mock useCookie for cart store dependency
// A real ref, as `useCookie` returns: the cart store sets `.value` on it.
const mockCartIdRef = ref<string | null>('cart-abc');
vi.mock('#app/composables/cookie', () => ({
  useCookie: vi.fn(() => mockCartIdRef),
}));

// Import stores after mocks
const { useCheckoutStore } = await import('../../app/stores/checkout');
const { useCartStore } = await import('../../app/stores/cart');
const { useAuthStore } = await import('../../app/stores/auth');

// Mock logger used by auth store
vi.mock('~/utils/logger', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const mockAddress: AddressInputType = {
  firstName: 'Jane',
  lastName: 'Doe',
  addressLine1: 'Main St 1',
  city: 'Stockholm',
  country: 'SE',
  zip: '11122',
};

const mockPaymentOptions: PaymentOptionType[] = [
  {
    id: 1,
    displayName: 'Card',
    feeIncVat: 0,
    feeExVat: 0,
    isDefault: false,
    isSelected: false,
  },
  {
    id: 2,
    displayName: 'Invoice',
    feeIncVat: 29,
    feeExVat: 23.2,
    isDefault: true,
    isSelected: false,
  },
];

const mockShippingOptions: ShippingOptionType[] = [
  {
    id: 10,
    displayName: 'Standard',
    feeIncVat: 49,
    feeExVat: 39.2,
    isDefault: true,
    isSelected: false,
    amountLeftToFreeShipping: 200,
  },
  {
    id: 11,
    displayName: 'Express',
    feeIncVat: 99,
    feeExVat: 79.2,
    isDefault: false,
    isSelected: false,
    amountLeftToFreeShipping: 0,
  },
];

const mockConsents: ConsentType[] = [
  {
    type: 'newsletter',
    name: 'Newsletter',
    description: 'Subscribe',
    checked: false,
    autoAccept: false,
  },
  {
    type: 'terms',
    name: 'Terms',
    description: 'Accept terms',
    checked: false,
    autoAccept: true,
  },
];

const mockCheckout: CheckoutType = {
  email: 'checkout@example.com',
  billingAddress: {
    firstName: 'Jane',
    lastName: 'Doe',
    addressLine1: 'Main St 1',
    city: 'Stockholm',
    country: 'SE',
    zip: '11122',
  },
  shippingAddress: {
    firstName: 'Jane',
    lastName: 'Doe',
    addressLine1: 'Main St 1',
    city: 'Stockholm',
    country: 'SE',
    zip: '11122',
  },
  paymentOptions: mockPaymentOptions,
  shippingOptions: mockShippingOptions,
  consents: mockConsents,
  checkoutStatus: CheckoutStatus.OK,
};

const mockOrderResponse: CreateOrderResponseType = {
  created: true,
  orderId: 'order-999',
  publicId: 'pub-999',
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useCheckoutStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockFetchImpl = vi.fn<CheckoutFetch>();
    vi.stubGlobal('$fetch', (...args: Parameters<CheckoutFetch>) =>
      mockFetchImpl(...args),
    );
    mockCartIdRef.value = 'cart-abc';
  });

  describe('initial state', () => {
    it('has correct initial state', () => {
      const store = useCheckoutStore();

      expect(store.checkout).toBeNull();
      expect(store.billingAddress).toEqual({
        firstName: '',
        lastName: '',
        addressLine1: '',
        addressLine2: '',
        addressLine3: '',
        entryCode: '',
        careOf: '',
        city: '',
        state: '',
        country: '',
        zip: '',
        company: '',
        mobile: '',
        phone: '',
      });
      expect(store.shippingAddress).toEqual({
        firstName: '',
        lastName: '',
        addressLine1: '',
        addressLine2: '',
        addressLine3: '',
        entryCode: '',
        careOf: '',
        city: '',
        state: '',
        country: '',
        zip: '',
        company: '',
        mobile: '',
        phone: '',
      });
      expect(store.useSeparateShipping).toBe(false);
      expect(store.selectedPaymentId).toBeNull();
      expect(store.selectedShippingId).toBeNull();
      expect(store.email).toBe('');
      expect(store.identityNumber).toBe('');
      expect(store.message).toBe('');
      expect(store.acceptedConsents).toEqual([]);
      expect(store.isLoading).toBe(false);
      expect(store.isPlacingOrder).toBe(false);
      expect(store.error).toBeNull();
      expect(store.orderResult).toBeNull();
    });
  });

  describe('fetchCheckout', () => {
    it('populates checkout data from API response', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.checkout).toEqual(mockCheckout);
      expect(mockFetchImpl).toHaveBeenCalledWith('/api/checkout', {
        query: { cartId: 'cart-abc' },
      });
    });

    it('pre-fills email from checkout response', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.email).toBe('checkout@example.com');
    });

    it('pre-fills email from auth user when checkout has no email', async () => {
      const checkoutWithoutEmail = { ...mockCheckout, email: undefined };
      mockFetchImpl.mockResolvedValueOnce(checkoutWithoutEmail);

      const authStore = useAuthStore();
      authStore.user = {
        authenticated: true,
        userId: '1',
        username: 'auth@example.com',
      };

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.email).toBe('auth@example.com');
    });

    it('auto-selects default payment option', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.selectedPaymentId).toBe(2); // isDefault: true
    });

    it('auto-selects default shipping option', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.selectedShippingId).toBe(10); // isDefault: true
    });

    it('selects first payment option when none is default', async () => {
      const checkout = {
        ...mockCheckout,
        paymentOptions: mockPaymentOptions.map((o) => ({
          ...o,
          isDefault: false,
          isSelected: false,
        })),
      };
      mockFetchImpl.mockResolvedValueOnce(checkout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.selectedPaymentId).toBe(1); // first option
    });

    it('pre-fills addresses from response', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.billingAddress.firstName).toBe('Jane');
      expect(store.billingAddress.lastName).toBe('Doe');
      expect(store.billingAddress.city).toBe('Stockholm');
    });

    it('sets error on failure', async () => {
      mockFetchImpl.mockRejectedValueOnce(new Error('Network error'));

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.error).toBe('checkout.error.load_failed');
      expect(store.isLoading).toBe(false);
    });

    it('handles fresh checkout with no addresses', async () => {
      const freshCheckout: CheckoutType = {
        paymentOptions: mockPaymentOptions,
        shippingOptions: mockShippingOptions,
        consents: [],
        checkoutStatus: CheckoutStatus.OK,
      };
      mockFetchImpl.mockResolvedValueOnce(freshCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.billingAddress.firstName).toBe('');
      expect(store.email).toBe('');
    });

    it('handles empty payment and shipping options', async () => {
      const checkout: CheckoutType = {
        ...mockCheckout,
        paymentOptions: [],
        shippingOptions: [],
      };
      mockFetchImpl.mockResolvedValueOnce(checkout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.selectedPaymentId).toBeNull();
      expect(store.selectedShippingId).toBeNull();
      expect(store.paymentOptions).toEqual([]);
      expect(store.shippingOptions).toEqual([]);
    });

    it('detects CUSTOMER_BLACKLISTED status', async () => {
      const checkout: CheckoutType = {
        ...mockCheckout,
        checkoutStatus: CheckoutStatus.CUSTOMER_BLACKLISTED,
      };
      mockFetchImpl.mockResolvedValueOnce(checkout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.isBlacklisted).toBe(true);
    });

    it('auto-accepts consents with autoAccept flag', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');

      expect(store.acceptedConsents).toContain('terms');
      expect(store.acceptedConsents).not.toContain('newsletter');
    });
  });

  describe('toggleConsent', () => {
    it('adds consent type when not accepted', () => {
      const store = useCheckoutStore();
      store.toggleConsent('newsletter');

      expect(store.acceptedConsents).toContain('newsletter');
    });

    it('removes consent type when already accepted', () => {
      const store = useCheckoutStore();
      store.acceptedConsents = ['newsletter', 'terms'];
      store.toggleConsent('newsletter');

      expect(store.acceptedConsents).not.toContain('newsletter');
      expect(store.acceptedConsents).toContain('terms');
    });
  });

  describe('placeOrder', () => {
    it('sends correct body shape to API', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;
      store.message = 'Leave at door';
      store.acceptedConsents = ['terms'];

      await store.placeOrder('cart-abc');

      expect(mockFetchImpl).toHaveBeenCalledWith('/api/checkout/create-order', {
        method: 'POST',
        body: {
          cartId: 'cart-abc',
          email: 'order@example.com',
          paymentId: 2,
          shippingId: 10,
          message: 'Leave at door',
          acceptedConsents: ['terms'],
          billingAddress: mockAddress,
          // shippingAddress is intentionally omitted when not separate;
          // Geins reuses the billing address for delivery in that case.
          identityNumber: undefined,
          customerOrderNumber: undefined,
          goodsLabel: undefined,
          desiredDeliveryDate: undefined,
        },
      });
    });

    it("sends the rep's chosen contact person as contactId", async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'rep@agent.example';
      store.billingAddressId = '42';
      store.contactId = 'buyer@company.example';

      await store.placeOrder('cart-abc');

      const callBody = mockFetchImpl.mock.calls[0]?.[1]?.body;
      assert.isDefined(callBody);
      expect(callBody.contactId).toBe('buyer@company.example');
    });

    it('sends no contactId when no contact person is chosen', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'rep@agent.example';
      store.billingAddressId = '42';

      await store.placeOrder('cart-abc');

      const callBody = mockFetchImpl.mock.calls[0]?.[1]?.body;
      assert.isDefined(callBody);
      expect(callBody.contactId).toBeUndefined();
    });

    it('uses separate shipping address when enabled', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const separateAddress: AddressInputType = {
        firstName: 'John',
        lastName: 'Smith',
        addressLine1: 'Other St 5',
        city: 'Gothenburg',
        country: 'SE',
        zip: '41101',
      };

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.shippingAddress = { ...separateAddress };
      store.useSeparateShipping = true;
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      const callBody = mockFetchImpl.mock.calls[0]?.[1]?.body;
      assert.isDefined(callBody);
      expect(callBody.shippingAddress).toEqual(separateAddress);
      expect(callBody.billingAddress).toEqual(mockAddress);
    });

    it('sends billingAddressId instead of billingAddress for company checkout', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      // Object kept around for display, id is what gets sent
      store.billingAddress = { ...mockAddress };
      store.billingAddressId = '42';
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      const callBody = mockFetchImpl.mock.calls[0]?.[1]?.body;
      assert.isDefined(callBody);
      expect(callBody.billingAddressId).toBe('42');
      expect(callBody.billingAddress).toBeUndefined();
    });

    it('sends shippingAddressId for company checkout with separate shipping', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.billingAddressId = '42';
      store.shippingAddress = { ...mockAddress };
      store.shippingAddressId = '99';
      store.useSeparateShipping = true;
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      const callBody = mockFetchImpl.mock.calls[0]?.[1]?.body;
      assert.isDefined(callBody);
      expect(callBody.shippingAddressId).toBe('99');
      expect(callBody.shippingAddress).toBeUndefined();
    });

    it('sets orderResult on success', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      expect(store.orderResult).toEqual({
        orderId: 'order-999',
        publicId: 'pub-999',
      });
    });

    it('clears cart store on success', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const cartStore = useCartStore();
      cartStore.cart = { id: 'cart-abc' } as never;

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      expect(cartStore.cart).toBeNull();
      expect(cartStore.cartId).toBeNull();
    });

    it('tells other tabs the cart ended, once the order is there to go to', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);
      const store = useCheckoutStore();
      const announced: unknown[] = [];
      useCartStore().announceTo((cartId) =>
        announced.push({ cartId, orderResult: store.orderResult }),
      );
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      expect(announced).toEqual([
        {
          cartId: null,
          orderResult: { orderId: 'order-999', publicId: 'pub-999' },
        },
      ]);
    });

    it('tells other tabs nothing when the order fails', async () => {
      mockFetchImpl.mockRejectedValueOnce(new Error('Payment failed'));
      const announce = vi.fn();
      useCartStore().announceTo(announce);
      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      expect(announce).not.toHaveBeenCalled();
    });

    it('sets error on failure', async () => {
      mockFetchImpl.mockRejectedValueOnce(new Error('Payment failed'));

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      await store.placeOrder('cart-abc');

      expect(store.error).toBe('checkout.error.order_failed');
      expect(store.errorCode).toBeNull();
      expect(store.isPlacingOrder).toBe(false);
      expect(store.orderResult).toBeNull();
    });

    it('keeps the server error code so the page can act on it', async () => {
      // The shape $fetch rejects with: the response body under `data`, and the
      // handler's own payload under `data.data`.
      mockFetchImpl.mockRejectedValueOnce(
        Object.assign(new Error('Conflict'), {
          data: { statusCode: 409, data: { code: 'EMPTY_CART' } },
        }),
      );

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      await store.placeOrder('cart-abc');

      expect(store.errorCode).toBe('EMPTY_CART');
    });

    it('holds the generic reason as a key for a refused order', async () => {
      mockFetchImpl.mockRejectedValueOnce(
        Object.assign(new Error('Bad Request'), {
          data: { statusCode: 400, data: { code: 'ORDER_FAILED' } },
        }),
      );

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      await store.placeOrder('cart-abc');

      expect(store.error).toBe('checkout.error.order_failed');
      expect(store.errorCode).toBe('ORDER_FAILED');
    });

    it('holds the generic reason for a code it does not know', async () => {
      mockFetchImpl.mockRejectedValueOnce(
        Object.assign(new Error('Teapot'), {
          data: { statusCode: 418, data: { code: 'SOMETHING_NEW' } },
        }),
      );

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      await store.placeOrder('cart-abc');

      expect(store.error).toBe('checkout.error.order_failed');
      expect(store.errorCode).toBe('SOMETHING_NEW');
    });

    it('holds the identity number reason for ORDER_INVALID_IDENTITY_NUMBER', async () => {
      mockFetchImpl.mockRejectedValueOnce(
        Object.assign(new Error('Refused'), {
          data: {
            statusCode: 400,
            data: { code: 'ORDER_INVALID_IDENTITY_NUMBER' },
          },
        }),
      );

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      await store.placeOrder('cart-abc');

      expect(store.error).toBe('checkout.error.invalid_identity_number');
      expect(store.errorCode).toBe('ORDER_INVALID_IDENTITY_NUMBER');
    });

    it('does not take a key of every object for a code', async () => {
      mockFetchImpl.mockRejectedValueOnce(
        Object.assign(new Error('Refused'), {
          data: { statusCode: 400, data: { code: 'toString' } },
        }),
      );

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      await store.placeOrder('cart-abc');

      expect(store.error).toBe('checkout.error.order_failed');
    });

    it('sends customerOrderNumber, goodsLabel, and desiredDeliveryDate when set', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;
      store.customerOrderNumber = 'PO-12345';
      store.goodsLabel = 'Fragile';
      store.desiredDeliveryDate = '2026-07-01';

      await store.placeOrder('cart-abc');

      const callBody = mockFetchImpl.mock.calls[0]?.[1]?.body;
      assert.isDefined(callBody);
      expect(callBody.customerOrderNumber).toBe('PO-12345');
      expect(callBody.goodsLabel).toBe('Fragile');
      expect(callBody.desiredDeliveryDate).toBe('2026-07-01');
    });

    it('sends goodsLabel and desiredDeliveryDate as undefined when empty', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockOrderResponse);

      const store = useCheckoutStore();
      store.email = 'order@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;
      store.customerOrderNumber = 'PO-99';
      store.goodsLabel = '';
      store.desiredDeliveryDate = '';

      await store.placeOrder('cart-abc');

      const callBody = mockFetchImpl.mock.calls[0]?.[1]?.body;
      assert.isDefined(callBody);
      expect(callBody.goodsLabel).toBeUndefined();
      expect(callBody.desiredDeliveryDate).toBeUndefined();
    });
  });

  describe('canPlaceOrder', () => {
    it('is false when email is missing', () => {
      const store = useCheckoutStore();
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      expect(store.canPlaceOrder).toBe(false);
    });

    it('is false when billing address has no firstName', () => {
      const store = useCheckoutStore();
      store.email = 'test@example.com';
      store.billingAddress = { ...mockAddress, firstName: '' };
      store.selectedPaymentId = 2;
      store.selectedShippingId = 10;

      expect(store.canPlaceOrder).toBe(false);
    });

    it('is true for B2B checkout when billingAddressId is set even if the address has no name', () => {
      // Company billing addresses carry no person name (the buyer's name lives
      // separately), and B2B orders submit the addressId, not the literal
      // fields. Gating on firstName/lastName here would leave the place-order
      // button permanently disabled for company users with no way to fix it.
      const store = useCheckoutStore();
      store.email = 'buyer@company.com';
      store.billingAddress = {
        ...mockAddress,
        firstName: '',
        lastName: '',
      };
      store.billingAddressId = 'addr-b2b-1';
      store.selectedPaymentId = 2;

      expect(store.canPlaceOrder).toBe(true);
    });

    it('is false when no payment selected', () => {
      const store = useCheckoutStore();
      store.email = 'test@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedShippingId = 10;

      expect(store.canPlaceOrder).toBe(false);
    });

    it('is true when payment selected but shipping is not (shipping hidden from UI)', () => {
      const store = useCheckoutStore();
      store.email = 'test@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      // selectedShippingId remains null — shipping card is hidden, auto-selects if options exist

      expect(store.canPlaceOrder).toBe(true);
    });

    it('is false when isPlacingOrder is true', () => {
      const store = useCheckoutStore();
      store.email = 'test@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;
      store.isPlacingOrder = true;

      expect(store.canPlaceOrder).toBe(false);
    });

    it('is false when the cart has been read and holds no lines', () => {
      const store = useCheckoutStore();
      const cartStore = useCartStore();
      cartStore.cart = { items: [] } as unknown as typeof cartStore.cart;
      store.email = 'test@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      expect(store.canPlaceOrder).toBe(false);
    });

    it('is true when the cart has not been read yet', () => {
      // Fail-open, like the server guard: an unread cart is not a cart known
      // to be empty, and blocking the button there strands a paying customer.
      const store = useCheckoutStore();
      const cartStore = useCartStore();
      cartStore.cart = null;
      store.email = 'test@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      expect(store.canPlaceOrder).toBe(true);
    });

    it('is true when all required fields are present', () => {
      const store = useCheckoutStore();
      store.email = 'test@example.com';
      store.billingAddress = { ...mockAddress };
      store.selectedPaymentId = 2;

      expect(store.canPlaceOrder).toBe(true);
    });
  });

  describe('effectiveShippingAddress', () => {
    it('returns billing address when useSeparateShipping is false', () => {
      const store = useCheckoutStore();
      store.billingAddress = { ...mockAddress };

      expect(store.effectiveShippingAddress).toEqual(store.billingAddress);
    });

    it('returns shipping address when useSeparateShipping is true', () => {
      const separateAddress: AddressInputType = {
        firstName: 'John',
        lastName: 'Smith',
        addressLine1: 'Other St 5',
        city: 'Gothenburg',
        country: 'SE',
        zip: '41101',
      };

      const store = useCheckoutStore();
      store.billingAddress = { ...mockAddress };
      store.shippingAddress = { ...separateAddress };
      store.useSeparateShipping = true;

      expect(store.effectiveShippingAddress).toEqual(separateAddress);
    });
  });

  describe('reset', () => {
    it('clears all state back to initial values', async () => {
      mockFetchImpl.mockResolvedValueOnce(mockCheckout);

      const store = useCheckoutStore();
      await store.fetchCheckout('cart-abc');
      store.message = 'Hello';
      store.identityNumber = '12345';
      store.customerOrderNumber = 'PO-999';
      store.goodsLabel = 'Glass';
      store.desiredDeliveryDate = '2026-09-01';
      store.contactId = 'buyer@company.example';

      store.reset();

      expect(store.checkout).toBeNull();
      expect(store.email).toBe('');
      expect(store.identityNumber).toBe('');
      expect(store.message).toBe('');
      expect(store.selectedPaymentId).toBeNull();
      expect(store.selectedShippingId).toBeNull();
      expect(store.acceptedConsents).toEqual([]);
      expect(store.billingAddress.firstName).toBe('');
      expect(store.useSeparateShipping).toBe(false);
      expect(store.isLoading).toBe(false);
      expect(store.isPlacingOrder).toBe(false);
      expect(store.error).toBeNull();
      expect(store.orderResult).toBeNull();
      expect(store.customerOrderNumber).toBe('');
      expect(store.goodsLabel).toBe('');
      expect(store.desiredDeliveryDate).toBe('');
      expect(store.contactId).toBe('');
    });
  });
});
