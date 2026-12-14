<script setup lang="ts">
import { Card, CardContent } from '~/components/ui/card';
import { Button } from '~/components/ui/button';
import { useLogout } from '~/composables/useLogout';
import { useAuthStore } from '~/stores/auth';
import { handOverToOwnCompany } from '~/utils/sales-rep-hand-over';
import SalesRepCustomerPicker from './SalesRepCustomerPicker.vue';
import SalesRepOwnCompany from './SalesRepOwnCompany.vue';

const { t } = useI18n();
const authStore = useAuthStore();
const { logout } = useLogout();

function retry() {
  reloadNuxtApp({ force: true });
}

/** Also a buyer at its own company: that company is a place to work too. */
const buysForOwn = computed(
  () =>
    authStore.salesRep?.buysForOwnCompany === true ||
    authStore.salesRepChoosing,
);

// Only the not-active card reads it here; the picker reads its own.
const { data: ownCompany } = useFetch<{ id: string; name: string | null }>(
  '/api/sales-rep/own-company',
  {
    key: 'sales-rep-own-company',
    server: false,
    immediate: buysForOwn.value && authStore.salesRepInactive,
    watch: false,
    dedupe: 'defer',
  },
);
const openingOwn = ref(false);
const ownFailed = ref(false);

/** An inactive rep who also buys still buys at its own company. */
async function openOwn() {
  openingOwn.value = true;
  ownFailed.value = false;
  if ((await handOverToOwnCompany()) === 'handed-over') return;
  openingOwn.value = false;
  ownFailed.value = true;
}

/**
 * At sign-in a rep with a single customer goes straight on to it: until the
 * picker knows, the page only says it is loading. A rep already working for a
 * company came to switch; one who lost a customer is here to read why first.
 */
const openingSingle = ref(
  !authStore.inCustomerSession &&
    !authStore.salesRepMustChoose &&
    !buysForOwn.value,
);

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
        <template v-if="buysForOwn">
          <p
            v-if="ownFailed"
            role="alert"
            class="text-destructive mt-4 text-sm"
            data-testid="sales-rep-picker-open-failed"
          >
            {{ t('sales_rep.customers.open_failed') }}
          </p>
          <SalesRepOwnCompany
            class="mt-6"
            :name="ownCompany?.name ?? null"
            :current="false"
            :disabled="openingOwn"
            :opening="openingOwn"
            @open="openOwn"
          />
        </template>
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
        <p
          v-if="openingSingle"
          role="status"
          class="text-muted-foreground py-8 text-center text-sm"
          data-testid="sales-rep-choose-customer-loading"
        >
          {{ t('common.loading') }}
        </p>
        <div v-else class="mb-6">
          <h1 class="text-xl font-semibold tracking-tight">
            {{
              t(
                buysForOwn
                  ? 'sales_rep.choose_customer.title_both'
                  : 'sales_rep.choose_customer.title',
              )
            }}
          </h1>
          <p
            v-if="authStore.salesRep"
            class="text-muted-foreground mt-1 text-sm"
          >
            {{
              t(
                buysForOwn
                  ? 'sales_rep.choose_customer.signed_in_as_both'
                  : 'sales_rep.choose_customer.signed_in_as',
                {
                  name: authStore.salesRep.name,
                  organisation: authStore.salesRep.organization.name,
                },
              )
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
        <SalesRepCustomerPicker
          v-model:opening-single="openingSingle"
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
