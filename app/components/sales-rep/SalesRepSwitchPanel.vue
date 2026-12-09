<script setup lang="ts">
import { storeToRefs } from 'pinia';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '~/components/ui/sheet';
import { useAppStore } from '~/stores/app';
import { useAuthStore } from '~/stores/auth';
import SalesRepCustomerPicker from './SalesRepCustomerPicker.vue';

/**
 * Switch company, opened from the rep banner in a customer session, and from
 * the top bar by a rep who also buys, at its own company, where there is no
 * banner to open it from.
 */
const { t } = useI18n();
const authStore = useAuthStore();
const { salesRepSwitchOpen } = storeToRefs(useAppStore());

const company = computed(() => authStore.sessionCompany);
const shown = computed(
  () => company.value !== null || authStore.salesRepAtOwnCompany,
);

const { data: ownCompany } = useFetch<{ id: string; name: string | null }>(
  '/api/sales-rep/own-company',
  {
    key: 'sales-rep-own-company',
    server: false,
    immediate: authStore.salesRepAtOwnCompany,
    watch: false,
    dedupe: 'defer',
  },
);

// Nothing to say about the own company until its name is known.
const description = computed(() => {
  if (company.value) {
    return t('sales_rep.panel.description', { name: company.value.name });
  }
  const own = ownCompany.value?.name;
  return own ? t('sales_rep.panel.description_own', { name: own }) : '';
});
</script>

<template>
  <Sheet v-if="shown" v-model:open="salesRepSwitchOpen">
    <SheetContent
      side="right"
      class="flex w-full flex-col gap-0 sm:max-w-md"
      data-testid="sales-rep-switch-panel"
    >
      <SheetHeader class="border-border border-b">
        <SheetTitle>{{ t('sales_rep.panel.title') }}</SheetTitle>
        <SheetDescription>{{ description }}</SheetDescription>
      </SheetHeader>
      <div class="flex min-h-0 flex-1 flex-col p-4">
        <!-- Read fresh on every opening: a company moved away is gone. -->
        <SalesRepCustomerPicker
          v-if="salesRepSwitchOpen"
          class="min-h-0 flex-1"
        />
      </div>
    </SheetContent>
  </Sheet>
</template>
