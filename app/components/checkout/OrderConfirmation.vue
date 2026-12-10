<script setup lang="ts">
import { CircleCheck } from 'lucide-vue-next';
import { useSessionStorage } from '@vueuse/core';
import { Button } from '~/components/ui/button';
import { useAppStore } from '~/stores/app';
import { useAuthStore } from '~/stores/auth';
import {
  PLACED_ORDERS_KEY,
  type PlacedOrders,
} from '~/utils/sales-rep-placed-order';

/**
 * The confirmation's own top part. The order itself renders in the default
 * slot, below the card, with the portal order page's components.
 */
const props = defineProps<{
  /**
   * Human-friendly numeric order id forwarded from the checkout page in the
   * URL, so the badge renders before the order is readable.
   */
  orderNumber?: string;
  /**
   * The order's public id, which is the key the portal's order endpoints take.
   * Distinct from `orderNumber`, which is the numeric id shown to the buyer.
   */
  publicOrderId?: string;
}>();

const { t } = useI18n();
const { localePath } = useLocaleMarket();
// The portal is for signed-in buyers; a guest's order has no page there.
const authStore = useAuthStore();
const appStore = useAppStore();

/**
 * Where "view order in the portal" goes: the order's own page.
 *
 * A freshly placed order is not readable for several seconds, so the page
 * could otherwise answer 404. `awaiting` tells it to wait for this order
 * instead. The list only when there is no order id at all.
 */
const viewOrderLink = computed(() => {
  if (!props.publicOrderId) return localePath('/portal/orders');
  const id = encodeURIComponent(props.publicOrderId);
  return `${localePath(`/portal/orders/${id}`)}?awaiting=${id}`;
});

// Read after mount: on a reload the server has no session storage, and a
// read during setup would render differently in the browser.
const placedOrders = useSessionStorage<PlacedOrders>(
  PLACED_ORDERS_KEY,
  {},
  { initOnMounted: true },
);

/**
 * A rep's order in a customer session: who placed it for whom, and where its
 * confirmation went as the checkout saved it. Null for everyone else, and on
 * the hosted-checkout return, which has no order id.
 */
const repOrder = computed(() => {
  const rep = authStore.salesRep;
  const session = rep?.sessionCompany;
  if (!rep || !session || !props.publicOrderId) return null;
  const saved = placedOrders.value[props.publicOrderId];
  return {
    rep: rep.name,
    organisation: rep.organization.name,
    customer: saved?.customer ?? session.name,
    saved,
    session: session.name,
  };
});
</script>

<template>
  <div data-testid="order-confirmation">
    <article
      class="bg-card border-card-border mx-auto max-w-3xl rounded-xl border px-8 py-10 sm:p-12"
    >
      <!-- Header: icon + heading + subtitle + badge -->
      <header class="flex flex-col items-center gap-3 text-center">
        <CircleCheck class="text-primary size-12" data-testid="confirm-icon" />
        <h1 class="text-2xl font-bold sm:text-3xl">
          {{ t('order_confirmation.thank_you') }}
        </h1>
        <p class="text-muted-foreground max-w-md text-sm">
          {{ t('order_confirmation.confirmation_subtitle') }}
        </p>
        <p
          v-if="repOrder"
          class="text-foreground max-w-md text-sm"
          data-testid="confirmation-sales-rep-placed-by"
        >
          {{
            t('sales_rep.confirmation.placed_by', {
              rep: repOrder.rep,
              organisation: repOrder.organisation,
              customer: repOrder.customer,
            })
          }}
          <template v-if="repOrder.saved?.contact">
            {{
              t('sales_rep.confirmation.sent_to_contact', {
                name: repOrder.saved.contact,
              })
            }}
          </template>
          <template v-else-if="repOrder.saved">
            {{ t('sales_rep.confirmation.sent_to_you') }}
          </template>
        </p>
        <div
          v-if="orderNumber"
          class="bg-muted mt-2 inline-flex items-center gap-2 rounded-md px-4 py-2"
          data-testid="order-number"
        >
          <span
            class="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
          >
            {{ t('order_confirmation.order_number') }}:
          </span>
          <span class="text-sm font-semibold">{{ orderNumber }}</span>
        </div>
      </header>

      <!-- Full-width CTA, signed-in buyers only -->
      <NuxtLink
        v-if="authStore.isAuthenticated"
        :to="viewOrderLink"
        class="bg-button-background text-button-text hover:bg-button-background/90 mt-8 flex w-full items-center justify-center rounded-md px-6 py-3 text-sm font-semibold transition-colors"
        data-testid="view-order-cta"
      >
        {{ t('order_confirmation.view_order_in_portal') }}
      </NuxtLink>
    </article>

    <slot />

    <!-- A rep goes on for the customer, or to another one -->
    <div v-if="repOrder" class="mt-6 flex flex-wrap justify-center gap-3">
      <Button variant="outline" as-child>
        <NuxtLink :to="localePath('/')" data-testid="confirmation-continue-for">
          {{
            t('sales_rep.confirmation.continue_for', {
              customer: repOrder.session,
            })
          }}
        </NuxtLink>
      </Button>
      <Button
        type="button"
        variant="outline"
        data-testid="confirmation-switch-company"
        @click="appStore.salesRepSwitchOpen = true"
      >
        {{ t('sales_rep.banner.switch') }}
      </Button>
    </div>

    <!-- Back to store link below the card -->
    <div v-else class="mt-6 text-center">
      <NuxtLink
        :to="localePath('/')"
        class="text-primary text-sm font-medium hover:opacity-80"
        data-testid="back-to-store"
      >
        &larr; {{ t('order_confirmation.back_to_store') }}
      </NuxtLink>
    </div>
  </div>
</template>
