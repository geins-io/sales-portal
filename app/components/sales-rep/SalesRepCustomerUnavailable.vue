<script setup lang="ts">
// A direct link to a company that is not, or no longer, one of the rep's.
// Nothing about the company is shown.
import { Building2 } from 'lucide-vue-next';
import { Button } from '~/components/ui/button';
import { SALES_REP_PICKER_PATH } from '#shared/utils/sales-rep-routes';

const { t } = useI18n();
const { localePath } = useLocaleMarket();
</script>

<template>
  <div data-testid="sales-rep-customer-unavailable" class="text-center">
    <Building2
      class="text-muted-foreground mx-auto size-8"
      aria-hidden="true"
    />
    <h1 class="mt-4 text-xl font-semibold">
      {{ t('sales_rep.unavailable.title') }}
    </h1>
    <p class="text-muted-foreground mt-2 text-sm">
      {{ t('sales_rep.unavailable.text') }}
    </p>
    <Button as-child class="mt-6">
      <NuxtLink :to="localePath(SALES_REP_PICKER_PATH)">
        {{ t('sales_rep.choose_customer.title') }}
      </NuxtLink>
    </Button>
  </div>
</template>
