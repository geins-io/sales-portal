<script setup lang="ts">
import { FileText, MessageSquare } from 'lucide-vue-next';
import { Card, CardContent } from '~/components/ui/card';
import { Label } from '~/components/ui/label';
import CheckoutCardHeader from '~/components/checkout/CheckoutCardHeader.vue';
import { useQuotesStore } from '~/stores/quotes';
import { useAuthStore } from '~/stores/auth';
import { quoteAmounts, quoteLinksConfiguredLines } from '~/utils/quote-view';
import type { Company } from '#shared/types/company';
import type { Quote } from '#shared/types/quote';

definePageMeta({
  layout: 'checkout',
  middleware: ['auth', 'feature'],
  feature: 'quotes',
});

const COMMENT_MAX_LENGTH = 2000;
const REFERENCE_MAX_LENGTH = 30;

const { t } = useI18n();
const { formatLocale } = useFormatLocale();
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

// Null once Nuxt empties the fetch, as on leaving the page.
const quote = computed<Quote | null>(() => data.value?.quote ?? null);

// A sent request is locked, and without quote requests a draft is only read:
// the view shows either.
const { canRequestQuotes } = useFeatureAccess();
const sendable = computed(
  () => quote.value?.status === 'request_draft' && canRequestQuotes(),
);
if (!sendable.value) {
  await navigateTo(quotationPath.value, { replace: true });
}

// The rep and the customer, only while the rep works in a customer's session.
const repSession = computed(() => {
  const rep = authStore.salesRep;
  const customer = rep?.sessionCompany;
  return rep && customer ? { rep, customer } : null;
});

const company = ref<Company | null>(null);
if (sendable.value) {
  const { data: companyData } = await useFetch<{ company: Company }>(
    '/api/portal/company',
    { dedupe: 'defer' },
  );
  company.value = companyData.value?.company ?? null;
}

store.error = null;

const title = computed(() =>
  quote.value
    ? t('portal.quotations.request.heading', {
        name:
          quote.value.name ??
          (quote.value.quoteNumber
            ? `#${quote.value.quoteNumber}`
            : t('portal.quotations.detail_title')),
      })
    : '',
);
useHead({ title });

const hasLines = computed(() => !!quote.value?.lineItems.length);
const amounts = computed(() =>
  quoteAmounts(quote.value, showIncVat.value, formatLocale.value),
);

const form = reactive({
  reference: '',
  desiredDeliveryDate: '',
  goodsLabel: '',
  comment: '',
});
// en-CA gives yyyy-mm-dd in the buyer's own timezone, as on the checkout.
const todayIso = new Date().toLocaleDateString('en-CA');
const submitted = ref(false);
// A typed date gets past the input's min.
const dateInPast = computed(
  () => !!form.desiredDeliveryDate && form.desiredDeliveryDate < todayIso,
);
const sending = computed(() => store.isActionLoading);

// A rep's request names a contact, an active buyer of the customer, who gets
// the answer. Setting one reprices the lines for that buyer.
const activeBuyers = computed(() =>
  (company.value?.buyers ?? []).filter((b) => b.active),
);
const savedContactId = computed(() => {
  const id = quote.value?.customer?.id?.toLowerCase();
  if (!repSession.value || !id) return '';
  return activeBuyers.value.find((b) => b.id.toLowerCase() === id)?.id ?? '';
});
const savingContact = ref(false);
const contactFailed = ref(false);
const missingContact = computed(
  () => !!repSession.value && !savedContactId.value,
);
const contactError = computed(() => {
  if (contactFailed.value) return t('sales_rep.quote_request.contact_failed');
  return submitted.value && missingContact.value
    ? t('sales_rep.quote_request.contact_required')
    : '';
});
const canSend = computed(
  () =>
    hasLines.value &&
    !savingContact.value &&
    !(repSession.value && !activeBuyers.value.length),
);

async function setContact(contactId: string) {
  const id = quote.value?.id;
  if (!id || !contactId || contactId === savedContactId.value) return;
  savingContact.value = true;
  contactFailed.value = false;
  const updated = await store.setQuoteRequestContact(id, contactId);
  savingContact.value = false;
  if (updated) data.value = { quote: updated };
  else contactFailed.value = true;
}

async function send() {
  submitted.value = true;
  const id = quote.value?.id;
  if (
    !id ||
    dateInPast.value ||
    !canSend.value ||
    missingContact.value ||
    sending.value
  ) {
    return;
  }
  const sent = await store.sendQuoteRequest(id, {
    desiredDeliveryDate: form.desiredDeliveryDate || undefined,
    customerOrderNumber: form.reference.trim() || undefined,
    goodsLabel: form.goodsLabel.trim() || undefined,
    comment: form.comment.trim() || undefined,
  });
  if (sent) await navigateTo(`${quotationPath.value}/sent`);
}
</script>

