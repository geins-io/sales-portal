<script setup lang="ts">
import { CreditCard, FileText, Info, MessageSquare } from 'lucide-vue-next';
import { Card, CardContent } from '~/components/ui/card';
import CheckoutCardHeader from '~/components/checkout/CheckoutCardHeader.vue';
import { useAuthStore } from '~/stores/auth';
import { useQuotesStore } from '~/stores/quotes';
import {
  quoteAmounts,
  quoteCanOrder,
  quoteLinksConfiguredLines,
  quoteSellerCreatesOrder,
} from '~/utils/quote-view';
import {
  quoteCheckoutCompany,
  quotePaymentOptions,
} from '~/utils/quote-checkout';
import type { Quote } from '#shared/types/quote';

definePageMeta({
  layout: 'checkout',
  middleware: ['auth', 'feature'],
  feature: 'quotes',
});

const { t } = useI18n();
const { formatLocale } = useFormatLocale();
const { timezone } = useTenant();
const { showIncVat } = useVatDisplay();
const route = useRoute();
const store = useQuotesStore();
const authStore = useAuthStore();
const { localePath } = useLocaleMarket();

const quoteId = computed(() => route.params.id as string);
const quotationPath = computed(() =>
  localePath(`/portal/quotations/${quoteId.value}`),
);

const { data, error } = await useFetch<{ quote: Quote }>(
  () => `/api/quotes/${quoteId.value}`,
  { dedupe: 'defer' },
);

if (error.value || !data.value?.quote) {
  throw createError({
    statusCode: 404,
    statusMessage: 'Quotation not found',
    fatal: true,
  });
}

const quote = computed(() => data.value!.quote);
// The seller creates the order later, so the buyer sends it, not places it.
const sellerCreatesOrder = computed(() => quoteSellerCreatesOrder(quote.value));
const errorKey = computed(() =>
  sellerCreatesOrder.value && store.error === 'portal.quotations.order.failed'
    ? 'portal.quotations.order.send_failed'
    : store.error,
);

// Geins refuses finalize in a rep's customer session. Order placement governs
// the cart, not ordering from a quotation.
const orderable = computed(
  () => !authStore.inCustomerSession && quoteCanOrder(quote.value),
);
if (!orderable.value) {
  await navigateTo(quotationPath.value, { replace: true });
}

store.error = null;

const title = computed(() =>
  t('portal.quotations.order.heading', {
    name:
      quote.value.name ??
      (quote.value.quoteNumber
        ? `#${quote.value.quoteNumber}`
        : t('portal.quotations.detail_title')),
  }),
);
useHead({ title });

// The order takes all of this from the quotation, so the page shows it locked:
// Geins refuses a PO number, date or goods label that differs at checkout.
const itemCount = computed(() =>
  quote.value.lineItems.reduce((sum, line) => sum + line.quantity, 0),
);
const company = computed(() => quoteCheckoutCompany(quote.value));
const details = computed(() => quote.value.orderDetails ?? {});
const showDelivery = computed(
  () =>
    !!company.value &&
    (!!company.value.addresses?.length ||
      !!details.value.desiredDeliveryDate ||
      !!details.value.goodsLabel),
);
const paymentOptions = computed(() => quotePaymentOptions(quote.value));
// With several methods, which one the order gets is not known.
const selectedPaymentId = computed(() =>
  paymentOptions.value.length === 1 ? paymentOptions.value[0]!.id : null,
);
const amounts = computed(() =>
  quoteAmounts(quote.value, showIncVat.value, formatLocale.value),
);
const todayIso = new Date().toLocaleDateString('en-CA');

const MESSAGE_MAX_LENGTH = 2000;
const message = ref('');
// Geins keeps a message on the quotation's cart once written, so after one
// try sent a message, every later try sends the box, empty or not.
const messageWritten = ref(false);
const acceptedTerms = ref(false);
const placing = ref(false);

