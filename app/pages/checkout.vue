<script setup lang="ts">
import {
  Building2,
  Loader2,
  Mail,
  MapPin,
  CreditCard,
  Truck,
  MessageSquare,
  FileCheck,
} from 'lucide-vue-next';
import { useSessionStorage } from '@vueuse/core';
import type { Company } from '#shared/types/company';
import { useCheckoutStore } from '~/stores/checkout';
import { useCartStore } from '~/stores/cart';
import { useAuthStore } from '~/stores/auth';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { Checkbox } from '~/components/ui/checkbox';
import { Card, CardContent } from '~/components/ui/card';
import CheckoutCardHeader from '~/components/checkout/CheckoutCardHeader.vue';
import {
  PLACED_ORDERS_KEY,
  placedOrder,
  type PlacedOrders,
} from '~/utils/sales-rep-placed-order';

definePageMeta({
  layout: 'checkout',
  middleware: 'feature',
  feature: 'orderPlacement',
});

const { t } = useI18n();
const { localePath } = useLocaleMarket();
const cartStore = useCartStore();
const checkoutStore = useCheckoutStore();
const authStore = useAuthStore();

const isBillingAddressReadonly = computed(() => {
  return authStore.isAuthenticated && !!checkoutStore.checkout?.billingAddress;
});

const isShippingAddressReadonly = computed(() => {
  return authStore.isAuthenticated && !!checkoutStore.checkout?.shippingAddress;
});

// Company user detection: only fetch if authenticated to avoid 401s.
// Hydrate the auth store first if needed so SSR sees the correct auth state.
// Without this, the SSR pass runs before auth-init.ts has resolved the user, the
// company fetch is skipped, and the page commits to the non-company UI on
// first paint even when the user is signed in.
if (!authStore.isInitialized) {
  await authStore.fetchUser();
}

const companyFetchData = ref<{ company: Company } | null>(null);
const companyFetchError = ref<unknown>(null);

if (authStore.isAuthenticated) {
  try {
    const { data, error } = await useFetch<{ company: Company }>(
      '/api/portal/company',
      { dedupe: 'defer' },
    );
    companyFetchData.value = data.value ?? null;
    companyFetchError.value = error.value ?? null;
  } catch (err) {
    companyFetchError.value = err;
  }
}

const isCompanyUser = computed(
  () => !!companyFetchData.value?.company && !companyFetchError.value,
);

const companyData = computed<Company | null>(
  () => companyFetchData.value?.company ?? null,
);

// The rep and the customer, only while the rep works in a customer's session.
const repSession = computed(() => {
  const rep = authStore.salesRep;
  const customer = rep?.sessionCompany;
  return rep && customer ? { rep, customer } : null;
});

// Await tenant data before rendering — prevents flash of custom form when in hosted mode.
// Without this, checkoutMode defaults to 'custom' during client-side navigation while
// useFetch resolves, briefly showing the wrong UI.
const tenantData = useTenant();
await tenantData.suspense();
const { checkoutMode, isCatalogMode } = tenantData;
const { formatLocale } = useFormatLocale();

if (isCatalogMode.value) {
  await navigateTo(localePath('/'), { replace: true });
}

useHead({
  title: computed(() => t('checkout.title')),
});

// SSR-safe cart validation, on the store's id: the cart plugin's read runs
// first and drops an id Geins refused, which the request's cookie still holds.
// Without a cart, redirect immediately — no need to wait for onMounted.
if (!cartStore.cartId) {
  await navigateTo(localePath('/cart'), { replace: true });
}

// Load checkout data: payment options, shipping options, consents.
//
// Server: always fetch so SSR has data for the initial render.
// Client: refetch only if SSR didn't populate the store (e.g. SSR threw an
// auth race / transient API hiccup). The previous `callOnce` approach
// blocked the client retry entirely, so any SSR failure stuck the page on
// the load-failed banner until full nav. Re-running fetchCheckout on
// client when the store is empty self-heals that path.
if (cartStore.cartId) {
  if (import.meta.server) {
    await checkoutStore.fetchCheckout(cartStore.cartId);
  } else if (
    !checkoutStore.checkout ||
    checkoutStore.error ||
    !checkoutStore.checkout.paymentOptions?.length
  ) {
    await checkoutStore.fetchCheckout(cartStore.cartId);
  }
}

// Prefill from company after checkout loads so company data takes priority
if (isCompanyUser.value && companyData.value) {
  checkoutStore.prefillFromCompany(companyData.value);
}

