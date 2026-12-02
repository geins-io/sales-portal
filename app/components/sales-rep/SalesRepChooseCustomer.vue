<script setup lang="ts">
import { Card, CardContent } from '~/components/ui/card';
import { Button } from '~/components/ui/button';
import { useLogout } from '~/composables/useLogout';
import { useAuthStore } from '~/stores/auth';
import SalesRepCustomerPicker from './SalesRepCustomerPicker.vue';

const { t } = useI18n();
const authStore = useAuthStore();
const { logout } = useLogout();

function retry() {
  reloadNuxtApp({ force: true });
}

/** The customer session ran out and could not be renewed on this page load. */
const unavailable = computed(() =>
  authStore.salesRepRefusal === 'SALES_REP_SESSION_UNAVAILABLE'
    ? { name: authStore.salesRepRefusedCompany?.name ?? null }
    : null,
);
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
      <CardContent
        v-else-if="authStore.salesRepInactive"
        class="px-6 pt-8 pb-6"
        data-testid="sales-rep-inactive"
      >
        <h1 class="text-xl font-semibold tracking-tight">
          {{ t('sales_rep.inactive.title') }}
        </h1>
        <p class="text-muted-foreground mt-2 text-sm">
          {{ t('sales_rep.inactive.text') }}
        </p>
        <div class="border-border mt-6 border-t pt-4 text-center">
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground text-sm"
            data-testid="sales-rep-sign-out"
            @click="logout"
          >
            {{ t('sales_rep.inactive.sign_out') }}
          </button>
        </div>
      </CardContent>
      <CardContent
        v-else
        class="flex max-h-[min(44rem,calc(100vh-6rem))] flex-col px-6 pt-8 pb-6"
      >
        <div class="mb-6">
          <h1 class="text-xl font-semibold tracking-tight">
            {{ t('sales_rep.choose_customer.title') }}
          </h1>
          <p
            v-if="authStore.salesRep"
            class="text-muted-foreground mt-1 text-sm"
          >
            {{
              t('sales_rep.choose_customer.signed_in_as', {
                name: authStore.salesRep.name,
                organisation: authStore.salesRep.organization.name,
              })
            }}
          </p>
        </div>
        <p
          v-if="unavailable"
          role="alert"
          class="text-destructive mb-4 text-sm"
          data-testid="sales-rep-session-unavailable"
        >
          {{
            unavailable.name
              ? t('sales_rep.session.unavailable', { name: unavailable.name })
              : t('sales_rep.session.unavailable_unnamed')
          }}
        </p>
        <!--
          A rep already working for a company came here to switch; one who
          lost a customer is here to read why first.
        -->
        <SalesRepCustomerPicker
          :auto-open-single="
            !authStore.inCustomerSession && !authStore.salesRepMustChoose
          "
          class="min-h-0 flex-1"
        />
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