async function placeOrder() {
  if (!acceptedTerms.value || placing.value) return;
  placing.value = true;
  const text = message.value.trim();
  const send = text || messageWritten.value ? text : undefined;
  if (text) messageWritten.value = true;
  const ordered = await store.finalizeQuote(quote.value.id, send);
  placing.value = false;
  if (ordered) await navigateTo(`${quotationPath.value}/ordered`);
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(formatLocale.value, {
    ...(timezone.value ? { timeZone: timezone.value } : {}),
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}
</script>

<template>
  <CheckoutPageFrame
    v-if="orderable"
    data-testid="quote-order-page"
    :back-to="quotationPath"
    :back-label="t('portal.quotations.order.back')"
    back-testid="quote-order-back"
    :title="title"
    title-testid="quote-order-title"
  >
    <template #notices>
      <CheckoutNotice
        data-testid="quote-order-banner"
        class="mb-6"
        :icon="FileText"
        :title="
          quote.quoteNumber
            ? t('portal.quotations.order.banner_title', {
                number: quote.quoteNumber,
              })
            : t('portal.quotations.order.banner_title_unnumbered')
        "
        :body="t('portal.quotations.order.banner_body')"
      />
    </template>

    <template #default>
      <PortalQuoteArticles
        :items="quote.lineItems"
        :link-configured="quoteLinksConfiguredLines(quote)"
      />

      <CheckoutCompanyInfo
        v-if="company"
        :company="company"
        :buyer-email="authStore.user?.username ?? undefined"
        :customer-order-number="details.customerOrderNumber ?? ''"
        locked
      />

      <CheckoutDeliveryInfo
        v-if="company && showDelivery"
        :company="company"
        :desired-delivery-date="details.desiredDeliveryDate ?? ''"
        :goods-label="details.goodsLabel ?? ''"
        :today-iso="todayIso"
        locked
      >
        <template #footer>
          <p
            data-testid="quote-order-addresses-locked"
            class="text-muted-foreground text-xs"
          >
            {{ t('portal.quotations.order.addresses_locked') }}
          </p>
        </template>
      </CheckoutDeliveryInfo>

      <Card
        v-if="paymentOptions.length || quote.paymentTerms"
        data-testid="quote-order-payment"
      >
        <CheckoutCardHeader
          :icon="CreditCard"
          :title="t('checkout.payment_method')"
        />
        <CardContent class="space-y-3 px-6">
          <CheckoutPaymentOptions
            v-if="paymentOptions.length"
            :options="paymentOptions"
            :model-value="selectedPaymentId"
            disabled
          />
          <p
            v-if="quote.paymentTerms"
            data-testid="quote-order-payment-terms"
            class="text-muted-foreground text-sm"
          >
            {{ t('portal.quotations.payment_terms') }}:
            {{ quote.paymentTerms }}
          </p>
        </CardContent>
      </Card>

      <Card data-testid="quote-order-message-card">
        <CheckoutCardHeader
          :icon="MessageSquare"
          :title="t('checkout.order_message')"
        />
        <CardContent class="px-6">
          <textarea
            id="quote-order-message"
            v-model="message"
            :aria-label="t('checkout.order_message')"
            :placeholder="t('checkout.order_message_placeholder')"
            :maxlength="MESSAGE_MAX_LENGTH"
            :disabled="placing"
            class="border-input bg-background placeholder:text-muted-foreground focus-visible:ring-ring flex min-h-20 w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            data-testid="quote-order-message"
          />
        </CardContent>
      </Card>
    </template>

    <template #summary>
      <CheckoutOrderSummary
        :item-count="itemCount"
        :subtotal="amounts.subtotal ?? ''"
        :shipping-fee="amounts.shipping ?? null"
        :tax="amounts.tax || null"
        :total="amounts.total ?? ''"
        :discount="amounts.discount"
        :to-pay-inc-vat="amounts.totalIncVat"
        :can-place-order="true"
        :terms-accepted="acceptedTerms"
        :is-placing-order="placing"
        :action-label="
          sellerCreatesOrder
            ? t('portal.quotations.order.send_order')
            : undefined
        "
        :action-pending-label="
          sellerCreatesOrder
            ? t('portal.quotations.order.sending_order')
            : undefined
        "
        @place-order="placeOrder"
        @update:terms-accepted="acceptedTerms = $event"
      >
        <template #footer>
          <CheckoutNotice
            v-if="sellerCreatesOrder"
            data-testid="quote-order-seller-note"
            data-variant="info"
            :icon="Info"
            :title="t('portal.quotations.note_seller')"
          />
          <p
            v-if="errorKey"
            role="alert"
            data-testid="quote-order-error"
            class="bg-danger/10 text-danger border-danger/20 rounded-md border px-3 py-2 text-sm"
          >
            {{ t(errorKey) }}
          </p>
          <p
            v-if="quote.expiresAt"
            data-testid="quote-order-valid-until"
            class="text-muted-foreground text-xs"
          >
            {{
              t('portal.quotations.order.valid_until', {
                date: formatDate(quote.expiresAt),
              })
            }}
          </p>
        </template>
      </CheckoutOrderSummary>
    </template>
  </CheckoutPageFrame>
</template>
