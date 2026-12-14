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
import { buyerName } from '~/utils/sales-rep-placed-order';

const props = withDefaults(
  defineProps<{
    rep: SalesRepProfile;
    buyers?: CompanyBuyer[];
    disabled?: boolean;
    /**
     * `order`: the orderer on the checkout, contact optional. `request`: the
     * sender of a quotation request, contact required.
     */
    kind?: 'order' | 'request';
    /** A message shown under the contact field. */
    error?: string;
  }>(),
  { buyers: () => [], disabled: false, kind: 'order', error: '' },
);

/** The chosen buyer's id (their email); '' = no contact person. */
const contactId = defineModel<string>('contactId', { default: '' });

const { t } = useI18n();

// A select item cannot carry an empty value, so "none" has its own.
const NO_CONTACT = 'none';

const isRequest = computed(() => props.kind === 'request');

const activeBuyers = computed(() => props.buyers.filter((b) => b.active));

const selected = computed({
  get: () => contactId.value || (isRequest.value ? undefined : NO_CONTACT),
  set: (value: string) => {
    contactId.value = value === NO_CONTACT ? '' : value;
  },
});

// The field's own text, so the trigger is never empty before the list mounts.
const selectedLabel = computed(() => {
  const chosen = activeBuyers.value.find((b) => b.id === contactId.value);
  if (chosen) return buyerName(chosen);
  return isRequest.value
    ? t('sales_rep.quote_request.contact_placeholder')
    : t('sales_rep.checkout.contact_none');
});
</script>

<template>
  <Card data-testid="checkout-sales-rep-orderer">
    <CheckoutCardHeader
      :icon="UserRound"
      :title="
        isRequest
          ? t('sales_rep.quote_request.sender_title')
          : t('sales_rep.checkout.orderer_title')
      "
    />
    <CardContent class="grid grid-cols-1 gap-6 px-6 sm:grid-cols-2">
      <div data-testid="checkout-sales-rep-placed-by">
        <p class="text-foreground text-xs font-medium tracking-wide uppercase">
          {{
            isRequest
              ? t('sales_rep.quote_request.sent_by')
              : t('sales_rep.checkout.placed_by')
          }}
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

      <p
        v-if="isRequest && !activeBuyers.length"
        role="alert"
        class="text-danger text-sm"
        data-testid="checkout-sales-rep-no-buyers"
      >
        {{
          t('sales_rep.quote_request.no_buyers', {
            name: rep.sessionCompany?.name ?? '',
          })
        }}
      </p>
      <div v-else class="space-y-2">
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
            :aria-invalid="error ? 'true' : undefined"
          >
            <SelectValue>{{ selectedLabel }}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-if="!isRequest" :value="NO_CONTACT">
              {{ t('sales_rep.checkout.contact_none') }}
            </SelectItem>
            <SelectItem
              v-for="buyer in activeBuyers"
              :key="buyer.id"
              :value="buyer.id"
            >
              {{ buyerName(buyer) }}
            </SelectItem>
          </SelectContent>
        </Select>
        <p
          v-if="error"
          role="alert"
          class="text-danger text-sm"
          data-testid="checkout-sales-rep-contact-error"
        >
          {{ error }}
        </p>
        <p class="text-muted-foreground text-xs">
          {{
            isRequest
              ? t('sales_rep.quote_request.contact_hint', { email: rep.email })
              : t('sales_rep.checkout.contact_hint', { email: rep.email })
          }}
        </p>
      </div>
    </CardContent>
  </Card>
</template>
