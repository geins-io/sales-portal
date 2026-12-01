<script setup lang="ts">
import { useElementSize } from '@vueuse/core';
import { Building2 } from 'lucide-vue-next';
import { Button } from '~/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '~/components/ui/sheet';
import { useAuthStore } from '~/stores/auth';
import SalesRepCustomerPicker from './SalesRepCustomerPicker.vue';

const { t } = useI18n();
const authStore = useAuthStore();

const rep = computed(() =>
  authStore.inCustomerSession ? authStore.salesRep : null,
);
const company = computed(() => authStore.sessionCompany);

const switchOpen = ref(false);

// Both bars stick to the top: this one sits right under the CMS preview bar,
// whose height grows when it wraps on a narrow screen.
const previewBar = shallowRef<HTMLElement | null>(null);
onMounted(() => {
  previewBar.value = document.querySelector('[data-testid="preview-banner"]');
});
const { height: previewHeight } = useElementSize(previewBar, undefined, {
  box: 'border-box',
});

// The store's sticky header sits under both bars, or the bar would cover its
// Log out, the rep's only way to sign out.
const root = shallowRef<HTMLElement | null>(null);
const { height } = useElementSize(root, undefined, { box: 'border-box' });
function setHeaderTop(top: string | null) {
  const style = document.documentElement.style;
  if (top) style.setProperty('--header-sticky-top', top);
  else style.removeProperty('--header-sticky-top');
}
// A post effect: it never runs on the server.
watchPostEffect(() => {
  setHeaderTop(
    root.value && height.value
      ? `${previewHeight.value + height.value}px`
      : null,
  );
});
onBeforeUnmount(() => setHeaderTop(null));
</script>

<template>
  <!--
    Above the sticky header (z-50), but under every open panel or dialog (the
    cart, Switch company), whose overlay and content sit at z-50 too.
  -->
  <div
    v-if="rep && company"
    ref="root"
    data-testid="sales-rep-banner"
    class="bg-info sticky z-60 flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-white shadow-[0_2px_8px_rgba(0,0,0,.25)] md:flex-nowrap md:px-5 [body:has([role=dialog][data-state=open])_&]:z-40"
    :style="{ top: `${previewHeight}px` }"
  >
    <div class="flex min-w-0 items-center gap-2">
      <Building2 class="size-4 shrink-0" aria-hidden="true" />
      <p class="min-w-0 truncate text-sm">
        {{ t('sales_rep.banner.working_for') }}
        <strong class="font-semibold">{{ company.name }}</strong>
        <span v-if="company.customerNumber" class="text-white/80">
          ·
          {{
            t('sales_rep.customer_number', { number: company.customerNumber })
          }}
        </span>
      </p>
    </div>
    <p class="hidden min-w-0 truncate text-xs text-white/80 md:block">
      {{ rep.name }}, {{ rep.organization.name }}
    </p>

    <span class="hidden flex-1 md:block" />

    <Button
      variant="ghost"
      size="sm"
      class="ml-auto text-white hover:bg-white/15 hover:text-white md:ml-0"
      data-testid="sales-rep-switch"
      @click="switchOpen = true"
    >
      {{ t('sales_rep.banner.switch') }}
    </Button>

    <Sheet v-model:open="switchOpen">
      <SheetContent
        side="right"
        class="flex w-full flex-col gap-0 sm:max-w-md"
        data-testid="sales-rep-switch-panel"
      >
        <SheetHeader class="border-border border-b">
          <SheetTitle>{{ t('sales_rep.panel.title') }}</SheetTitle>
          <SheetDescription>
            {{ t('sales_rep.panel.description', { name: company.name }) }}
          </SheetDescription>
        </SheetHeader>
        <div class="flex min-h-0 flex-1 flex-col p-4">
          <!-- Read fresh on every opening: a company moved away is gone. -->
          <SalesRepCustomerPicker v-if="switchOpen" class="min-h-0 flex-1" />
        </div>
      </SheetContent>
    </Sheet>
  </div>
</template>
