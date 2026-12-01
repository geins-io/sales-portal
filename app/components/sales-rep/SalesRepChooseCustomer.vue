<script setup lang="ts">
import { Card, CardContent } from '~/components/ui/card';
import { Button } from '~/components/ui/button';
import { useLogout } from '~/composables/useLogout';
import { useAuthStore } from '~/stores/auth';
import type { SalesRepCompany } from '#shared/types/sales-rep';
import SalesRepCustomerPicker from './SalesRepCustomerPicker.vue';
import SalesRepHandOverPlaceholder from './SalesRepHandOverPlaceholder.vue';

const { t } = useI18n();
const authStore = useAuthStore();
const { logout } = useLogout();

/** Until a session can start, the chosen company shows in place of the list. */
const chosen = ref<SalesRepCompany | null>(null);
/** Back from a choice: a single company is not opened again. */
const cameBack = ref(false);

function chooseAnother() {
  chosen.value = null;
  cameBack.value = true;
}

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
        <SalesRepHandOverPlaceholder
          v-if="chosen"
          :company="chosen"
          @back="chooseAnother"
        />
        <SalesRepCustomerPicker
          v-else
          :auto-open-single="!cameBack"
          class="min-h-0 flex-1"
          @chosen="chosen = $event"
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
