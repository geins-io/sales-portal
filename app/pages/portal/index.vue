<script setup lang="ts">
import type {
  OrderListPage,
  PurchasedProductCard,
  PurchasedProductsOverview,
} from '#shared/types/commerce';
import type { Company } from '#shared/types/company';
import type { QuoteListItem } from '#shared/types/quote';
import { customerSessionMayOpen } from '#shared/utils/sales-rep-routes';
import {
  ArrowRight,
  ChevronRight,
  FileText,
  Package,
  ShoppingBag,
  Users,
} from 'lucide-vue-next';
import ProductCard, {
  type ProductCardItem,
} from '~/components/shared/ProductCard.vue';
import { useAuthStore } from '~/stores/auth';
import { useQuotesStore } from '~/stores/quotes';
import { useFavoritesStore } from '~/stores/favorites';
import {
  getQuoteStatusLabelKey,
  getQuoteStatusVariant,
} from '~/utils/quote-status';
import { Badge } from '~/components/ui/badge';
import { Button } from '~/components/ui/button';

definePageMeta({
  middleware: 'auth',
});

const { t } = useI18n();
const { formatLocale } = useFormatLocale();
const { timezone } = useTenant();
const { localePath } = useLocaleMarket();
const { showIncVat } = useVatDisplay();
const { canAccess } = useFeatureAccess();

// Each part of the overview follows the feature its own portal tab follows:
// with the feature off, the part is neither fetched nor shown.
const showQuotes = computed(() => canAccess('quotes'));
const showOrders = computed(() => canAccess('orderHistory'));
const showLists = computed(() => canAccess('lists'));
// A rep working for a customer is not part of its organisation, whose pages
// stay closed to the rep.
const PERSONS_PATH = '/portal/organisation/persons';
const authStore = useAuthStore();
const showPersons = computed(
  () => !authStore.inCustomerSession || customerSessionMayOpen(PERSONS_PATH),
);

// The stats row has as many desktop columns as cards, so a hidden card leaves
// no empty slot. Full class names, so Tailwind finds them.
const statCardCount = computed(
  () =>
    1 +
    Number(showQuotes.value) +
    Number(showOrders.value) +
    Number(showPersons.value),
);
// An odd card count leaves the last card alone on its mobile row.
const loneCardClass = computed(() =>
  statCardCount.value % 2 === 1 ? 'col-span-2 lg:col-span-1' : undefined,
);
const STAT_GRID_COLUMNS: Record<number, string> = {
  1: 'lg:grid-cols-1',
  2: 'lg:grid-cols-2',
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
};

function quoteTotal(quote: QuoteListItem): string {
  return showIncVat.value ? quote.totalFormatted : quote.totalExVatFormatted;
}

// ---------------------------------------------------------------------------
// Orders data
// ---------------------------------------------------------------------------
const {
  data: ordersData,
  pending: ordersPending,
  error: ordersError,
  refresh: refreshOrders,
} = useFetch<OrderListPage>('/api/orders/overview', {
  dedupe: 'defer',
  immediate: showOrders.value,
});

// A failed read is not an empty one: no rows and no count, so the section
// shows the error and the stat card a dash instead of a false 0.
const orders = computed(() =>
  ordersError.value ? [] : (ordersData.value?.orders ?? []),
);
// The newest five come with the count of every order the company has.
const orderCount = computed(() =>
  ordersError.value ? undefined : (ordersData.value?.total ?? 0),
);

// ---------------------------------------------------------------------------
// Quotes data
// ---------------------------------------------------------------------------
const quotesStore = useQuotesStore();
// The overview read holds the newest five; the count covers them all.
const recentPendingQuotes = computed(() => quotesStore.pendingQuotes);

// ---------------------------------------------------------------------------
// Purchased products data
// ---------------------------------------------------------------------------
const {
  data: productsData,
  pending: productsPending,
  error: productsError,
  refresh: refreshProducts,
} = useFetch<PurchasedProductsOverview>('/api/orders/products/overview', {
  dedupe: 'defer',
});

const recentProducts = computed(() =>
  productsError.value ? [] : (productsData.value?.products ?? []),
);
const purchasedProductCount = computed(() =>
  productsError.value ? undefined : (productsData.value?.total ?? 0),
);

// ---------------------------------------------------------------------------
// Company data — keyed like the persons page, so the two share one read.
// ---------------------------------------------------------------------------
const { data: companyData, error: companyError } = useFetch<{
  company: Company;
}>('/api/portal/company', {
  key: 'portal-company',
  dedupe: 'defer',
  immediate: showPersons.value,
});

