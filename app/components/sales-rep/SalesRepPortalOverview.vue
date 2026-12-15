<script setup lang="ts">
import type { OrderListPage } from '#shared/types/commerce';
import type { QuoteListPage } from '#shared/types/quote';
import { ArrowRight } from 'lucide-vue-next';
import { Button } from '~/components/ui/button';

/**
 * The start page of a rep working for a customer: the rep's own newest
 * orders and quotations there. The Orders and Quotations tabs' own reads
 * give a rep in a customer session only its own.
 */
const LATEST = 5;

const { t } = useI18n();
const { localePath } = useLocaleMarket();
const { canAccess } = useFeatureAccess();

const showOrders = computed(() => canAccess('orderHistory'));
const showQuotes = computed(() => canAccess('quotes'));

const {
  data: ordersData,
  pending: ordersPending,
  error: ordersError,
  refresh: refreshOrders,
} = useFetch<OrderListPage>('/api/orders', {
  query: { take: LATEST },
  dedupe: 'defer',
  immediate: showOrders.value,
});
const orders = computed(() =>
  ordersError.value ? [] : (ordersData.value?.orders ?? []),
);

const {
  data: quotesData,
  pending: quotesPending,
  error: quotesError,
  refresh: refreshQuotes,
} = useFetch<QuoteListPage>('/api/quotes', {
  query: { tab: 'all', take: LATEST },
  dedupe: 'defer',
  immediate: showQuotes.value,
});
const quotes = computed(() =>
  quotesError.value ? [] : (quotesData.value?.quotes ?? []),
);
</script>

<template>
  <div>
    <div
      v-if="showOrders"
      data-testid="sales-rep-orders"
      class="border-card-border mb-6 rounded-lg border bg-white p-6"
    >
      <div class="mb-4 flex items-center justify-between">
        <h3 class="text-xl font-semibold">
          {{ t('portal.sales_rep.latest_orders') }}
        </h3>
        <Button v-if="orders.length" as-child variant="secondary" size="sm">
          <NuxtLink :to="localePath('/portal/orders')">
            {{ t('portal.overview.view_all') }}
            <ArrowRight class="size-4" aria-hidden="true" />
          </NuxtLink>
        </Button>
      </div>
      <div
        v-if="ordersPending"
        class="text-muted-foreground py-8 text-center text-sm"
      >
        {{ t('common.loading') }}
      </div>
      <div v-else-if="ordersError" class="py-8 text-center">
        <p class="text-muted-foreground mb-4 text-sm">
          {{ t('portal.orders.error_loading') }}
        </p>
        <Button
          data-testid="sales-rep-orders-retry"
          variant="link"
          size="sm"
          @click="refreshOrders()"
        >
          {{ t('portal.orders.retry') }}
        </Button>
      </div>
      <PortalOrdersTable v-else :orders="orders" :limit="LATEST" />
    </div>

    <div
      v-if="showQuotes"
      data-testid="sales-rep-quotations"
      class="border-card-border mb-6 rounded-lg border bg-white p-6"
    >
      <div class="mb-4 flex items-center justify-between">
        <h3 class="text-xl font-semibold">
          {{ t('portal.sales_rep.latest_quotations') }}
        </h3>
        <Button v-if="quotes.length" as-child variant="secondary" size="sm">
          <NuxtLink :to="localePath('/portal/quotations')">
            {{ t('portal.overview.view_all') }}
            <ArrowRight class="size-4" aria-hidden="true" />
          </NuxtLink>
        </Button>
      </div>
      <div
        v-if="quotesPending"
        class="text-muted-foreground py-8 text-center text-sm"
      >
        {{ t('common.loading') }}
      </div>
      <div v-else-if="quotesError" class="py-8 text-center">
        <p class="text-muted-foreground mb-4 text-sm">
          {{ t('portal.quotations.error_loading') }}
        </p>
        <Button
          data-testid="sales-rep-quotations-retry"
          variant="link"
          size="sm"
          @click="refreshQuotes()"
        >
          {{ t('portal.quotations.retry') }}
        </Button>
      </div>
      <div
        v-else-if="quotes.length === 0"
        class="text-muted-foreground py-6 text-center text-sm"
      >
        {{ t('portal.sales_rep.no_quotations') }}
      </div>
      <PortalQuoteSummaryTable v-else :quotes="quotes" />
    </div>
  </div>
</template>
