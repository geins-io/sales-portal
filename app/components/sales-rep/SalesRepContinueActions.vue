<script setup lang="ts">
import { Button } from '~/components/ui/button';
import { useAppStore } from '~/stores/app';

/** After a rep's order or request: go on for the same customer, or switch. */
defineProps<{
  /** The company of the rep's customer session. */
  customer: string;
}>();

const { t } = useI18n();
const { localePath } = useLocaleMarket();
const appStore = useAppStore();
</script>

<template>
  <div class="flex flex-wrap justify-center gap-3">
    <Button variant="outline" as-child>
      <NuxtLink :to="localePath('/')" data-testid="confirmation-continue-for">
        {{ t('sales_rep.confirmation.continue_for', { customer }) }}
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
</template>