// No company yet, or a failed read, gives no number rather than a false 0.
// Null buyers count as none, as on the persons page.
const buyerCount = computed(() => {
  const company = companyData.value?.company;
  if (companyError.value || !company) return undefined;
  return (company.buyers ?? []).length;
});

// Awaited so the SSR render and the hydration payload hold the quotes. After
// the useFetch calls, so all the loads run in parallel. The store reads only
// when it has not, or when a status changed since.
if (showQuotes.value) {
  await quotesStore.loadPending();
}

// ---------------------------------------------------------------------------
// Saved lists data — client-side via SDK ListsSession (no server API).
// See `docs/patterns/lists.md`. Empty on SSR (localStorage is browser-only),
// populates after the favorites store auto-initialises on mount.
// ---------------------------------------------------------------------------
const favoritesStore = useFavoritesStore();
const recentLists = computed(() => favoritesStore.lists.slice(0, 5));
const listsPending = computed(() => false);

// ---------------------------------------------------------------------------
// Stat-card subtitles — only rendered when the underlying data exists.
// No fake placeholders; missing data leaves the subtitle line empty.
// ---------------------------------------------------------------------------
const nearestQuoteExpirySubtitle = computed(() => {
  const date = quotesStore.nearestPendingExpiry;
  if (!date) return undefined;
  return t('portal.overview.stat.closes_expiration_date', {
    date: formatDate(date),
  });
});

const latestOrderSubtitle = computed(() => {
  const latest = orders.value[0]?.createdAt;
  if (!latest) return undefined;
  return t('portal.overview.stat.latest_placed', { date: formatDate(latest) });
});

