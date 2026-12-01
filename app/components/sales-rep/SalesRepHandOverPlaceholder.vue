<script setup lang="ts">
// Stands in for starting a session for the chosen company until that exists.
import type { SalesRepCompany } from '#shared/types/sales-rep';
import { Button } from '~/components/ui/button';

defineProps<{ company: SalesRepCompany }>();
const emit = defineEmits<{ back: [] }>();

const { t } = useI18n();
</script>

<template>
  <div data-testid="sales-rep-hand-over" class="space-y-4">
    <div class="rounded-md border px-3 py-2.5">
      <p class="font-medium">{{ company.name }}</p>
      <p v-if="company.customerNumber" class="text-muted-foreground text-xs">
        {{ t('sales_rep.customer_number', { number: company.customerNumber }) }}
      </p>
    </div>
    <p class="text-sm">{{ t('sales_rep.hand_over.text') }}</p>
    <Button
      variant="outline"
      data-testid="sales-rep-choose-other"
      @click="emit('back')"
    >
      {{ t('sales_rep.hand_over.choose_other') }}
    </Button>
  </div>
</template>
