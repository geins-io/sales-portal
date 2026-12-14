import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick, ref, type Ref } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type {
  SalesRepCompaniesResponse,
  SalesRepCompany,
} from '#shared/types/sales-rep';
import { mountComponent } from '../../utils/component';
import { useAuthStore } from '../../../app/stores/auth';
import SalesRepCustomerPicker from '../../../app/components/sales-rep/SalesRepCustomerPicker.vue';

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' | ')}` : key,
  }),
}));

// The end of the list coming into view is driven by the test.
const mockSentinelVisible = ref(false);
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useElementVisibility: () => mockSentinelVisible,
}));

const mockHandOver = vi.fn();
const mockHandOverOwn = vi.fn();
vi.mock('~/utils/sales-rep-hand-over', () => ({
  handOverToCustomer: (...args: unknown[]) => mockHandOver(...args),
  handOverToOwnCompany: (...args: unknown[]) => mockHandOverOwn(...args),
}));

interface FetchState<T> {
  data: Ref<T | null>;
  error: Ref<Error | null>;
  status: Ref<'idle' | 'pending' | 'success' | 'error'>;
  refresh: ReturnType<typeof vi.fn>;
}

function fetchState<T>(): FetchState<T> {
  return {
    data: ref(null) as Ref<T | null>,
    error: ref(null),
    status: ref('pending'),
    refresh: vi.fn(),
  };
}

let list: FetchState<SalesRepCompaniesResponse>;
let recent: FetchState<{ companies: SalesRepCompany[]; missing: string[] }>;
let listOptions: {
  query: Ref<Record<string, unknown>>;
  dedupe?: string;
  server?: boolean;
};
let recentOptions: {
  query: Ref<Record<string, unknown>>;
  server?: boolean;
  immediate?: boolean;
};
let own: FetchState<{ id: string; name: string }>;
let ownOptions:
  | { key?: string; server?: boolean; immediate?: boolean; dedupe?: string }
  | undefined;

const mockUseFetch = vi.fn((url: string, options: never) => {
  if (url === '/api/sales-rep/companies') {
    listOptions = options;
    return list;
  }
  if (url === '/api/sales-rep/companies/by-ids') {
    recentOptions = options;
    return recent;
  }
  if (url === '/api/sales-rep/own-company') {
    ownOptions = options;
    return own;
  }
  throw new Error(`unexpected fetch ${url}`);
});
vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: unknown[]) => mockUseFetch(...(args as [never, never])),
}));
vi.stubGlobal('useFetch', mockUseFetch);

const REP = {
  id: '2',
  name: 'Test Rep',
  email: 'rep@example.com',
  organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
  buysForOwnCompany: false,
  sessionCompany: null,
};
const RECENT_KEY = 'sales-rep-recent:2';

function company(
  id: string,
  extra: Partial<SalesRepCompany> = {},
): SalesRepCompany {
  return {
    id,
    name: `Company ${id}`,
    customerNumber: `${id}0000`,
    district: null,
    access: 'DIRECT',
    ...extra,
  };
}

function companies(from: number, count: number): SalesRepCompany[] {
  return Array.from({ length: count }, (_, i) => company(String(from + i)));
}

async function answerList(answer: SalesRepCompaniesResponse) {
  list.data.value = answer;
  list.status.value = 'success';
  await flushPromises();
}

async function answerRecent(answer: {
  companies: SalesRepCompany[];
  missing: string[];
}) {
  recent.data.value = answer;
  recent.status.value = 'success';
  await flushPromises();
}

function storedRecent(ids: string[]) {
  localStorage.setItem(RECENT_KEY, JSON.stringify(ids));
}

function readRecent(): string[] {
  return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
}

function mountPicker(props: { openingSingle?: boolean } = {}) {
  return mountComponent(SalesRepCustomerPicker, { props });
}

const rowIds = (wrapper: ReturnType<typeof mountPicker>, group: string) =>
  wrapper
    .findAll(`[data-testid="sales-rep-picker-${group}"] [data-company-id]`)
    .map((row) => row.attributes('data-company-id'));

describe('SalesRepCustomerPicker', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().salesRep = REP;
    localStorage.clear();
    list = fetchState();
    recent = fetchState();
    own = fetchState();
    ownOptions = undefined;
    mockSentinelVisible.value = false;
    mockHandOver.mockReset().mockResolvedValue('handed-over');
    mockHandOverOwn.mockReset().mockResolvedValue('handed-over');
    mockUseFetch.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the first page with no search, in the browser, newest request winning', () => {
    mountPicker();

    expect(listOptions.query.value).toEqual({ page: 0 });
    expect(listOptions.dedupe).toBe('cancel');
    expect(listOptions.server).toBe(false);
  });

  it('says it is loading until the first page is there', () => {
    const wrapper = mountPicker();

    expect(
      wrapper.find('[data-testid="sales-rep-picker-loading"]').exists(),
    ).toBe(true);
  });

  // The server renders the read as not started; the browser must hydrate the same line.
  it('says it is loading before the first read has started, not that there are no companies', () => {
    list.status.value = 'idle';
    const wrapper = mountPicker();

    expect(
      wrapper.find('[data-testid="sales-rep-picker-loading"]').exists(),
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="sales-rep-picker-empty"]').exists(),
    ).toBe(false);
  });

  it('lists every company with its customer number and district, and no access badge', async () => {
    const wrapper = mountPicker();
    await answerList({
      count: 3,
      companies: [
        company('3', {
          name: 'Example Industri AB',
          customerNumber: '777777',
          district: { id: '1', name: 'Test district' },
          access: 'BOTH',
        }),
        company('2', {
          district: { id: '1', name: 'Test district' },
          access: 'DISTRICT',
        }),
        company('4', { customerNumber: null }),
      ],
    });

    const all = wrapper.find('[data-testid="sales-rep-picker-all"]');
    expect(all.find('h3').text()).toBe('sales_rep.customers.all 3');
    expect(rowIds(wrapper, 'all')).toEqual(['3', '2', '4']);

    const [both, district, direct] = all.findAll('[data-company-id]');
    expect(both!.text()).toContain('Example Industri AB');
    expect(both!.text()).toContain('sales_rep.customer_number 777777');
    expect(both!.text()).toContain('Test district');
    for (const row of [both!, district!, direct!]) {
      expect(row.find('[data-slot="badge"]').exists()).toBe(false);
    }
    expect(direct!.text()).not.toContain('sales_rep.customer_number');
  });

  it('separates the rows with a line under each, not rounded tiles', async () => {
    useAuthStore().salesRep = {
      ...REP,
      sessionCompany: {
        id: '3',
        name: 'Example Industri AB',
        customerNumber: '777777',
      },
    };
    const wrapper = mountPicker();
    await answerRecent({ companies: [company('3')], missing: [] });
    await answerList({ count: 3, companies: companies(2, 3) });

    const rows = wrapper.findAll('section li');
    expect(rows.length).toBe(3);
    for (const row of rows) {
      expect(row.classes()).toEqual(
        expect.arrayContaining(['border-b', 'border-border/60']),
      );
      expect(row.find('[data-company-id]').classes()).not.toContain(
        'rounded-md',
      );
    }
  });

  describe('search', () => {
    it('asks the API once the typing has paused', async () => {
      vi.useFakeTimers();
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });

      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('  industri ');
      expect(listOptions.query.value).toEqual({ page: 0 });

      vi.advanceTimersByTime(300);
      await nextTick();
      expect(listOptions.query.value).toEqual({ search: 'industri', page: 0 });
    });

    it('shows the hits under their count, without recently used', async () => {
      vi.useFakeTimers();
      storedRecent(['2']);
      const wrapper = mountPicker();
      await answerRecent({ companies: [company('2')], missing: [] });
      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('8888');
      vi.advanceTimersByTime(300);
      await answerList({ count: 1, companies: [company('2')] });

      expect(
        wrapper.find('[data-testid="sales-rep-picker-results"] h3').text(),
      ).toBe('sales_rep.customers.results 1');
      expect(rowIds(wrapper, 'results')).toEqual(['2']);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-recent"]').exists(),
      ).toBe(false);
    });

    it('says nothing matches when the search has no hits', async () => {
      vi.useFakeTimers();
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });
      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('zzz');
      vi.advanceTimersByTime(300);
      await answerList({ count: 0, companies: [] });

      expect(wrapper.text()).toContain('sales_rep.customers.no_match');
      expect(
        wrapper.find('[data-testid="sales-rep-picker-empty"]').exists(),
      ).toBe(false);
    });

    it('starts a new search on its first page', async () => {
      vi.useFakeTimers();
      const wrapper = mountPicker();
      await answerList({ count: 60, companies: companies(1, 25) });
      mockSentinelVisible.value = true;
      await nextTick();
      expect(listOptions.query.value.page).toBe(1);

      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('ab');
      vi.advanceTimersByTime(300);
      await nextTick();

      expect(listOptions.query.value).toEqual({ search: 'ab', page: 0 });
    });

    it('replaces the rows of the earlier search', async () => {
      vi.useFakeTimers();
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });
      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('4');
      vi.advanceTimersByTime(300);
      await answerList({ count: 1, companies: [company('4')] });

      expect(rowIds(wrapper, 'results')).toEqual(['4']);
    });
  });

  describe('scrolling to the end', () => {
    it('asks the next page when the end of the list comes into view', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 30, companies: companies(1, 25) });

      mockSentinelVisible.value = true;
      await nextTick();
      expect(listOptions.query.value).toEqual({ page: 1 });

      list.status.value = 'pending';
      await answerList({ count: 30, companies: companies(26, 5) });
      expect(rowIds(wrapper, 'all')).toEqual(companies(1, 30).map((c) => c.id));
    });

    it('asks no further once every company is loaded', async () => {
      mountPicker();
      await answerList({ count: 30, companies: companies(1, 25) });
      mockSentinelVisible.value = true;
      await nextTick();
      await answerList({ count: 30, companies: companies(26, 5) });
      await nextTick();

      expect(listOptions.query.value).toEqual({ page: 1 });
    });

    it('asks nothing more on a list that fits on one page', async () => {
      mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });

      mockSentinelVisible.value = true;
      await nextTick();

      expect(listOptions.query.value).toEqual({ page: 0 });
    });

    it('asks no second page while one is on its way', async () => {
      mountPicker();
      await answerList({ count: 80, companies: companies(1, 25) });
      mockSentinelVisible.value = true;
      await nextTick();
      list.status.value = 'pending';
      await nextTick();

      mockSentinelVisible.value = false;
      await nextTick();
      mockSentinelVisible.value = true;
      await nextTick();

      expect(listOptions.query.value).toEqual({ page: 1 });
    });

    it('keeps going while the end is still in view after a page', async () => {
      mountPicker();
      await answerList({ count: 80, companies: companies(1, 25) });
      mockSentinelVisible.value = true;
      await nextTick();
      list.status.value = 'pending';
      await answerList({ count: 80, companies: companies(26, 25) });

      expect(listOptions.query.value).toEqual({ page: 2 });
    });

    it('shows the next page loading under the rows', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 30, companies: companies(1, 25) });
      mockSentinelVisible.value = true;
      await nextTick();
      list.status.value = 'pending';
      await nextTick();

      expect(rowIds(wrapper, 'all')).toHaveLength(25);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-more"]').exists(),
      ).toBe(true);
    });
  });

  describe('at sign-in, while the only company may be opened', () => {
    const shown = (wrapper: ReturnType<typeof mountPicker>) =>
      wrapper.find('[data-testid="sales-rep-picker"]').exists();
    const gaveWay = (wrapper: ReturnType<typeof mountPicker>) =>
      wrapper.emitted('update:openingSingle');

    it('shows nothing before the first answer, not even the search', () => {
      const wrapper = mountPicker({ openingSingle: true });

      expect(shown(wrapper)).toBe(false);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-search"]').exists(),
      ).toBe(false);
    });

    it('opens one company straight away, once, and never shows', async () => {
      const wrapper = mountPicker({ openingSingle: true });
      await answerList({ count: 1, companies: [company('4')] });

      expect(mockHandOver).toHaveBeenCalledTimes(1);
      expect(mockHandOver).toHaveBeenCalledWith(company('4'));
      expect(readRecent()).toEqual(['4']);

      await answerList({ count: 1, companies: [company('4')] });
      expect(mockHandOver).toHaveBeenCalledTimes(1);
      expect(shown(wrapper)).toBe(false);
      expect(gaveWay(wrapper)).toBeUndefined();
    });

    it('shows nothing while the one company is being opened', async () => {
      mockHandOver.mockReturnValue(new Promise(() => {}));
      const wrapper = mountPicker({ openingSingle: true });
      await answerList({ count: 1, companies: [company('4')] });

      expect(mockHandOver).toHaveBeenCalledTimes(1);
      expect(shown(wrapper)).toBe(false);
    });

    it('gives way to the list for several companies, opening none', async () => {
      const wrapper = mountPicker({ openingSingle: true });
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(mockHandOver).not.toHaveBeenCalled();
      expect(gaveWay(wrapper)).toEqual([[false]]);
      expect(rowIds(wrapper, 'all')).toEqual(['2', '3', '4']);
    });

    it('gives way to say the rep has no customer companies yet', async () => {
      const wrapper = mountPicker({ openingSingle: true });
      await answerList({ count: 0, companies: [] });

      const empty = wrapper.find('[data-testid="sales-rep-picker-empty"]');
      expect(empty.text()).toContain('sales_rep.customers.empty_title');
      expect(empty.text()).toContain('sales_rep.customers.empty_text');
      expect(mockHandOver).not.toHaveBeenCalled();
    });

    it('gives way to say the list could not be loaded', async () => {
      const wrapper = mountPicker({ openingSingle: true });
      list.error.value = new Error('502');
      list.status.value = 'error';
      await flushPromises();

      expect(gaveWay(wrapper)).toEqual([[false]]);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-failed"]').exists(),
      ).toBe(true);
      expect(mockHandOver).not.toHaveBeenCalled();
    });

    it('gives way to say the one company could not be opened', async () => {
      mockHandOver.mockResolvedValue('failed');
      const wrapper = mountPicker({ openingSingle: true });
      await answerList({ count: 1, companies: [company('4')] });

      expect(gaveWay(wrapper)).toEqual([[false]]);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-open-failed"]').exists(),
      ).toBe(true);
      expect(rowIds(wrapper, 'all')).toEqual(['4']);
    });

    it("gives way to say the one company is no longer the rep's", async () => {
      mockHandOver.mockResolvedValue('not-yours');
      const wrapper = mountPicker({ openingSingle: true });
      await answerList({ count: 1, companies: [company('4')] });

      expect(gaveWay(wrapper)).toEqual([[false]]);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-moved"]').text(),
      ).toContain('Company 4');
    });

    it('is not a search with one hit', async () => {
      vi.useFakeTimers();
      const wrapper = mountPicker({ openingSingle: true });
      await answerList({ count: 3, companies: companies(2, 3) });
      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('4');
      vi.advanceTimersByTime(300);
      await answerList({ count: 1, companies: [company('4')] });

      expect(mockHandOver).not.toHaveBeenCalled();
    });

    it('stays in the list when not asked to open it', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 1, companies: [company('4')] });

      expect(mockHandOver).not.toHaveBeenCalled();
      expect(shown(wrapper)).toBe(true);
      expect(gaveWay(wrapper)).toBeUndefined();
    });
  });

  it('says the rep has no customer companies yet', async () => {
    const wrapper = mountPicker();
    await answerList({ count: 0, companies: [] });

    const empty = wrapper.find('[data-testid="sales-rep-picker-empty"]');
    expect(empty.text()).toContain('sales_rep.customers.empty_title');
    expect(empty.text()).toContain('sales_rep.customers.empty_text');
  });

  it('says the list could not be loaded, and tries again', async () => {
    const wrapper = mountPicker();
    list.error.value = new Error('502');
    list.status.value = 'error';
    await flushPromises();

    const failed = wrapper.find('[data-testid="sales-rep-picker-failed"]');
    expect(failed.text()).toContain('sales_rep.customers.load_failed');
    await failed.find('button').trigger('click');
    expect(list.refresh).toHaveBeenCalledTimes(1);
  });

  describe('a read that fails', () => {
    async function fail() {
      list.data.value = null;
      list.error.value = new Error('502');
      list.status.value = 'error';
      await flushPromises();
    }

    it('keeps the rows of earlier pages and offers to try the next one again', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 30, companies: companies(1, 25) });
      mockSentinelVisible.value = true;
      await nextTick();
      expect(listOptions.query.value).toEqual({ page: 1 });

      await fail();

      expect(rowIds(wrapper, 'all')).toHaveLength(25);
      const failed = wrapper.find('[data-testid="sales-rep-picker-failed"]');
      expect(failed.text()).toContain('sales_rep.customers.load_failed');
      await failed.find('button').trigger('click');
      expect(list.refresh).toHaveBeenCalledTimes(1);
      expect(listOptions.query.value).toEqual({ page: 1 });
    });

    it('adds the next page once the retry answers', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 30, companies: companies(1, 25) });
      mockSentinelVisible.value = true;
      await nextTick();
      await fail();

      list.error.value = null;
      await answerList({ count: 30, companies: companies(26, 5) });

      expect(rowIds(wrapper, 'all')).toHaveLength(30);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-failed"]').exists(),
      ).toBe(false);
    });

    it('shows no rows of the earlier search when a search fails', async () => {
      vi.useFakeTimers();
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });
      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('industri');
      vi.advanceTimersByTime(300);

      await fail();

      expect(wrapper.findAll('[data-company-id]')).toHaveLength(0);
      const failed = wrapper.find('[data-testid="sales-rep-picker-failed"]');
      expect(failed.exists()).toBe(true);
      expect(wrapper.text()).not.toContain('sales_rep.customers.no_match');
      await failed.find('button').trigger('click');
      expect(list.refresh).toHaveBeenCalledTimes(1);
    });

    it('shows no rows when the first page fails', async () => {
      const wrapper = mountPicker();

      await fail();

      expect(wrapper.findAll('[data-company-id]')).toHaveLength(0);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-failed"]').exists(),
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-empty"]').exists(),
      ).toBe(false);
    });
  });

  describe('recently used', () => {
    it('asks nothing for a rep with none, and only in the browser', () => {
      mountPicker();

      expect(recentOptions.immediate).toBe(false);
      expect(recentOptions.server).toBe(false);
    });

    it('reads the stored companies, newest first', async () => {
      storedRecent(['4', '3']);
      mountPicker();

      expect(recentOptions.query.value).toEqual({ ids: '4,3' });
      expect(recentOptions.immediate).toBe(true);
    });

    it('shows them on top and leaves them out of the rest', async () => {
      storedRecent(['4', '3']);
      const wrapper = mountPicker();
      await answerRecent({
        companies: [company('4'), company('3')],
        missing: [],
      });
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(
        wrapper.find('[data-testid="sales-rep-picker-recent"] h3').text(),
      ).toBe('sales_rep.customers.recent');
      expect(rowIds(wrapper, 'recent')).toEqual(['4', '3']);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-all"] h3').text(),
      ).toBe('sales_rep.picker.others');
      expect(rowIds(wrapper, 'all')).toEqual(['2']);
    });

    it("drops a company that is no longer the rep's, silently", async () => {
      storedRecent(['9', '3']);
      const wrapper = mountPicker();
      await answerRecent({ companies: [company('3')], missing: ['9'] });
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(readRecent()).toEqual(['3']);
      expect(rowIds(wrapper, 'recent')).toEqual(['3']);
    });

    it('drops nothing when they could not be read', async () => {
      storedRecent(['4', '3']);
      const wrapper = mountPicker();
      recent.error.value = new Error('502');
      recent.status.value = 'error';
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(readRecent()).toEqual(['4', '3']);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-recent"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-all"] h3').text(),
      ).toBe('sales_rep.customers.all 3');
    });
  });

  describe('working for a customer already', () => {
    const SESSION = {
      id: '3',
      name: 'Example Industri AB',
      customerNumber: '777777',
    };
    const IN_DISTRICT = company('3', {
      name: 'Example Industri AB',
      customerNumber: '777777',
      district: { id: '1', name: 'Test district' },
      access: 'BOTH',
    });

    const currentRow = (wrapper: ReturnType<typeof mountPicker>) =>
      wrapper.find('[data-testid="sales-rep-picker-current"] li');

    beforeEach(() => {
      useAuthStore().salesRep = { ...REP, sessionCompany: SESSION };
    });

    it('reads that company, not the recently used ones', () => {
      storedRecent(['4', '2']);
      mountPicker();

      expect(recentOptions.query.value).toEqual({ ids: '3' });
      expect(recentOptions.immediate).toBe(true);
    });

    it('shows it first, marked active, and the others below it', async () => {
      storedRecent(['4', '2']);
      const wrapper = mountPicker();
      await answerRecent({ companies: [IN_DISTRICT], missing: [] });
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(
        wrapper.find('[data-testid="sales-rep-picker-current"] h3').text(),
      ).toBe('sales_rep.picker.current_title');
      expect(rowIds(wrapper, 'current')).toEqual(['3']);
      expect(currentRow(wrapper).text()).toContain('Example Industri AB');
      expect(currentRow(wrapper).text()).toContain('Test district');
      expect(currentRow(wrapper).text()).toContain(
        'sales_rep.customers.current',
      );
      expect(
        wrapper.find('[data-testid="sales-rep-picker-recent"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-all"] h3').text(),
      ).toBe('sales_rep.picker.others');
      expect(rowIds(wrapper, 'all')).toEqual(['2', '4']);
    });

    it('does not offer it again', async () => {
      const wrapper = mountPicker();
      await answerRecent({ companies: [IN_DISTRICT], missing: [] });
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(currentRow(wrapper).find('button').exists()).toBe(false);
      await currentRow(wrapper).find('[data-company-id]').trigger('click');
      expect(mockHandOver).not.toHaveBeenCalled();
    });

    it('shows it from the session while it is being read', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(rowIds(wrapper, 'current')).toEqual(['3']);
      expect(currentRow(wrapper).text()).toContain(
        'sales_rep.customer_number 777777',
      );
      expect(currentRow(wrapper).text()).not.toContain('·');
    });

    it('shows it from the session when it could not be read', async () => {
      const wrapper = mountPicker();
      recent.error.value = new Error('502');
      recent.status.value = 'error';
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(rowIds(wrapper, 'current')).toEqual(['3']);
      expect(rowIds(wrapper, 'all')).toEqual(['2', '4']);
    });

    it("leaves it out once it is no longer the rep's", async () => {
      storedRecent(['3', '2']);
      const wrapper = mountPicker();
      await answerRecent({ companies: [], missing: ['3'] });
      await answerList({ count: 2, companies: [company('2'), company('4')] });

      expect(
        wrapper.find('[data-testid="sales-rep-picker-current"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-all"] h3').text(),
      ).toBe('sales_rep.customers.all 2');
      expect(readRecent()).toEqual(['2']);
    });

    it('marks it among the search hits too, without offering it', async () => {
      vi.useFakeTimers();
      const wrapper = mountPicker();
      await answerRecent({ companies: [IN_DISTRICT], missing: [] });
      await wrapper
        .find('[data-testid="sales-rep-picker-search"]')
        .setValue('Example');
      vi.advanceTimersByTime(300);
      await answerList({ count: 1, companies: [IN_DISTRICT] });

      const hit = wrapper.find('[data-testid="sales-rep-picker-results"] li');
      expect(hit.find('button').exists()).toBe(false);
      expect(hit.text()).toContain('sales_rep.customers.current');
    });
  });

  describe('picking a company', () => {
    it('remembers it and hands over', async () => {
      storedRecent(['2']);
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });

      await wrapper.find('[data-company-id="4"]').trigger('click');
      await flushPromises();

      expect(readRecent()).toEqual(['4', '2']);
      expect(mockHandOver).toHaveBeenCalledWith(company('4'));
    });

    it('keeps every row busy while the store opens for the company', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });

      await wrapper.find('[data-company-id="4"]').trigger('click');
      await flushPromises();

      expect(
        wrapper.find('[data-company-id="3"]').attributes('disabled'),
      ).toBeDefined();
    });

    it('opens one company at a time', async () => {
      let finish: (value: string) => void = () => {};
      mockHandOver.mockReturnValue(
        new Promise<string>((resolve) => (finish = resolve)),
      );
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });

      await wrapper.find('[data-company-id="4"]').trigger('click');
      await wrapper.find('[data-company-id="3"]').trigger('click');
      finish('failed');
      await flushPromises();

      expect(mockHandOver).toHaveBeenCalledTimes(1);
    });

    describe("that is no longer one of the rep's", () => {
      it('says so by name and reads the list again', async () => {
        mockHandOver.mockResolvedValue('not-yours');
        const wrapper = mountPicker();
        await answerList({ count: 3, companies: companies(2, 3) });

        await wrapper.find('[data-company-id="4"]').trigger('click');
        await flushPromises();

        const moved = wrapper.find('[data-testid="sales-rep-picker-moved"]');
        expect(moved.attributes('role')).toBe('alert');
        expect(moved.text()).toBe('sales_rep.customers.moved Company 4');
        expect(list.refresh).toHaveBeenCalledTimes(1);
        expect(
          wrapper.find('[data-company-id="3"]').attributes('disabled'),
        ).toBeUndefined();
      });

      it('reads the list again from its first page', async () => {
        mockHandOver.mockResolvedValue('not-yours');
        const wrapper = mountPicker();
        await answerList({ count: 30, companies: companies(1, 25) });
        mockSentinelVisible.value = true;
        await flushPromises();
        await answerList({ count: 30, companies: companies(26, 5) });

        await wrapper.find('[data-company-id="27"]').trigger('click');
        await flushPromises();

        expect(listOptions.query.value).toEqual({ page: 0 });
      });

      it('drops it from recently used', async () => {
        mockHandOver.mockResolvedValue('not-yours');
        storedRecent(['4', '2']);
        const wrapper = mountPicker();
        await answerRecent({
          companies: [company('4'), company('2')],
          missing: [],
        });
        await answerList({ count: 3, companies: companies(2, 3) });

        await wrapper
          .find('[data-testid="sales-rep-picker-recent"] [data-company-id="4"]')
          .trigger('click');
        await flushPromises();

        expect(readRecent()).toEqual(['2']);
        expect(rowIds(wrapper, 'recent')).toEqual(['2']);
      });

      it('clears the line on the next pick', async () => {
        mockHandOver.mockResolvedValueOnce('not-yours');
        const wrapper = mountPicker();
        await answerList({ count: 3, companies: companies(2, 3) });
        await wrapper.find('[data-company-id="4"]').trigger('click');
        await flushPromises();

        await wrapper.find('[data-company-id="3"]').trigger('click');
        await flushPromises();

        expect(
          wrapper.find('[data-testid="sales-rep-picker-moved"]').exists(),
        ).toBe(false);
      });
    });

    it('says the company could not be opened, and lets the rep pick again', async () => {
      mockHandOver.mockResolvedValueOnce('failed');
      const wrapper = mountPicker();
      await answerList({ count: 3, companies: companies(2, 3) });

      await wrapper.find('[data-company-id="4"]').trigger('click');
      await flushPromises();

      expect(
        wrapper.find('[data-testid="sales-rep-picker-open-failed"]').text(),
      ).toBe('sales_rep.customers.open_failed');
      expect(list.refresh).not.toHaveBeenCalled();
      await wrapper.find('[data-company-id="4"]').trigger('click');
      await flushPromises();
      expect(mockHandOver).toHaveBeenCalledTimes(2);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-open-failed"]').exists(),
      ).toBe(false);
    });
  });

  describe('a customer the rep lost while working for it', () => {
    it('says which customer is no longer theirs, from the server', async () => {
      useAuthStore().salesRepLost = {
        companyId: '3',
        name: 'Example Industri AB',
      };
      const wrapper = mountPicker();
      await answerList({ count: 0, companies: [] });

      const moved = wrapper.find('[data-testid="sales-rep-picker-moved"]');
      expect(moved.attributes('role')).toBe('alert');
      expect(moved.text()).toBe(
        'sales_rep.customers.moved Example Industri AB',
      );
    });

    it('says it without a name when the name is not known', async () => {
      useAuthStore().salesRepLost = { companyId: '3', name: null };
      const wrapper = mountPicker();
      await answerList({ count: 0, companies: [] });

      expect(
        wrapper.find('[data-testid="sales-rep-picker-moved"]').text(),
      ).toBe('sales_rep.customers.moved_unnamed');
    });

    it('shows nothing when no customer was lost', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 0, companies: [] });

      expect(
        wrapper.find('[data-testid="sales-rep-picker-moved"]').exists(),
      ).toBe(false);
    });
  });

  describe('a rep who also buys for its own company', () => {
    const REP_I = { ...REP, buysForOwnCompany: true };
    const SESSION = {
      id: '3',
      name: 'Example Industri AB',
      customerNumber: '777777',
    };

    const groupKeys = (wrapper: ReturnType<typeof mountPicker>) =>
      wrapper
        .findAll('section[data-testid^="sales-rep-picker-"]')
        .map((g) =>
          g.attributes('data-testid')!.replace('sales-rep-picker-', ''),
        );
    const ownRow = (wrapper: ReturnType<typeof mountPicker>) =>
      wrapper.find('[data-testid="sales-rep-pick-own"]');

    async function answerOwn() {
      own.data.value = { id: '40', name: 'Testkund Norr AB' };
      own.status.value = 'success';
      await flushPromises();
    }

    beforeEach(() => {
      // Straight after signing in: nowhere chosen yet.
      const store = useAuthStore();
      store.salesRep = REP_I;
      store.salesRepChoosing = true;
    });

    it('reads the own company in the browser, shared with the panel', () => {
      mountPicker();

      expect(ownOptions).toMatchObject({
        key: 'sales-rep-own-company',
        server: false,
        immediate: true,
        dedupe: 'defer',
      });
    });

    it('asks nothing about an own company for a rep who buys for none', () => {
      const store = useAuthStore();
      store.salesRep = REP;
      store.salesRepChoosing = false;
      const wrapper = mountPicker();

      expect(ownOptions?.immediate ?? false).toBe(false);
      expect(ownRow(wrapper).exists()).toBe(false);
    });

    it('puts the own company first, under its own heading, by name', async () => {
      storedRecent(['4']);
      const wrapper = mountPicker();
      await answerOwn();
      await answerRecent({ companies: [company('4')], missing: [] });
      await answerList({ count: 3, companies: companies(2, 3) });

      expect(groupKeys(wrapper)).toEqual(['own', 'recent', 'all']);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-own"] h3').text(),
      ).toBe('sales_rep.picker.your_company');
      expect(ownRow(wrapper).text()).toContain('Testkund Norr AB');
      expect(
        wrapper.find('[data-testid="sales-rep-picker-all"] h3').text(),
      ).toBe('sales_rep.picker.customer_companies');
      expect(rowIds(wrapper, 'all')).toEqual(['2', '3']);
    });

    it('offers the own company also while its name is being read, or failed', async () => {
      const wrapper = mountPicker();
      await answerList({ count: 1, companies: [company('2')] });

      expect(ownRow(wrapper).element.tagName).toBe('BUTTON');
      expect(ownRow(wrapper).text()).toContain('sales_rep.picker.your_company');

      own.error.value = new Error('502');
      own.status.value = 'error';
      await flushPromises();
      expect(ownRow(wrapper).element.tagName).toBe('BUTTON');
    });

    it('titles the rest Kundföretag also with nothing above them', async () => {
      const wrapper = mountPicker();
      await answerOwn();
      await answerList({ count: 2, companies: companies(2, 2) });

      expect(
        wrapper.find('[data-testid="sales-rep-picker-all"] h3').text(),
      ).toBe('sales_rep.picker.customer_companies');
    });

    it('keeps the own company with no customer companies at all', async () => {
      const wrapper = mountPicker();
      await answerOwn();
      await answerList({ count: 0, companies: [] });

      expect(ownRow(wrapper).exists()).toBe(true);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-empty"]').exists(),
      ).toBe(false);
    });

    it('keeps the own company when the list could not be loaded', async () => {
      const wrapper = mountPicker();
      await answerOwn();
      list.error.value = new Error('502');
      list.status.value = 'error';
      await flushPromises();

      expect(ownRow(wrapper).exists()).toBe(true);
      expect(
        wrapper.find('[data-testid="sales-rep-picker-failed"]').exists(),
      ).toBe(true);
    });

    it('never opens its only customer by itself: there are two places to work', async () => {
      const wrapper = mountPicker({ openingSingle: true });
      await answerOwn();
      await answerList({ count: 1, companies: [company('2')] });

      expect(mockHandOver).not.toHaveBeenCalled();
      expect(mockHandOverOwn).not.toHaveBeenCalled();
      expect(wrapper.emitted('update:openingSingle')).toEqual([[false]]);
      expect(ownRow(wrapper).exists()).toBe(true);
    });

    it('goes to work at the own company on picking it', async () => {
      const wrapper = mountPicker();
      await answerOwn();
      await answerList({ count: 2, companies: companies(2, 2) });

      await ownRow(wrapper).trigger('click');
      await flushPromises();

      expect(mockHandOverOwn).toHaveBeenCalledTimes(1);
      expect(mockHandOver).not.toHaveBeenCalled();
      for (const button of wrapper.findAll('button')) {
        if (button.attributes('type') === 'button') {
          expect(button.attributes('disabled')).toBeDefined();
        }
      }
    });

    it('says the own company could not be opened, and lets the rep pick again', async () => {
      mockHandOverOwn.mockResolvedValue('failed');
      const wrapper = mountPicker();
      await answerOwn();
      await answerList({ count: 2, companies: companies(2, 2) });

      await ownRow(wrapper).trigger('click');
      await flushPromises();

      expect(
        wrapper.find('[data-testid="sales-rep-picker-open-failed"]').exists(),
      ).toBe(true);
      expect(ownRow(wrapper).attributes('disabled')).toBeUndefined();
    });

    it('marks the own company current, not offered, while working there', async () => {
      const store = useAuthStore();
      store.salesRepChoosing = false;
      const wrapper = mountPicker();
      await answerOwn();
      await answerList({ count: 2, companies: companies(2, 2) });

      expect(store.salesRepAtOwnCompany).toBe(true);
      expect(ownRow(wrapper).element.tagName).not.toBe('BUTTON');
      expect(ownRow(wrapper).text()).toContain('sales_rep.customers.current');
      await ownRow(wrapper).trigger('click');
      expect(mockHandOverOwn).not.toHaveBeenCalled();
    });

    it('offers the own company while choosing where to work', async () => {
      const wrapper = mountPicker();
      await answerOwn();

      expect(ownRow(wrapper).element.tagName).toBe('BUTTON');
    });

    it('offers the own company to a rep whose profile could not be read', async () => {
      const store = useAuthStore();
      store.salesRep = null;
      store.salesRepChoosing = true;
      const wrapper = mountPicker();
      await answerOwn();

      expect(ownOptions?.immediate).toBe(true);
      expect(ownRow(wrapper).exists()).toBe(true);
    });

    describe('in a customer session', () => {
      beforeEach(() => {
        useAuthStore().salesRep = { ...REP_I, sessionCompany: SESSION };
      });

      it('reads the current company and the recently used ones', () => {
        storedRecent(['4', '3', '2']);
        mountPicker();

        expect(recentOptions.query.value).toEqual({ ids: '3,4,2' });
      });

      it('shows the own company, the current one, recently used, then the rest', async () => {
        storedRecent(['4', '3']);
        const wrapper = mountPicker();
        await answerOwn();
        await answerRecent({
          companies: [
            company('3', { name: 'Example Industri AB' }),
            company('4'),
          ],
          missing: [],
        });
        await answerList({ count: 4, companies: companies(2, 4) });

        expect(groupKeys(wrapper)).toEqual(['own', 'current', 'recent', 'all']);
        expect(rowIds(wrapper, 'current')).toEqual(['3']);
        expect(rowIds(wrapper, 'recent')).toEqual(['4']);
        expect(rowIds(wrapper, 'all')).toEqual(['2', '5']);
        expect(ownRow(wrapper).element.tagName).toBe('BUTTON');
      });
    });

    describe('search', () => {
      async function searchFor(
        wrapper: ReturnType<typeof mountPicker>,
        text: string,
      ) {
        vi.useFakeTimers();
        await wrapper
          .find('[data-testid="sales-rep-picker-search"]')
          .setValue(text);
        vi.advanceTimersByTime(300);
        await flushPromises();
      }

      it('keeps the own company when its name matches, whatever the case', async () => {
        const wrapper = mountPicker();
        await answerOwn();
        await searchFor(wrapper, 'norr');
        await answerList({ count: 0, companies: [] });

        expect(ownRow(wrapper).exists()).toBe(true);
        expect(wrapper.text()).not.toContain('sales_rep.customers.no_match');
      });

      it('leaves the own company out when its name does not match', async () => {
        const wrapper = mountPicker();
        await answerOwn();
        await searchFor(wrapper, 'Example');
        await answerList({ count: 1, companies: [company('3')] });

        expect(ownRow(wrapper).exists()).toBe(false);
        expect(rowIds(wrapper, 'results')).toEqual(['3']);
      });

      it('says nothing matches when neither does', async () => {
        const wrapper = mountPicker();
        await answerOwn();
        await searchFor(wrapper, 'zzz');
        await answerList({ count: 0, companies: [] });

        expect(ownRow(wrapper).exists()).toBe(false);
        expect(wrapper.text()).toContain('sales_rep.customers.no_match');
      });
    });
  });
});