<template>
  <CheckoutPageFrame
    v-if="sendable && quote"
    data-testid="quote-request-page"
    :back-to="quotationPath"
    :back-label="t('portal.quotations.request.back')"
    back-testid="quote-request-back"
    :title="title"
    title-testid="quote-request-title"
  >
    <template #notices>
      <CheckoutNotice
        v-if="repSession"
        data-testid="quote-request-banner"
        class="mb-6"
        :icon="FileText"
        :title="
          t('sales_rep.quote_request.notice', {
            name: repSession.customer.name,
          })
        "
        :body="t('sales_rep.quote_request.notice_body')"
      >
        <template v-if="repSession.customer.customerNumber" #title-aside>
          <span class="text-foreground/58 font-normal">
            ·
            {{
              t('sales_rep.customer_number', {
                number: repSession.customer.customerNumber,
              })
            }}
          </span>
        </template>
      </CheckoutNotice>
      <CheckoutNotice
        v-else
        data-testid="quote-request-banner"
        class="mb-6"
        :icon="FileText"
        :title="t('portal.quotations.request.banner_title')"
        :body="t('portal.quotations.request.banner_body')"
      />
    </template>

    <template #default>
      <PortalQuoteArticles
        :items="quote.lineItems"
        :link-configured="quoteLinksConfiguredLines(quote)"
      >
        <template #empty>
          <p
            class="text-muted-foreground py-6 text-center text-sm"
            data-testid="quote-request-empty"
          >
            {{ t('portal.quotations.request.empty') }}
          </p>
        </template>
      </PortalQuoteArticles>

      <template v-if="company">
        <CheckoutCompanyInfo
          :company="company"
          :buyer-email="
            repSession ? undefined : (authStore.user?.username ?? undefined)
          "
          :customer-order-number="form.reference"
          :reference-max-length="REFERENCE_MAX_LENGTH"
          :reference-help="t('portal.quotations.request.reference_help')"
          :disabled="sending"
          @update:customer-order-number="form.reference = $event"
        />
        <CheckoutSalesRepOrderer
          v-if="repSession"
          kind="request"
          :contact-id="savedContactId"
          :rep="repSession.rep"
          :buyers="company.buyers ?? []"
          :disabled="sending || savingContact"
          :error="contactError"
          @update:contact-id="setContact"
        />
        <div class="space-y-2">
          <CheckoutDeliveryInfo
            :company="company"
            :desired-delivery-date="form.desiredDeliveryDate"
            :goods-label="form.goodsLabel"
            :disabled="sending"
            :today-iso="todayIso"
            :date-label="t('portal.quotations.request.desired_date')"
            :date-help="t('portal.quotations.request.desired_date_help')"
            @update:desired-delivery-date="form.desiredDeliveryDate = $event"
            @update:goods-label="form.goodsLabel = $event"
          />
          <p
            v-if="submitted && dateInPast"
            role="alert"
            data-testid="quote-request-date-error"
            class="text-danger px-1 text-sm"
          >
            {{ t('portal.quotations.request.date_past') }}
          </p>
        </div>
      </template>

      <Card>
        <CheckoutCardHeader
          :icon="MessageSquare"
          :title="t('portal.quotations.request.card_message')"
        />
        <CardContent class="space-y-2 px-6">
          <Label for="quote-request-message">{{
            t('portal.quotations.request.comment')
          }}</Label>
          <textarea
            id="quote-request-message"
            v-model="form.comment"
            :placeholder="t('portal.quotations.request.comment_placeholder')"
            :maxlength="COMMENT_MAX_LENGTH"
            :disabled="sending"
            rows="4"
            class="border-input bg-background placeholder:text-muted-foreground focus-visible:ring-ring flex min-h-20 w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            data-testid="quote-request-message"
          />
          <p
            class="text-muted-foreground text-right text-xs tabular-nums"
            data-testid="quote-request-message-count"
          >
            {{ form.comment.length }} / {{ COMMENT_MAX_LENGTH }}
          </p>
        </CardContent>
      </Card>
    </template>

    <template #summary>
      <CheckoutOrderSummary
        :item-count="quote.lineItems.length"
        item-count-key="portal.quotations.request.lines_count"
        :action-icon="FileText"
        :subtotal="amounts.subtotal ?? ''"
        :shipping-fee="amounts.shipping ?? null"
        :tax="amounts.tax ?? null"
        :total="amounts.total ?? ''"
        :discount="amounts.discount"
        :to-pay-inc-vat="amounts.totalIncVat"
        :to-pay-label="t('common.total_inc_vat')"
        :shipping-note="t('portal.quotations.request.shipping_note')"
        :can-place-order="canSend"
        :is-placing-order="sending"
        :terms-accepted="true"
        :require-terms="false"
        :title="t('portal.quotations.request.summary_title')"
        :action-label="
          repSession
            ? t('sales_rep.quote_request.send_for', {
                name: repSession.customer.name,
              })
            : t('portal.quotations.request.send')
        "
        :action-pending-label="t('portal.quotations.request.sending')"
        @place-order="send"
      >
        <template #title-aside>
          <QuoteEstimateBadge />
        </template>
        <template #footer>
          <p
            class="text-muted-foreground text-xs"
            data-testid="quote-request-hint"
          >
            {{ t('portal.quotations.request.send_hint') }}
          </p>
          <p
            v-if="store.error"
            role="alert"
            data-testid="quote-request-error"
            class="bg-danger/10 text-danger border-danger/20 rounded-md border px-3 py-2 text-sm"
          >
            {{ t(store.error) }}
          </p>
        </template>
      </CheckoutOrderSummary>
    </template>
  </CheckoutPageFrame>
</template>
