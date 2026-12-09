<script setup lang="ts">
import { UserRound } from 'lucide-vue-next';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { Card, CardContent } from '~/components/ui/card';
import CheckoutCardHeader from '~/components/checkout/CheckoutCardHeader.vue';

defineProps<{
  rep: SalesRepProfile;
}>();

const { t } = useI18n();
</script>

<template>
  <Card data-testid="checkout-sales-rep-orderer">
    <CheckoutCardHeader
      :icon="UserRound"
      :title="t('sales_rep.checkout.orderer_title')"
    />
    <CardContent class="grid grid-cols-1 gap-6 px-6 sm:grid-cols-2">
      <div data-testid="checkout-sales-rep-placed-by">
        <p class="text-foreground text-xs font-medium tracking-wide uppercase">
          {{ t('sales_rep.checkout.placed_by') }}
        </p>
        <div class="text-muted-foreground mt-1 space-y-0.5 text-sm">
          <p>{{ rep.name }}</p>
          <p>
            {{
              t('sales_rep.checkout.rep_at', {
                organisation: rep.organization.name,
              })
            }}
          </p>
          <p>{{ rep.email }}</p>
        </div>
      </div>
    </CardContent>
  </Card>
</template>
