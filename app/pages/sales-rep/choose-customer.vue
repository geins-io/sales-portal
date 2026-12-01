<script setup lang="ts">
// Step two of a rep's sign-in. Only a rep who buys for no company reaches it;
// `sales-rep.global.ts` sends everyone else away.
definePageMeta({ layout: false, middleware: 'auth' });

const { t } = useI18n();

useHead({ title: computed(() => t('sales_rep.choose_customer.title')) });
</script>

<template>
  <SalesRepChooseCustomer />
</template>
