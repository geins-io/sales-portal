<script setup lang="ts">
import type { QuoteListItem } from '#shared/types/quote';
import {
  getQuoteStatusLabelKey,
  getQuoteStatusVariant,
} from '~/utils/quote-status';
import { Badge } from '~/components/ui/badge';

/** The start page's short quotation list: cards on mobile, a table above. */
defineProps<{
  quotes: QuoteListItem[];
}>();

const { t } = useI18n();
const { formatLocale } = useFormatLocale();
const { timezone } = useTenant();
const { localePath } = useLocaleMarket();
const { showIncVat } = useVatDisplay();

function quoteTotal(quote: QuoteListItem): string {
  return showIncVat.value ? quote.totalFormatted : quote.totalExVatFormatted;
}

function formatDate(dateStr: string | null | undefined): string {
  if (dateStr == null) return '-';
  try {
    return new Date(dateStr).toLocaleDateString(formatLocale.value, {
      ...(timezone.value ? { timeZone: timezone.value } : {}),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return String(dateStr);
  }
}
</script>

<template>
  <div>
    <!-- Mobile cards -->
    <div class="space-y-2 md:hidden">
      <NuxtLink
        v-for="quote in quotes"
        :key="quote.id"
        :to="localePath(`/portal/quotations/${quote.id}`)"
        data-testid="quote-summary-row"
        class="hover:bg-muted/50 flex items-center justify-between rounded-lg border p-3 transition-colors"
      >
        <div>
          <div class="text-sm font-medium">
            {{ quote.quoteNumber || '—' }}
          </div>
          <div class="text-muted-foreground text-xs">
            {{ formatDate(quote.createdAt) }}
          </div>
        </div>
        <div class="text-right">
          <div class="text-sm font-medium">
            {{ quoteTotal(quote) }}
          </div>
          <Badge :variant="getQuoteStatusVariant(quote.status)">
            {{ t(getQuoteStatusLabelKey(quote.status)) }}
          </Badge>
        </div>
      </NuxtLink>
    </div>
    <!-- Desktop table -->
    <div class="hidden overflow-x-auto md:block">
      <table class="w-full text-sm">
        <thead>
          <tr class="border-border border-b text-left">
            <th class="py-3 pr-4 font-medium">
              {{ t('portal.quotations.quote_number') }}
            </th>
            <th class="py-3 pr-4 font-medium">
              {{ t('portal.quotations.created') }}
            </th>
            <th class="py-3 pr-4 font-medium">
              {{ t('portal.quotations.status') }}
            </th>
            <th class="py-3 pr-4 font-medium">
              {{ t('portal.quotations.total') }}
            </th>
            <th class="py-3 font-medium" />
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="quote in quotes"
            :key="quote.id"
            data-testid="quote-summary-row"
            class="border-border hover:bg-muted/50 border-b transition-colors"
          >
            <td class="py-3 pr-4 font-medium">
              {{ quote.quoteNumber || '—' }}
            </td>
            <td class="py-3 pr-4">
              {{ formatDate(quote.createdAt) }}
            </td>
            <td class="py-3 pr-4">
              <Badge :variant="getQuoteStatusVariant(quote.status)">
                {{ t(getQuoteStatusLabelKey(quote.status)) }}
              </Badge>
            </td>
            <td class="py-3 pr-4">{{ quoteTotal(quote) }}</td>
            <td class="py-3 text-right">
              <PortalRowAction
                :to="localePath(`/portal/quotations/${quote.id}`)"
                :label="t('portal.quotations.view')"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
