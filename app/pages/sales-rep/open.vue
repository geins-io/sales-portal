<script setup lang="ts">
// A direct link to one of the rep's companies. Only a rep who buys for no
// company reaches it; `sales-rep.global.ts` sends everyone else away.
definePageMeta({ layout: false, middleware: 'auth' });

const { t } = useI18n();

useHead({ title: computed(() => t('sales_rep.open.title')) });
</script>

<template>
  <SalesRepOpenCustomer />
</template>
