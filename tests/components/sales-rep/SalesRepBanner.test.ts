import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { mountComponent } from '../../utils/component';
import { useAuthStore } from '../../../app/stores/auth';
import SalesRepBanner from '../../../app/components/sales-rep/SalesRepBanner.vue';

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' | ')}` : key,
  }),
}));

// The preview bar's size is driven by the test: happy-dom has no layout.
type ResizeCallback = (entries: unknown[]) => void;
const observers: { callback: ResizeCallback; target?: Element }[] = [];
class FakeResizeObserver {
  private entry: { callback: ResizeCallback; target?: Element };
  constructor(callback: ResizeCallback) {
    this.entry = { callback };
    observers.push(this.entry);
  }
  observe(target: Element) {
    this.entry.target = target;
  }
  unobserve() {}
  disconnect() {}
}

function resize(target: Element, height: number) {
  for (const o of observers.filter((o) => o.target === target)) {
    o.callback([
      {
        target,
        borderBoxSize: [{ inlineSize: 1024, blockSize: height }],
        contentRect: { width: 1024, height },
      },
    ]);
  }
}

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

function mountBanner() {
  return mountComponent(SalesRepBanner, {
    global: { stubs },
    attachTo: document.body,
  });
}

const bar = (wrapper: ReturnType<typeof mountBanner>) =>
  wrapper.find('[data-testid="sales-rep-banner"]');

describe('SalesRepBanner', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    observers.length = 0;
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    document.documentElement.style.removeProperty('--header-sticky-top');
  });

  describe('a rep working for a customer', () => {
    beforeEach(() => {
      useAuthStore().salesRep = rep();
    });

    it('names the company, its customer number, the rep and the organisation', () => {
      const wrapper = mountBanner();

      expect(bar(wrapper).text()).toContain('sales_rep.banner.working_for');
      expect(bar(wrapper).find('strong').text()).toBe('Example Industri AB');
      expect(bar(wrapper).text()).toContain('sales_rep.customer_number 777777');
      expect(bar(wrapper).text()).toContain('Test Rep, Test Agent AB');
    });

    it('leaves out the customer number when the company has none', () => {
      useAuthStore().salesRep = rep({
        sessionCompany: { ...COMPANY, customerNumber: null },
      });
      const wrapper = mountBanner();

      expect(bar(wrapper).text()).not.toContain('sales_rep.customer_number');
    });

    it('takes its colours from the theme tokens', () => {
      const wrapper = mountBanner();

      expect(bar(wrapper).classes()).toEqual(
        expect.arrayContaining(['bg-info', 'text-white']),
      );
    });

    it('drops under an open dialog, such as the cart or its own panel', () => {
      const wrapper = mountBanner();

      expect(bar(wrapper).classes()).toEqual(
        expect.arrayContaining([
          'z-60',
          '[body:has([role=dialog][data-state=open])_&]:z-40',
        ]),
      );
    });

    it('has no way out of its own: the header signs the rep out', () => {
      const wrapper = mountBanner();

      expect(
        bar(wrapper)
          .findAll('button')
          .map((b) => b.text()),
      ).toEqual(['sales_rep.banner.switch']);
    });

    it('opens Switch company with the picker, read only once opened', async () => {
      const wrapper = mountBanner();
      expect(wrapper.find('[data-testid="sales-rep-picker"]').exists()).toBe(
        false,
      );

      await wrapper.find('[data-testid="sales-rep-switch"]').trigger('click');

      expect(
        wrapper.find('[data-testid="sheet"]').attributes('data-open'),
      ).toBe('true');
      const panel = wrapper.find('[data-testid="sales-rep-switch-panel"]');
      expect(panel.find('h2').text()).toBe('sales_rep.panel.title');
      expect(panel.find('p').text()).toBe(
        'sales_rep.panel.description Example Industri AB',
      );
      expect(panel.find('[data-testid="sales-rep-picker"]').exists()).toBe(
        true,
      );
    });
  });

  describe('under the CMS preview bar', () => {
    beforeEach(() => {
      useAuthStore().salesRep = rep();
    });

    function previewBar(): HTMLElement {
      const el = document.createElement('div');
      el.dataset.testid = 'preview-banner';
      document.body.appendChild(el);
      return el;
    }

    it('sticks to the top with no preview bar on the page', async () => {
      const wrapper = mountBanner();
      await flushPromises();

      expect((bar(wrapper).element as HTMLElement).style.top).toBe('0px');
    });

    it('sticks right under the preview bar, following its height', async () => {
      const preview = previewBar();
      const wrapper = mountBanner();
      await flushPromises();

      resize(preview, 48);
      await flushPromises();
      expect((bar(wrapper).element as HTMLElement).style.top).toBe('48px');

      // Wrapped onto two lines on a narrow screen.
      resize(preview, 72);
      await flushPromises();
      expect((bar(wrapper).element as HTMLElement).style.top).toBe('72px');
    });
  });

  describe("above the store's sticky header", () => {
    const headerTop = () =>
      document.documentElement.style.getPropertyValue('--header-sticky-top');

    it('lowers the header to just under the bar', async () => {
      useAuthStore().salesRep = rep();
      const wrapper = mountBanner();
      await flushPromises();

      resize(bar(wrapper).element, 48);
      await flushPromises();
      expect(headerTop()).toBe('48px');

      // Wrapped onto two lines on a narrow screen.
      resize(bar(wrapper).element, 76);
      await flushPromises();
      expect(headerTop()).toBe('76px');
    });

    it('lowers it under the preview bar as well', async () => {
      useAuthStore().salesRep = rep();
      const preview = document.createElement('div');
      preview.dataset.testid = 'preview-banner';
      document.body.appendChild(preview);
      const wrapper = mountBanner();
      await flushPromises();

      resize(preview, 48);
      resize(bar(wrapper).element, 48);
      await flushPromises();
      expect(headerTop()).toBe('96px');
    });

    it('leaves the header where it is without the bar', async () => {
      useAuthStore().salesRep = rep({ sessionCompany: null });
      mountBanner();
      await flushPromises();

      expect(headerTop()).toBe('');
    });

    it('gives the header back its place once the bar is gone', async () => {
      useAuthStore().salesRep = rep();
      const wrapper = mountBanner();
      await flushPromises();
      resize(bar(wrapper).element, 48);
      await flushPromises();

      wrapper.unmount();
      expect(headerTop()).toBe('');
    });
  });

  describe('shows nothing', () => {
    it('for a rep who has not picked a customer yet', () => {
      useAuthStore().salesRep = rep({ sessionCompany: null });

      expect(bar(mountBanner()).exists()).toBe(false);
    });

    it('for a rep buying for its own company', () => {
      useAuthStore().salesRep = rep({
        buysForOwnCompany: true,
        sessionCompany: null,
      });

      expect(bar(mountBanner()).exists()).toBe(false);
    });

    it('for a buyer', () => {
      useAuthStore().user = { userId: '1', username: 'buyer@example.com' };

      expect(bar(mountBanner()).exists()).toBe(false);
    });

    it('for a visitor who is signed out', () => {
      expect(bar(mountBanner()).exists()).toBe(false);
    });
  });
});
