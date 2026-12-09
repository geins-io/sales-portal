import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref, type Ref } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { mountComponent } from '../../utils/component';
import { useAppStore } from '../../../app/stores/app';
import { useAuthStore } from '../../../app/stores/auth';
import SalesRepSwitchPanel from '../../../app/components/sales-rep/SalesRepSwitchPanel.vue';

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' | ')}` : key,
  }),
}));

const own = {
  data: ref(null) as Ref<{ id: string; name: string | null } | null>,
};
let ownOptions: { key?: string; immediate?: boolean } | undefined;
const mockUseFetch = vi.fn((url: string, options: never) => {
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

const stubs = {
  Sheet: {
    template: '<div data-testid="sheet" :data-open="open"><slot /></div>',
    props: ['open'],
  },
  SheetContent: {
    template: '<div v-bind="$attrs"><slot /></div>',
    props: ['side'],
  },
  SheetHeader: { template: '<div><slot /></div>' },
  SheetTitle: { template: '<h2><slot /></h2>' },
  SheetDescription: { template: '<p><slot /></p>' },
  SalesRepCustomerPicker: {
    template: '<div data-testid="sales-rep-picker" />',
  },
};

const COMPANY = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
};

function rep(overrides: Partial<SalesRepProfile> = {}): SalesRepProfile {
  return {
    id: '2',
    name: 'Test Rep',
    email: 'rep@example.com',
    organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
    buysForOwnCompany: false,
    sessionCompany: COMPANY,
    ...overrides,
  };
}

const mountPanel = () =>
  mountComponent(SalesRepSwitchPanel, { global: { stubs } });
const sheet = (wrapper: ReturnType<typeof mountPanel>) =>
  wrapper.find('[data-testid="sheet"]');
const panel = (wrapper: ReturnType<typeof mountPanel>) =>
  wrapper.find('[data-testid="sales-rep-switch-panel"]');

describe('SalesRepSwitchPanel', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    own.data.value = null;
    ownOptions = undefined;
    mockUseFetch.mockClear();
  });

  describe('a rep working for a customer', () => {
    beforeEach(() => {
      useAuthStore().salesRep = rep();
    });

    it('opens when asked, with the picker read only once opened', async () => {
      const wrapper = mountPanel();
      expect(sheet(wrapper).attributes('data-open')).toBe('false');
      expect(wrapper.find('[data-testid="sales-rep-picker"]').exists()).toBe(
        false,
      );

      useAppStore().salesRepSwitchOpen = true;
      await flushPromises();

      expect(sheet(wrapper).attributes('data-open')).toBe('true');
      expect(panel(wrapper).find('h2').text()).toBe('sales_rep.panel.title');
      expect(panel(wrapper).find('p').text()).toBe(
        'sales_rep.panel.description Example Industri AB',
      );
      expect(
        panel(wrapper).find('[data-testid="sales-rep-picker"]').exists(),
      ).toBe(true);
    });

    it('asks nothing about an own company for a rep who buys for none', () => {
      mountPanel();

      expect(ownOptions?.immediate ?? false).toBe(false);
    });
  });

  describe('a rep who also buys, at its own company', () => {
    beforeEach(() => {
      useAuthStore().salesRep = rep({
        buysForOwnCompany: true,
        sessionCompany: null,
      });
    });

    it('says where the rep works now, by the own company’s name', async () => {
      own.data.value = { id: '4', name: 'Testkund Norr AB' };
      const wrapper = mountPanel();
      useAppStore().salesRepSwitchOpen = true;
      await flushPromises();

      expect(ownOptions).toMatchObject({
        key: 'sales-rep-own-company',
        immediate: true,
      });
      expect(panel(wrapper).find('p').text()).toBe(
        'sales_rep.panel.description_own Testkund Norr AB',
      );
    });

    it('still opens the picker while the name is unknown, saying nothing of it', async () => {
      const wrapper = mountPanel();
      useAppStore().salesRepSwitchOpen = true;
      await flushPromises();

      expect(panel(wrapper).find('p').text()).toBe('');
      expect(
        panel(wrapper).find('[data-testid="sales-rep-picker"]').exists(),
      ).toBe(true);
    });
  });

  describe('a rep who also buys, in a customer session', () => {
    it('names the customer, as for any rep', async () => {
      useAuthStore().salesRep = rep({ buysForOwnCompany: true });
      const wrapper = mountPanel();
      useAppStore().salesRepSwitchOpen = true;
      await flushPromises();

      expect(panel(wrapper).find('p').text()).toBe(
        'sales_rep.panel.description Example Industri AB',
      );
    });
  });

  describe('is not there', () => {
    it.each<[string, () => void]>([
      [
        'for a rep-only login with no customer',
        () => (useAuthStore().salesRep = rep({ sessionCompany: null })),
      ],
      [
        'for a rep who also buys, choosing where to work',
        () => {
          const store = useAuthStore();
          store.salesRep = rep({
            buysForOwnCompany: true,
            sessionCompany: null,
          });
          store.salesRepChoosing = true;
        },
      ],
      [
        'for a buyer',
        () =>
          (useAuthStore().user = {
            userId: '1',
            username: 'buyer@example.com',
          } as never),
      ],
      ['for a visitor who is signed out', () => {}],
    ])('%s', (_case, arrange) => {
      arrange();
      useAppStore().salesRepSwitchOpen = true;

      expect(sheet(mountPanel()).exists()).toBe(false);
    });
  });
});
