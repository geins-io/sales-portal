<script setup lang="ts">
import { MapPin } from 'lucide-vue-next';
import type { StoreMarket } from '#shared/types/common';
import { useAuthStore } from '~/stores/auth';

const props = withDefaults(
  defineProps<{
    /** Display variant: icon-only button, text+icon button, or inline button row */
    variant?: 'icon' | 'text' | 'inline';
  }>(),
  { variant: 'icon' },
);

const { availableMarkets } = useTenant();
const { t, locale: currentLocale } = useI18n();
const {
  currentMarket,
  currentMarketId,
  switchMarket: switchMarketNav,
} = useLocaleMarket();
const authStore = useAuthStore();

/** One row: a market id with its alias, or an alias alone (no id known). */
interface MarketRow {
  id: string | null;
  alias: string;
  /** ISO country code; a `dk-eur` alias is no region code to name. */
  country: string | null;
  currency: string | null;
}

// One row per market id: two markets can share an alias (`DK|SEK`,
// `DK|DKK`), and each row is labelled with its own currency. A failed request
// leaves `data` null: the rows fall back to the store aliases, unlabelled.
const { data: channelMarkets } = useFetch<StoreMarket[]>('/api/markets', {
  dedupe: 'defer',
});

const rows = computed<MarketRow[]>(() => {
  if (!channelMarkets.value?.length) {
    return [...new Set(availableMarkets.value as string[])].map((alias) => ({
      id: null,
      alias,
      country: null,
      currency: null,
    }));
  }
  const all = channelMarkets.value.map((m) => ({
    id: m.id,
    alias: m.alias,
    country: m.country,
    currency: m.currency,
  }));
  // A signed-in buyer sees only their own markets; an unknown or empty list
  // shows every market (the buyer guard fails open the same way).
  const own = authStore.buyerMarkets;
  return own?.length ? all.filter((m) => own.includes(m.id)) : all;
});

/** The row the page is on: by market id, else the first row of the alias. */
const currentRow = computed(
  () =>
    rows.value.find((m) => m.id && m.id === currentMarketId.value) ??
    rows.value.find((m) => m.alias === currentMarket.value) ??
    null,
);

function isCurrent(m: MarketRow): boolean {
  return m === currentRow.value;
}

async function switchMarket(m: MarketRow) {
  await switchMarketNav(m.alias, m.id ?? undefined);
}

// The trigger shows the code with the market's currency, "DK (DKK)"; the
// option list the localized country name with it, "Danmark (DKK)". Without a
// known currency the code takes its place, and without a resolvable region
// (custom market codes, missing ICU data) the bare uppercase code is shown.
const regionNames = computed(() => {
  try {
    return new Intl.DisplayNames([currentLocale.value], { type: 'region' });
  } catch {
    return null;
  }
});

/** The trigger: "DK (DKK)", or "DK" when the currency is unknown. */
function marketShortLabel(m: MarketRow | null): string {
  const upper = (m?.country ?? m?.alias ?? currentMarket.value).toUpperCase();
  return m?.currency ? `${upper} (${m.currency})` : upper;
}

/** The localized country name, or null when the region cannot be named. */
function countryName(m: MarketRow): string | null {
  const upper = (m.country ?? m.alias).toUpperCase();
  try {
    const name = regionNames.value?.of(upper);
    return name && name !== upper ? name : null;
  } catch {
    // Malformed region code: no name.
    return null;
  }
}

function marketLabel(m: MarketRow): string {
  const upper = m.alias.toUpperCase();
  const name = countryName(m);
  return name ? `${name} (${m.currency ?? upper})` : upper;
}

// Display order: country name as shown, in the page language, then currency.
// The server's defaults keep channel order.
const sortedRows = computed(() => {
  const collator = new Intl.Collator(currentLocale.value);
  const name = (m: MarketRow) => countryName(m) ?? m.alias.toUpperCase();
  return [...rows.value].sort(
    (a, b) =>
      collator.compare(name(a), name(b)) ||
      (a.currency ?? '').localeCompare(b.currency ?? ''),
  );
});

const showSwitcher = computed(() => rows.value.length > 1);
</script>

<template>
  <!-- Inline: flat button row -->
  <div v-if="showSwitcher && props.variant === 'inline'" class="flex gap-1">
    <Button
      v-for="m in sortedRows"
      :key="m.id ?? m.alias"
      :variant="isCurrent(m) ? 'secondary' : 'ghost'"
      size="sm"
      @click="switchMarket(m)"
    >
      {{ marketShortLabel(m) }}
    </Button>
  </div>

  <!-- Dropdown: icon-only or text+icon trigger -->
  <DropdownMenu v-else-if="showSwitcher">
    <DropdownMenuTrigger as-child>
      <Button
        v-if="props.variant === 'text'"
        variant="ghost"
        size="sm"
        class="h-auto py-2"
        :aria-label="t('common.change_market')"
        data-testid="market-switcher-trigger"
      >
        <MapPin class="mr-2 hidden size-4 sm:block" />
        {{ marketShortLabel(currentRow) }}
      </Button>
      <Button
        v-else
        variant="ghost"
        size="icon"
        :aria-label="t('common.change_market')"
      >
        <MapPin class="size-4" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="end"
      class="max-h-[80dvh] w-screen rounded-none p-0 md:w-auto md:rounded-md md:p-1"
    >
      <DropdownMenuLabel>{{ t('common.market') }}</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        v-for="m in sortedRows"
        :key="m.id ?? m.alias"
        class="border-border border-b py-3 last:border-b-0 md:border-b-0 md:py-1.5"
        :class="{ 'font-semibold': isCurrent(m) }"
        :data-market-id="m.id ?? undefined"
        @click="switchMarket(m)"
      >
        {{ marketLabel(m) }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
