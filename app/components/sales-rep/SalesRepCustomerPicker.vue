<script setup lang="ts">
import {
  refDebounced,
  useElementVisibility,
  useLocalStorage,
} from '@vueuse/core';
import { LoaderCircle } from 'lucide-vue-next';
import type {
  SalesRepCompaniesByIdsResponse,
  SalesRepCompaniesResponse,
  SalesRepCompany,
} from '#shared/types/sales-rep';
import { Badge } from '~/components/ui/badge';
import { Input } from '~/components/ui/input';
import SalesRepOwnCompany from './SalesRepOwnCompany.vue';
import { useAuthStore } from '~/stores/auth';
import {
  handOverToCustomer,
  handOverToOwnCompany,
} from '~/utils/sales-rep-hand-over';
import { recentKey, withRecent } from '~/utils/sales-rep-recent';

/**
 * At sign-in: the only company may be opened straight away, so the picker
 * shows nothing yet. Set false once there is something to show after all.
 */
const openingSingle = defineModel<boolean>('openingSingle', {
  default: false,
});

const { t } = useI18n();
const authStore = useAuthStore();

const searchInput = ref('');
/** The search the rows were read with, once the typing has paused. */
const search = refDebounced(
  computed(() => searchInput.value.trim()),
  300,
);
const page = ref(0);
// Before the query recomputes, so a new search reads its first page.
watch(search, () => (page.value = 0), { flush: 'sync' });

const listQuery = computed(() => ({
  ...(search.value ? { search: search.value } : {}),
  page: page.value,
}));

// Search and page both change the query: the newest read wins. In the
// browser only, so a single company is handed over once, not on SSR as well.
const {
  data: listData,
  error: listError,
  status: listStatus,
  refresh: retryList,
} = useFetch<SalesRepCompaniesResponse>('/api/sales-rep/companies', {
  query: listQuery,
  server: false,
  dedupe: 'cancel',
});

const rows = ref<SalesRepCompany[]>([]);
/** Kept from the last answer: a failed read leaves no data. */
const count = ref(0);
watch(
  listData,
  (answer) => {
    if (!answer) return;
    count.value = answer.count;
    rows.value =
      page.value === 0
        ? answer.companies
        : [...rows.value, ...answer.companies];
  },
  { immediate: true },
);

const searching = computed(() => search.value !== '');
const loadingMore = computed(
  () => page.value > 0 && listStatus.value === 'pending',
);
/** A failed first page, also of a new search: no rows of an earlier read. */
const failedFirst = computed(() => !!listError.value && page.value === 0);
/** A failed later page: the rows so far stay, with a retry below them. */
const failedMore = computed(() => !!listError.value && page.value > 0);
// 'idle' is the server render: the read runs in the browser only. It is never
// idle again after the first read starts.
const firstLoad = computed(
  () =>
    (listStatus.value === 'idle' || listStatus.value === 'pending') &&
    page.value === 0 &&
    !listData.value,
);

const scroller = ref<HTMLElement | null>(null);
const end = ref<HTMLElement | null>(null);
const endInView = useElementVisibility(end, {
  scrollTarget: scroller,
  rootMargin: '0px 0px 200px 0px',
});
// Also re-checked after each page: the end can still be in view once it lands.
watch([endInView, listStatus, () => rows.value.length], () => {
  if (
    endInView.value &&
    listStatus.value === 'success' &&
    rows.value.length < count.value
  ) {
    page.value += 1;
  }
});

const recentIds = useLocalStorage<string[]>(
  recentKey(authStore.salesRep?.id ?? ''),
  [],
);
/** The company the rep works for now; null at sign-in. */
const current = computed(() => authStore.sessionCompany);
/** Also a buyer at its own company: that company is a place to work too. */
const buysForOwn = computed(
  () =>
    authStore.salesRep?.buysForOwnCompany === true ||
    authStore.salesRepChoosing,
);
// Working for a company, that company is read instead: recently used ones
// are not shown then, except to a rep who also buys, whose own company holds
// the top. localStorage exists only in the browser; read once, when the
// picker opens.
const byIds = current.value
  ? [
      current.value.id,
      ...(buysForOwn.value
        ? recentIds.value.filter((id) => id !== current.value?.id)
        : []),
    ]
  : recentIds.value;
const { data: recentData } = useFetch<SalesRepCompaniesByIdsResponse>(
  '/api/sales-rep/companies/by-ids',
  {
    query: computed(() => ({ ids: byIds.join(',') })),
    server: false,
    immediate: byIds.length > 0,
    watch: false,
    dedupe: 'defer',
  },
);
watch(recentData, (answer) => {
  if (!answer?.missing.length) return;
  recentIds.value = recentIds.value.filter(
    (id) => !answer.missing.includes(id),
  );
});

