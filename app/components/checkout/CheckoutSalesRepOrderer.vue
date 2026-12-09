<script setup lang="ts">
import { UserRound } from 'lucide-vue-next';
import type { CompanyBuyer } from '#shared/types/company';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { Card, CardContent } from '~/components/ui/card';
import { Label } from '~/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select';
import CheckoutCardHeader from '~/components/checkout/CheckoutCardHeader.vue';

const props = withDefaults(
  defineProps<{
    rep: SalesRepProfile;
    buyers?: CompanyBuyer[];
    disabled?: boolean;
  }>(),
  { buyers: () => [], disabled: false },
);

/** The chosen buyer's id (their email); '' = no contact person. */
const contactId = defineModel<string>('contactId', { default: '' });

const { t } = useI18n();

// A select item cannot carry an empty value, so "none" has its own.
const NO_CONTACT = 'none';

const activeBuyers = computed(() => props.buyers.filter((b) => b.active));

const selected = computed({
  get: () => contactId.value || NO_CONTACT,
  set: (value: string) => {
    contactId.value = value === NO_CONTACT ? '' : value;
  },
});

function buyerLabel(buyer: CompanyBuyer): string {
  return (
    [buyer.firstName, buyer.lastName].filter(Boolean).join(' ') || buyer.id
  );
}

// The field's own text, so the trigger is never empty before the list mounts.
const selectedLabel = computed(() => {
  const chosen = activeBuyers.value.find((b) => b.id === contactId.value);
  return chosen ? buyerLabel(chosen) : t('sales_rep.checkout.contact_none');
});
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

      <div class="space-y-2">
        <Label for="checkout-sales-rep-contact-id">
          {{ t('sales_rep.checkout.contact') }}
        </Label>
        <Select
          :model-value="selected"
          :disabled="disabled"
          @update:model-value="selected = String($event)"
        >
          <SelectTrigger
            id="checkout-sales-rep-contact-id"
            class="w-full"
            data-testid="checkout-sales-rep-contact-id"
          >
            <SelectValue>{{ selectedLabel }}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem :value="NO_CONTACT">
              {{ t('sales_rep.checkout.contact_none') }}
            </SelectItem>
            <SelectItem
              v-for="buyer in activeBuyers"
              :key="buyer.id"
              :value="buyer.id"
            >
              {{ buyerLabel(buyer) }}
            </SelectItem>
          </SelectContent>
        </Select>
        <p class="text-muted-foreground text-xs">
          {{ t('sales_rep.checkout.contact_hint', { email: rep.email }) }}
        </p>
      </div>
    </CardContent>
  </Card>
</template>