// Cart summary computeds (read from cart store — do NOT duplicate). Each
// amount is the side of the buyer's VAT choice; a missing one stays empty.
const { showIncVat } = useVatDisplay();
const cartSummary = computed(() => cartStore.cart?.summary);
const subtotal = computed(
  () =>
    (showIncVat.value
      ? cartSummary.value?.subTotal?.sellingPriceIncVatFormatted
      : cartSummary.value?.subTotal?.sellingPriceExVatFormatted) ?? '',
);
const shippingFee = computed(
  () =>
    (showIncVat.value
      ? cartSummary.value?.shipping?.feeIncVatFormatted
      : cartSummary.value?.shipping?.feeExVatFormatted) || null,
);
const tax = computed(() => cartSummary.value?.total?.vatFormatted || null);
const total = computed(
  () =>
    (showIncVat.value
      ? cartSummary.value?.total?.sellingPriceIncVatFormatted
      : cartSummary.value?.total?.sellingPriceExVatFormatted) ?? '',
);
// The charge is inc VAT whichever side the buyer reads; never a 0.
const toPayIncVat = computed(() =>
  (cartSummary.value?.total?.sellingPriceIncVat ?? 0) > 0
    ? cartSummary.value?.total?.sellingPriceIncVatFormatted || undefined
    : undefined,
);
const discountFormatted = computed(() => {
  const amount = showIncVat.value
    ? cartSummary.value?.fixedAmountDiscountIncVat
    : cartSummary.value?.fixedAmountDiscountExVat;
  if (!amount) return '';
  return formatPrice(
    amount,
    cartSummary.value?.total?.currency?.code,
    formatLocale.value,
  );
});

// A cart the store has read and that has no lines. `cartStore.isEmpty` is also
// true before the first fetch and again after placeOrder nulls the cart on the
// way to the confirmation page, and both would flash a false empty state.
const isCartEmpty = computed(() => {
  const items = cartStore.cart?.items;
  return Array.isArray(items) && items.length === 0;
});

// EMPTY_CART: the cart was emptied elsewhere and the server refused the order,
// so this page's cart copy is stale.
const showEmptyCart = computed(
  () => isCartEmpty.value || checkoutStore.errorCode === 'EMPTY_CART',
);

// Hosted checkout state
const isRedirecting = ref(false);
const redirectError = ref<string | null>(null);

// Terms agreement gate (page-local; keeps the store-level canPlaceOrder
// invariant decoupled from this specific UI requirement).
const acceptedTerms = ref(false);

// Today's date in yyyy-mm-dd format for the delivery date :min attribute.
// Computed once per page load so it doesn't drift across re-renders.
// en-CA locale yields ISO yyyy-mm-dd in the user's local timezone, so :min
// matches the user's local today rather than UTC (which can be off by a day).
const todayIso = new Date().toLocaleDateString('en-CA');

async function handleHostedCheckout() {
  if (!cartStore.cartId) return;
  isRedirecting.value = true;
  redirectError.value = null;
  try {
    const result = await $fetch<{ token: string; checkoutUrl: string }>(
      '/api/checkout/token',
      {
        method: 'POST',
        body: { cartId: cartStore.cartId },
      },
    );
    safeLocationRedirect(result.checkoutUrl);
  } catch {
    isRedirecting.value = false;
    redirectError.value = t('checkout.redirect_error');
  }
}

// Hosted checkout: redirect on the client during setup — before the template mounts.
// This eliminates the flash of the custom checkout form entirely.
if (import.meta.client && checkoutMode.value === 'hosted') {
  await handleHostedCheckout();
}

// Read after mount, so a server render and the browser's agree. Written at
// once ('sync'): the page is left right after.
const placedOrders = useSessionStorage<PlacedOrders>(
  PLACED_ORDERS_KEY,
  {},
  { initOnMounted: true, flush: 'sync' },
);

// Watch for successful order placement
watch(
  () => checkoutStore.orderResult,
  (result) => {
    if (result?.publicId) {
      if (repSession.value) {
        placedOrders.value = {
          ...placedOrders.value,
          [result.publicId]: placedOrder(
            repSession.value.customer.name,
            companyData.value?.buyers ?? [],
            checkoutStore.contactId,
          ),
        };
      }
      navigateTo({
        path: localePath('/order-confirmation'),
        query: {
          orderId: result.publicId,
          orderNumber: result.orderId ?? undefined,
        },
      });
    }
  },
);

// Another tab on this identity ended the cart (an order, a quote request):
// what a reload would do. An id that empties without that is an identity
// change (a customer switch, a sign-in or out), which leaves on its own. An
// order this page placed sets `orderResult` first and goes to its confirmation.
watch(
  () => !cartStore.cartId && cartStore.cartEndedElsewhere,
  (ended) => {
    if (!ended || checkoutStore.orderResult) return;
    navigateTo(localePath('/cart'), { replace: true });
  },
);

// Each order is new: once the page is left after one, the next checkout in this
// tab starts empty. Not earlier, or the fields blank while the page leaves; not
// on a failed order, which keeps what the buyer typed.
onUnmounted(() => {
  if (checkoutStore.orderResult) checkoutStore.reset();
});

