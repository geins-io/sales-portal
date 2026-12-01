<script setup lang="ts">
import { Card, CardContent } from '~/components/ui/card';
import { Button } from '~/components/ui/button';
import { useLogout } from '~/composables/useLogout';
import { useAuthStore } from '~/stores/auth';

const { t } = useI18n();
const authStore = useAuthStore();
const { logout } = useLogout();

function retry() {
  reloadNuxtApp({ force: true });
}
</script>

<template>
  <div
    class="bg-site-background flex min-h-screen items-start justify-center px-4 py-12 sm:items-center"
  >
    <Card class="w-full max-w-lg" data-testid="sales-rep-choose-customer">
      <CardContent
        v-if="authStore.salesRepUnavailable"
        class="px-6 pt-8 pb-6"
        data-testid="sales-rep-unavailable"
      >
        <h1 class="text-xl font-semibold tracking-tight">
          {{ t('sales_rep.choose_customer.unavailable_title') }}
        </h1>
        <p class="text-muted-foreground mt-2 text-sm">
          {{ t('sales_rep.choose_customer.unavailable_text') }}
        </p>
        <Button class="mt-6" data-testid="sales-rep-retry" @click="retry">
          {{ t('sales_rep.choose_customer.retry') }}
        </Button>
        <div class="border-border mt-6 border-t pt-4 text-center">
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground text-sm"
            data-testid="sales-rep-sign-out"
            @click="logout"
          >
            {{ t('sales_rep.choose_customer.sign_out') }}
          </button>
        </div>
      </CardContent>
      <CardContent v-else class="px-6 pt-8 pb-6">
        <h1 class="text-xl font-semibold tracking-tight">
          {{ t('sales_rep.choose_customer.title') }}
        </h1>
        <p v-if="authStore.salesRep" class="text-muted-foreground mt-1 text-sm">
          {{
            t('sales_rep.choose_customer.signed_in_as', {
              name: authStore.salesRep.name,
              organisation: authStore.salesRep.organization.name,
            })
          }}
        </p>
        <p class="mt-6 text-sm" data-testid="sales-rep-not-yet">
          {{ t('sales_rep.choose_customer.not_available_yet') }}
        </p>
        <div class="border-border mt-6 border-t pt-4 text-center">
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground text-sm"
            data-testid="sales-rep-sign-out"
            @click="logout"
          >
            {{ t('sales_rep.choose_customer.sign_out') }}
          </button>
        </div>
      </CardContent>
    </Card>
  </div>
</template>
