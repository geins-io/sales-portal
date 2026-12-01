<script setup lang="ts">
// A direct link to one company, `?company={id}&to={path}`. It opens only when
// the API answers the company as one of the rep's.
import { useLocalStorage } from '@vueuse/core';
import { Card, CardContent } from '~/components/ui/card';
import { useAuthStore } from '~/stores/auth';
import { handOverToCustomer, type HandOver } from '~/utils/sales-rep-hand-over';
import { recentKey, withRecent } from '~/utils/sales-rep-recent';
import type { SalesRepCompany } from '#shared/types/sales-rep';
import { isSafeInternalPath } from '#shared/utils/redirect';
import SalesRepCustomerUnavailable from './SalesRepCustomerUnavailable.vue';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const companyId =
  typeof route.query.company === 'string' ? route.query.company : '';
const to = isSafeInternalPath(route.query.to) ? route.query.to : undefined;

// In the browser only: the hand-over below must run once, not on SSR as well.
const { data, error, refresh } = useFetch<{ company: SalesRepCompany }>(
  () => `/api/sales-rep/companies/${encodeURIComponent(companyId)}`,
  { immediate: companyId !== '', server: false, dedupe: 'defer' },
);

const handOver = ref<HandOver | null>(null);
const unavailable = computed(
  () =>
    companyId === '' ||
    error.value?.statusCode === 404 ||
    handOver.value === 'not-yours',
);
const failed = computed(() => !!error.value && !unavailable.value);

const recentIds = useLocalStorage<string[]>(
  recentKey(authStore.salesRep?.id ?? ''),
  [],
);
async function open(company: SalesRepCompany) {
  handOver.value = null;
  handOver.value = await handOverToCustomer(company, to);
}

watch(
  data,
  (answer) => {
    if (!answer) return;
    recentIds.value = withRecent(recentIds.value, answer.company.id);
    open(answer.company);
  },
  { immediate: true },
);
</script>

<template>
  <div
    class="bg-site-background flex min-h-screen items-start justify-center px-4 py-12 sm:items-center"
  >
    <Card class="w-full max-w-lg" data-testid="sales-rep-open">
      <CardContent class="px-6 pt-8 pb-6">
        <SalesRepCustomerUnavailable v-if="unavailable" />
        <div
          v-else-if="failed"
          class="py-8 text-center text-sm"
          data-testid="sales-rep-open-failed"
        >
          <p class="text-muted-foreground">
            {{ t('sales_rep.customers.load_failed') }}
          </p>
          <button
            type="button"
            class="text-primary mt-2 font-medium hover:underline"
            @click="refresh()"
          >
            {{ t('sales_rep.customers.retry') }}
          </button>
        </div>
        <div
          v-else-if="handOver === 'failed' && data"
          class="py-8 text-center text-sm"
          data-testid="sales-rep-open-failed"
        >
          <p class="text-muted-foreground">
            {{ t('sales_rep.customers.open_failed') }}
          </p>
          <button
            type="button"
            class="text-primary mt-2 font-medium hover:underline"
            @click="open(data.company)"
          >
            {{ t('sales_rep.customers.retry') }}
          </button>
        </div>
        <p
          v-else
          class="text-muted-foreground py-8 text-center text-sm"
          aria-live="polite"
        >
          {{ t('sales_rep.open.opening') }}
        </p>
      </CardContent>
    </Card>
  </div>
</template>