async function handlePlaceOrder() {
  if (!cartStore.cartId || !checkoutStore.canPlaceOrder) return;
  // An order placed mid-change would carry the line's old quantity.
  if (cartStore.isUpdatingLines) return;
  if (!acceptedTerms.value) return;
  await checkoutStore.placeOrder(cartStore.cartId);
}
</script>

<template>
  <CheckoutPageFrame
    data-testid="checkout-page"
    :title="t('checkout.heading')"
    title-testid="checkout-heading"
    :loading="checkoutStore.isLoading"
  >
    <!-- Hosted checkout: redirect state, in place of the heading and form -->
    <template v-if="checkoutMode === 'hosted'" #body>
      <div
        class="flex flex-col items-center justify-center gap-4 py-24"
        data-testid="checkout-hosted"
      >
        <div
          v-if="!redirectError"
          class="flex flex-col items-center gap-3"
          data-testid="checkout-redirecting"
        >
          <Loader2 class="text-muted-foreground size-8 animate-spin" />
          <p class="text-muted-foreground text-sm">
            {{ t('checkout.redirecting') }}
          </p>
        </div>
        <div
          v-else
          class="flex flex-col items-center gap-4"
          data-testid="checkout-redirect-error"
        >
          <p class="text-danger text-sm">{{ redirectError }}</p>
          <Button
            type="button"
            variant="outline"
            data-testid="checkout-retry-button"
            @click="handleHostedCheckout"
          >
            {{ t('checkout.retry') }}
          </Button>
        </div>
      </div>
    </template>

    <template v-else-if="showEmptyCart" #body>
      <CartEmptyState data-testid="checkout-empty" />
    </template>

    <template #notices>
      <CheckoutNotice
        v-if="repSession"
        data-testid="checkout-sales-rep-notice"
        class="mb-6"
        :icon="Building2"
        :title="
          t('sales_rep.checkout.notice', { name: repSession.customer.name })
        "
        :body="
          repSession.customer.customerNumber
            ? t('sales_rep.customer_number', {
                number: repSession.customer.customerNumber,
              })
            : undefined
        "
      />

      <!-- Error -->
      <div
        v-if="checkoutStore.error && !showEmptyCart"
        class="bg-danger/10 text-danger mb-6 rounded-md p-4 text-sm"
        data-testid="checkout-error"
      >
        {{ t(checkoutStore.error) }}
      </div>

      <!-- Blacklisted warning -->
      <div
        v-if="checkoutStore.isBlacklisted"
        class="border-warning/20 bg-warning/10 text-warning mb-6 rounded-md border p-4 text-sm"
        data-testid="checkout-blacklisted"
      >
        {{ t('checkout.blacklisted') }}
      </div>
    </template>

    <!-- Custom checkout form -->
    <template #default>
      <!-- Cart Items Summary -->
      <CheckoutCartItems :items="cartStore.cart?.items ?? []" is-editable />

      <!-- Contact Information: company users see read-only company card -->
      <CheckoutCompanyInfo
        v-if="isCompanyUser && companyData"
        :company="companyData"
        :buyer-email="
          repSession ? undefined : (authStore.user?.username ?? undefined)
        "
        :customer-order-number="checkoutStore.customerOrderNumber"
        :disabled="checkoutStore.isPlacingOrder"
        @update:customer-order-number="
          checkoutStore.customerOrderNumber = $event
        "
      />
      <CheckoutSalesRepOrderer
        v-if="repSession && isCompanyUser && companyData"
        v-model:contact-id="checkoutStore.contactId"
        :rep="repSession.rep"
        :buyers="companyData.buyers ?? []"
        :disabled="checkoutStore.isPlacingOrder"
      />
      <Card v-if="!isCompanyUser || !companyData">
        <CheckoutCardHeader :icon="Mail" :title="t('checkout.email')" />
        <CardContent class="space-y-4 px-6">
          <div class="space-y-2">
            <Label for="checkout-email">{{ t('checkout.email') }}</Label>
            <Input
              id="checkout-email"
              :model-value="checkoutStore.email"
              type="email"
              autocomplete="email"
              data-testid="checkout-email"
              @update:model-value="checkoutStore.email = $event as string"
            />
          </div>
          <div class="space-y-2">
            <Label for="checkout-identity">{{
              t('checkout.identity_number')
            }}</Label>
            <Input
              id="checkout-identity"
              :model-value="checkoutStore.identityNumber"
              type="text"
              data-testid="checkout-identity"
              @update:model-value="
                checkoutStore.identityNumber = $event as string
              "
            />
          </div>
        </CardContent>
      </Card>

      <!-- Billing Address: hidden for company users (included in company card) -->
      <Card v-if="!isCompanyUser">
        <CheckoutCardHeader
          :icon="MapPin"
          :title="t('checkout.billing_address')"
        />
        <CardContent class="px-6">
          <CheckoutAddressForm
            :model-value="checkoutStore.billingAddress"
            prefix="billing"
            :disabled="checkoutStore.isPlacingOrder"
            :readonly="isBillingAddressReadonly"
            @update:model-value="
              Object.assign(checkoutStore.billingAddress, $event)
            "
          />
        </CardContent>
      </Card>

      <!-- Shipping Address: company users see read-only delivery card -->
      <CheckoutDeliveryInfo
        v-if="isCompanyUser && companyData"
        :company="companyData"
        :desired-delivery-date="checkoutStore.desiredDeliveryDate"
        :goods-label="checkoutStore.goodsLabel"
        :disabled="checkoutStore.isPlacingOrder"
        :today-iso="todayIso"
        @update:desired-delivery-date="
          checkoutStore.desiredDeliveryDate = $event
        "
        @update:goods-label="checkoutStore.goodsLabel = $event"
      />
      <Card v-else-if="!isCompanyUser">
        <CheckoutCardHeader
          :icon="Truck"
          :title="t('checkout.shipping_address')"
        />
        <CardContent class="space-y-4 px-6">
          <div class="flex items-center gap-3">
            <Checkbox
              id="separate-shipping"
              :model-value="checkoutStore.useSeparateShipping"
              data-testid="separate-shipping-toggle"
              @update:model-value="
                checkoutStore.useSeparateShipping = $event === true
              "
            />
            <Label
              for="separate-shipping"
              class="cursor-pointer text-sm leading-5"
            >
              {{ t('checkout.use_different_shipping') }}
            </Label>
          </div>
          <CheckoutAddressForm
            v-if="checkoutStore.useSeparateShipping"
            :model-value="checkoutStore.shippingAddress"
            prefix="shipping"
            :disabled="checkoutStore.isPlacingOrder"
            :readonly="isShippingAddressReadonly"
            @update:model-value="
              Object.assign(checkoutStore.shippingAddress, $event)
            "
          />
        </CardContent>
      </Card>

      <!-- Payment Method -->
      <Card>
        <CheckoutCardHeader
          :icon="CreditCard"
          :title="t('checkout.payment_method')"
        />
        <CardContent class="px-6">
          <CheckoutPaymentOptions
            :options="checkoutStore.paymentOptions"
            :model-value="checkoutStore.selectedPaymentId"
            :disabled="checkoutStore.isPlacingOrder"
            @update:model-value="checkoutStore.selectedPaymentId = $event"
          />
        </CardContent>
      </Card>

      <!-- Order Message -->
      <Card>
        <CheckoutCardHeader
          :icon="MessageSquare"
          :title="t('checkout.order_message')"
        />
        <CardContent class="px-6">
          <textarea
            id="checkout-message"
            :value="checkoutStore.message"
            :placeholder="t('checkout.order_message_placeholder')"
            :disabled="checkoutStore.isPlacingOrder"
            class="border-input bg-background placeholder:text-muted-foreground focus-visible:ring-ring flex min-h-20 w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            data-testid="checkout-message"
            @input="
              checkoutStore.message = (
                $event.target as HTMLTextAreaElement
              ).value
            "
          />
        </CardContent>
      </Card>

      <!-- Consents: only rendered when there are non-auto-accepted consents -->
      <Card v-if="checkoutStore.consents?.some((c) => !c.autoAccept)">
        <CheckoutCardHeader :icon="FileCheck" :title="t('checkout.consents')" />
        <CardContent class="px-6">
          <CheckoutConsents
            :consents="checkoutStore.consents"
            :accepted="checkoutStore.acceptedConsents"
            :disabled="checkoutStore.isPlacingOrder"
            @toggle="checkoutStore.toggleConsent($event)"
          />
        </CardContent>
      </Card>
    </template>

    <template #summary>
      <CheckoutOrderSummary
        :item-count="cartStore.itemCount"
        :subtotal="subtotal"
        :shipping-fee="shippingFee"
        :tax="tax"
        :total="total"
        :discount="discountFormatted || undefined"
        :to-pay-inc-vat="toPayIncVat"
        :can-place-order="
          checkoutStore.canPlaceOrder &&
          !checkoutStore.isBlacklisted &&
          !cartStore.isUpdatingLines
        "
        :terms-accepted="acceptedTerms"
        :is-placing-order="checkoutStore.isPlacingOrder"
        :action-label="
          repSession
            ? t('sales_rep.checkout.place_order_for', {
                name: repSession.customer.name,
              })
            : undefined
        "
        @place-order="handlePlaceOrder"
        @update:terms-accepted="acceptedTerms = $event"
      />
    </template>
  </CheckoutPageFrame>
</template>