const mostPurchasedSubtitle = computed(() => {
  const name = productsError.value
    ? null
    : productsData.value?.mostPurchasedName;
  if (!name) return undefined;
  return t('portal.overview.stat.most_purchased_item', { name });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function formatDate(dateStr: string | number | null | undefined): string {
  if (dateStr == null) return '-';
  try {
    return new Date(dateStr).toLocaleDateString(formatLocale.value, {
      ...(timezone.value ? { timeZone: timezone.value } : {}),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return String(dateStr);
  }
}

function mapPurchasedProduct(product: PurchasedProductCard): ProductCardItem {
  return {
    name: product.name,
    price: showIncVat.value
      ? (product.priceIncVatFormatted ?? String(product.priceIncVat ?? '-'))
      : (product.priceExVatFormatted ?? String(product.priceExVat ?? '-')),
    articleNumber: product.articleNumber,
    imageFileName: product.imageFileName ?? null,
    imageUrl: product.imageUrl ?? null,
    alias: product.alias ?? null,
    skuId: product.skuId,
    skuCount: product.skuCount,
    configurable: product.configurable,
  };
}
</script>

<template>
  <PortalShell>
    <!-- Stat Cards: two columns on mobile, one per card on large screens. -->
    <div
      data-testid="overview-stats"
      :class="['mb-6 grid grid-cols-2 gap-4', STAT_GRID_COLUMNS[statCardCount]]"
    >
      <PortalStatCard
        v-if="showQuotes"
        :icon="FileText"
        :count="quotesStore.pendingCount"
        :label="t('portal.overview.stat.pending_quotations')"
        :subtitle="nearestQuoteExpirySubtitle"
        :show-dot="quotesStore.pendingCount > 0"
        :to="localePath('/portal/quotations')"
      />
      <PortalStatCard
        v-if="showOrders"
        :icon="ShoppingBag"
        :count="orderCount"
        :label="t('portal.overview.stat.orders_placed')"
        :subtitle="latestOrderSubtitle"
        :to="localePath('/portal/orders')"
      />
      <PortalStatCard
        :class="showPersons ? undefined : loneCardClass"
        :icon="Package"
        :count="purchasedProductCount"
        :label="t('portal.overview.stat.purchased_products')"
        :subtitle="mostPurchasedSubtitle"
        :to="localePath('/portal/products')"
      />
      <PortalStatCard
        v-if="showPersons"
        :class="loneCardClass"
        :icon="Users"
        :count="buyerCount"
        :label="t('portal.overview.stat.persons_in_org')"
        :to="localePath(PERSONS_PATH)"
      />
    </div>

    <!-- Latest Orders — bordered card per Figma -->
    <div
      v-if="showOrders"
      class="border-card-border mb-6 rounded-lg border bg-white p-6"
    >
      <div class="mb-4 flex items-center justify-between">
        <h3 class="text-xl font-semibold">
          {{ t('portal.overview.latest_orders') }}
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
      <div
        v-else-if="ordersError"
        data-testid="latest-orders-error"
        class="py-8 text-center"
      >
        <p class="text-muted-foreground mb-4 text-sm">
          {{ t('portal.orders.error_loading') }}
        </p>
        <Button
          data-testid="latest-orders-retry"
          variant="link"
          size="sm"
          @click="refreshOrders()"
        >
          {{ t('portal.orders.retry') }}
        </Button>
      </div>
      <PortalOrdersTable v-else :orders="orders" :limit="5" />
    </div>

    <!-- Pending Quotations & Your Lists; one alone takes the full width. -->
    <div
      v-if="showQuotes || showLists"
      data-testid="overview-lists-row"
      :class="[
        'mb-6 grid grid-cols-1 gap-6',
        { 'lg:grid-cols-2': showQuotes && showLists },
      ]"
    >
      <!-- Pending Quotations mini-table -->
      <div
        v-if="showQuotes"
        class="border-card-border rounded-lg border bg-white p-6"
      >
        <div class="mb-4 flex items-center justify-between">
          <h3 class="text-xl font-semibold">
            {{ t('portal.overview.pending_quotations') }}
          </h3>
          <Button
            v-if="recentPendingQuotes.length"
            as-child
            variant="secondary"
            size="sm"
          >
            <NuxtLink :to="localePath('/portal/quotations')">
              {{ t('portal.overview.view_all') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </NuxtLink>
          </Button>
        </div>
        <!-- Mobile cards -->
        <div
          v-if="recentPendingQuotes.length === 0"
          data-testid="pending-quotations-empty"
          class="text-muted-foreground py-6 text-center text-sm"
        >
          {{ t('portal.overview.no_quotations') }}
        </div>
        <!-- One handle for the list, wrapping both responsive shapes below.
             It sits on the `v-else` rather than around the whole block so its
             presence still means "the list has rows". -->
        <div v-else data-testid="pending-quotations-table">
          <!-- Mobile cards -->
          <div class="space-y-2 md:hidden">
            <NuxtLink
              v-for="quote in recentPendingQuotes"
              :key="quote.id"
              :to="localePath(`/portal/quotations/${quote.id}`)"
              data-testid="pending-quote-row"
              class="hover:bg-muted/50 flex items-center justify-between rounded-lg border p-3 transition-colors"
            >
              <div>
                <div class="text-sm font-medium">
                  {{ quote.quoteNumber || '—' }}
                </div>
                <div class="text-muted-foreground text-xs">
                  {{ formatDate(quote.createdAt) }}
                </div>
              </div>
              <div class="text-right">
                <div class="text-sm font-medium">
                  {{ quoteTotal(quote) }}
                </div>
                <Badge :variant="getQuoteStatusVariant(quote.status)">
                  {{ t(getQuoteStatusLabelKey(quote.status)) }}
                </Badge>
              </div>
            </NuxtLink>
          </div>
          <!-- Desktop table -->
          <div class="hidden overflow-x-auto md:block">
            <table class="w-full text-sm">
              <thead>
                <tr class="border-border border-b text-left">
                  <th class="py-3 pr-4 font-medium">
                    {{ t('portal.quotations.quote_number') }}
                  </th>
                  <th class="py-3 pr-4 font-medium">
                    {{ t('portal.quotations.created') }}
                  </th>
                  <th class="py-3 pr-4 font-medium">
                    {{ t('portal.quotations.status') }}
                  </th>
                  <th class="py-3 pr-4 font-medium">
                    {{ t('portal.quotations.total') }}
                  </th>
                  <th class="py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="quote in recentPendingQuotes"
                  :key="quote.id"
                  data-testid="pending-quote-row"
                  class="border-border hover:bg-muted/50 border-b transition-colors"
                >
                  <td class="py-3 pr-4 font-medium">
                    {{ quote.quoteNumber || '—' }}
                  </td>
                  <td class="py-3 pr-4">
                    {{ formatDate(quote.createdAt) }}
                  </td>
                  <td class="py-3 pr-4">
                    <Badge :variant="getQuoteStatusVariant(quote.status)">
                      {{ t(getQuoteStatusLabelKey(quote.status)) }}
                    </Badge>
                  </td>
                  <td class="py-3 pr-4">{{ quoteTotal(quote) }}</td>
                  <td class="py-3 text-right">
                    <PortalRowAction
                      :to="localePath(`/portal/quotations/${quote.id}`)"
                      :label="t('portal.quotations.view')"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Your Lists mini-table -->
      <div
        v-if="showLists"
        class="border-card-border rounded-lg border bg-white p-6"
      >
        <div class="mb-4 flex items-center justify-between">
          <h3 class="text-xl font-semibold">
            {{ t('portal.overview.your_lists') }}
          </h3>
          <Button
            v-if="recentLists.length"
            as-child
            variant="secondary"
            size="sm"
          >
            <NuxtLink :to="localePath('/portal/lists')">
              {{ t('portal.overview.view_all') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </NuxtLink>
          </Button>
        </div>
        <div
          v-if="listsPending"
          class="text-muted-foreground py-8 text-center text-sm"
        >
          {{ t('common.loading') }}
        </div>
        <div
          v-else-if="recentLists.length === 0"
          data-testid="your-lists-empty"
          class="text-muted-foreground py-6 text-center text-sm"
        >
          {{ t('portal.overview.no_lists') }}
        </div>
        <!-- Same wrapper rule as the pending quotations list above. -->
        <div v-else data-testid="your-lists-table">
          <!-- Mobile cards -->
          <div class="space-y-2 md:hidden">
            <NuxtLink
              v-for="list in recentLists"
              :key="list.id"
              :to="localePath(`/portal/saved-lists/${list.id}`)"
              data-testid="your-list-row"
              class="hover:bg-muted/50 flex items-center justify-between rounded-lg border p-3 transition-colors"
            >
              <div>
                <div class="text-sm font-medium">{{ list.name }}</div>
                <div class="text-muted-foreground text-xs">
                  {{ list.items?.length ?? 0 }}
                  {{ t('portal.saved_lists.columns.products').toLowerCase() }}
                </div>
              </div>
              <ChevronRight class="text-muted-foreground size-4" />
            </NuxtLink>
          </div>
          <!-- Desktop table -->
          <div class="hidden overflow-x-auto md:block">
            <table class="w-full text-sm">
              <thead>
                <tr class="border-border border-b text-left">
                  <th class="py-3 pr-4 font-medium">
                    {{ t('portal.saved_lists.columns.name') }}
                  </th>
                  <th class="py-3 pr-4 font-medium">
                    {{ t('portal.saved_lists.columns.modified') }}
                  </th>
                  <th class="py-3 pr-4 font-medium">
                    {{ t('portal.saved_lists.columns.products') }}
                  </th>
                  <th class="py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="list in recentLists"
                  :key="list.id"
                  data-testid="your-list-row"
                  class="border-border hover:bg-muted/50 border-b transition-colors"
                >
                  <td class="py-3 pr-4">{{ list.name }}</td>
                  <td class="py-3 pr-4">{{ formatDate(list.updatedAt) }}</td>
                  <td class="py-3 pr-4">{{ list.items?.length ?? 0 }}</td>
                  <td class="py-3 text-right">
                    <PortalRowAction
                      :to="localePath(`/portal/saved-lists/${list.id}`)"
                      :label="t('portal.quotations.view')"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>

    <!-- Purchased Products — bordered card per Figma -->
    <div class="border-card-border rounded-lg border bg-white p-6">
      <div class="mb-4 flex items-center justify-between">
        <h3 class="text-xl font-semibold">
          {{ t('portal.overview.purchased_products') }}
        </h3>
        <Button
          v-if="recentProducts.length"
          as-child
          variant="secondary"
          size="sm"
        >
          <NuxtLink :to="localePath('/portal/products')">
            {{ t('portal.overview.view_all') }}
            <ArrowRight class="size-4" aria-hidden="true" />
          </NuxtLink>
        </Button>
      </div>
      <div
        v-if="productsPending"
        class="text-muted-foreground py-8 text-center text-sm"
      >
        {{ t('common.loading') }}
      </div>
      <div
        v-else-if="productsError"
        data-testid="purchased-products-error"
        class="py-8 text-center"
      >
        <p class="text-muted-foreground mb-4 text-sm">
          {{ t('portal.purchased_products.error_loading') }}
        </p>
        <Button
          data-testid="purchased-products-retry"
          variant="link"
          size="sm"
          @click="refreshProducts()"
        >
          {{ t('portal.purchased_products.retry') }}
        </Button>
      </div>
      <p
        v-else-if="recentProducts.length === 0"
        data-testid="purchased-products-empty"
        class="text-muted-foreground text-sm"
      >
        {{ t('portal.overview.no_products') }}
      </p>
      <div
        v-else
        data-testid="purchased-products-grid"
        class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div
          v-for="product in recentProducts"
          :key="product.articleNumber"
          data-testid="purchased-product-card"
        >
          <ProductCard :product="mapPurchasedProduct(product)" />
        </div>
      </div>
    </div>
  </PortalShell>
</template>