// A company refused on opening leaves the stored ids at once.
const recent = computed(() =>
  current.value && !buysForOwn.value
    ? []
    : (recentData.value?.companies ?? []).filter(
        (c) => recentIds.value.includes(c.id) && c.id !== current.value?.id,
      ),
);

const { data: ownCompany } = useFetch<{ id: string; name: string | null }>(
  '/api/sales-rep/own-company',
  {
    key: 'sales-rep-own-company',
    server: false,
    immediate: buysForOwn.value,
    watch: false,
    dedupe: 'defer',
  },
);
const ownName = computed(() => ownCompany.value?.name ?? null);
/** Offered whenever the rep also buys; a search keeps it only by its name. */
const ownShown = computed(() => {
  if (!buysForOwn.value) return false;
  if (!searching.value) return true;
  const name = ownName.value ?? t('sales_rep.picker.your_company');
  return name.toLowerCase().includes(search.value.toLowerCase());
});

type CurrentCompany = Omit<SalesRepCompany, 'access'>;

/** Read with its district; from the session until then, or if the read failed. */
const currentRow = computed((): CurrentCompany | null => {
  const company = current.value;
  if (!company) return null;
  const answer = recentData.value;
  if (answer?.missing.includes(company.id)) return null;
  return (
    answer?.companies.find((c) => c.id === company.id) ?? {
      ...company,
      district: null,
    }
  );
});

/** "Customer no: 777777 · Test district", or whichever of the two is there. */
function details(c: CurrentCompany): string {
  return [
    c.customerNumber &&
      t('sales_rep.customer_number', { number: c.customerNumber }),
    c.district?.name,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Every row but the company the rep already works for. */
function pickable(c: SalesRepCompany | CurrentCompany): c is SalesRepCompany {
  return 'access' in c && c.id !== current.value?.id;
}

const groups = computed(() => {
  const recentGroup = {
    key: 'recent',
    title: t('sales_rep.customers.recent'),
    rows: recent.value,
  };
  const currentGroup = currentRow.value
    ? {
        key: 'current',
        title: t('sales_rep.picker.current_title'),
        rows: [currentRow.value],
      }
    : null;
  // The ordinary picker shows the current company or the recent ones; a rep
  // who also buys gets both, under its own company.
  const top = buysForOwn.value
    ? [...(currentGroup ? [currentGroup] : []), recentGroup]
    : [currentGroup ?? recentGroup];
  const topIds = new Set(top.flatMap((g) => g.rows.map((c) => c.id)));
  const allTitle = buysForOwn.value
    ? t('sales_rep.picker.customer_companies')
    : topIds.size
      ? t('sales_rep.picker.others')
      : t('sales_rep.customers.all', { count: count.value });
  const shown = searching.value
    ? [
        {
          key: 'results',
          title: t('sales_rep.customers.results', { count: count.value }),
          rows: rows.value,
        },
      ]
    : [
        ...top,
        {
          key: 'all',
          title: allTitle,
          rows: rows.value.filter((c) => !topIds.has(c.id)),
        },
      ];
  return shown.filter((g) => g.rows.length);
});

const opening = ref<string | null>(null);
/**
 * The company that is no longer the rep's: lost while the rep worked for it
 * (the server keeps it until a customer is opened), or moved away between
 * reading the list and opening it.
 */
const moved = ref<{ name: string | null } | null>(
  authStore.salesRepLost ? { name: authStore.salesRepLost.name } : null,
);
const openFailed = ref(false);

async function open(company: SalesRepCompany) {
  if (opening.value) return;
  opening.value = company.id;
  moved.value = null;
  openFailed.value = false;
  recentIds.value = withRecent(recentIds.value, company.id);
  const handOver = await handOverToCustomer(company);
  // Handed over, the page is on its way to the store: the rows stay busy.
  if (handOver === 'handed-over') return;
  opening.value = null;
  openingSingle.value = false;
  if (handOver === 'failed') {
    openFailed.value = true;
    return;
  }
  moved.value = { name: company.name };
  recentIds.value = recentIds.value.filter((id) => id !== company.id);
  // The first page again; on it already, the query does not change.
  if (page.value === 0) retryList();
  else page.value = 0;
}

async function openOwn() {
  if (opening.value) return;
  opening.value = 'own';
  moved.value = null;
  openFailed.value = false;
  if ((await handOverToOwnCompany()) === 'handed-over') return;
  opening.value = null;
  openFailed.value = true;
}

// A rep with a single company has nothing to choose: at the first answer.
// A rep who also buys always has two places to work.
watch(
  [listData, listError],
  ([answer, error]) => {
    if (!openingSingle.value || !(answer || error)) return;
    const only =
      answer?.count === 1 && !buysForOwn.value ? answer.companies[0] : null;
    if (only) open(only);
    else openingSingle.value = false;
  },
  { immediate: true },
);
</script>

<template>
  <div
    v-if="!openingSingle"
    data-testid="sales-rep-picker"
    class="flex min-h-0 flex-col gap-4"
  >
    <Input
      v-model="searchInput"
      type="search"
      data-testid="sales-rep-picker-search"
      :placeholder="t('sales_rep.customers.search')"
      :aria-label="t('sales_rep.customers.search')"
    />

    <p
      v-if="moved"
      role="alert"
      class="text-destructive text-sm"
      data-testid="sales-rep-picker-moved"
    >
      {{
        moved.name
          ? t('sales_rep.customers.moved', { name: moved.name })
          : t('sales_rep.customers.moved_unnamed')
      }}
    </p>
    <p
      v-else-if="openFailed"
      role="alert"
      class="text-destructive text-sm"
      data-testid="sales-rep-picker-open-failed"
    >
      {{ t('sales_rep.customers.open_failed') }}
    </p>

    <div ref="scroller" class="min-h-0 space-y-5 overflow-y-auto">
      <SalesRepOwnCompany
        v-if="ownShown"
        :name="ownName"
        :current="authStore.salesRepAtOwnCompany"
        :disabled="!!opening"
        :opening="opening === 'own'"
        @open="openOwn"
      />
      <p
        v-if="firstLoad"
        class="text-muted-foreground py-8 text-center text-sm"
        data-testid="sales-rep-picker-loading"
      >
        {{ t('common.loading') }}
      </p>
      <div
        v-else-if="failedFirst"
        class="py-8 text-center text-sm"
        data-testid="sales-rep-picker-failed"
      >
        <p class="text-muted-foreground">
          {{ t('sales_rep.customers.load_failed') }}
        </p>
        <button
          type="button"
          class="text-primary mt-2 font-medium hover:underline"
          @click="retryList()"
        >
          {{ t('sales_rep.customers.retry') }}
        </button>
      </div>
      <div
        v-else-if="!count && !searching && !ownShown"
        class="py-8 text-center"
        data-testid="sales-rep-picker-empty"
      >
        <p class="font-medium">{{ t('sales_rep.customers.empty_title') }}</p>
        <p class="text-muted-foreground mt-1 text-sm">
          {{ t('sales_rep.customers.empty_text') }}
        </p>
      </div>
      <p
        v-else-if="!groups.length && !ownShown"
        class="text-muted-foreground py-8 text-center text-sm"
      >
        {{ t('sales_rep.customers.no_match') }}
      </p>
      <template v-else>
        <section
          v-for="g in groups"
          :key="g.key"
          :data-testid="`sales-rep-picker-${g.key}`"
        >
          <h3
            class="text-muted-foreground mb-1 text-xs font-medium tracking-wide uppercase"
          >
            {{ g.title }}
          </h3>
          <ul>
            <li
              v-for="c in g.rows"
              :key="c.id"
              class="border-border/60 border-b"
            >
              <!-- The company the rep works for: shown, not offered again. -->
              <div
                v-if="!pickable(c)"
                class="flex items-center gap-3 px-3 py-2.5"
                :data-company-id="c.id"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-medium">{{ c.name }}</span>
                  <span
                    v-if="details(c)"
                    class="text-muted-foreground block truncate text-xs"
                    >{{ details(c) }}</span
                  >
                </span>
                <Badge variant="success" class="shrink-0">
                  {{ t('sales_rep.customers.current') }}
                </Badge>
              </div>
              <button
                v-else
                type="button"
                class="hover:bg-muted focus-visible:ring-ring/50 flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none focus-visible:ring-[3px] disabled:opacity-60"
                :disabled="!!opening"
                :data-company-id="c.id"
                @click="open(c)"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-medium">{{ c.name }}</span>
                  <span
                    v-if="details(c)"
                    class="text-muted-foreground block truncate text-xs"
                    >{{ details(c) }}</span
                  >
                </span>
                <LoaderCircle
                  v-if="opening === c.id"
                  class="text-muted-foreground size-4 animate-spin"
                  aria-hidden="true"
                />
              </button>
            </li>
          </ul>
        </section>
      </template>
      <div ref="end" aria-hidden="true" />
      <div
        v-if="failedMore"
        class="pb-2 text-center text-sm"
        data-testid="sales-rep-picker-failed"
      >
        <p class="text-muted-foreground">
          {{ t('sales_rep.customers.load_failed') }}
        </p>
        <button
          type="button"
          class="text-primary mt-1 font-medium hover:underline"
          @click="retryList()"
        >
          {{ t('sales_rep.customers.retry') }}
        </button>
      </div>
      <p
        v-else-if="loadingMore"
        class="text-muted-foreground flex justify-center py-2"
        data-testid="sales-rep-picker-more"
      >
        <LoaderCircle class="size-4 animate-spin" aria-hidden="true" />
        <span class="sr-only">{{ t('common.loading') }}</span>
      </p>
    </div>
  </div>
</template>
