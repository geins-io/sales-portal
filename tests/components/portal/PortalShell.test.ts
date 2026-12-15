import { describe, it, expect, vi, beforeEach, assert } from 'vitest';
import { ref } from 'vue';
import { mountComponent } from '../../utils/component';
import PortalShell from '../../../app/components/portal/PortalShell.vue';
import { createPinia, setActivePinia } from 'pinia';
import { useTenant } from '../../../app/composables/useTenant';
import { useFavoritesStore } from '../../../app/stores/favorites';
import { useAuthStore } from '../../../app/stores/auth';

// Per-query mock data refs — routes Hero vs profile fetches
const mockProfileData = ref({
  profile: {
    id: 1,
    email: 'adam@example.com',
    address: {
      firstName: 'Adam',
      lastName: 'Johnsson',
      company: 'Company AB',
    },
  },
});
const mockHeroData = ref<{ containers: unknown[] } | null>(null);

type HeroQuery = { areaName?: string };

function makeFetchReturn(data: ReturnType<typeof ref>) {
  return {
    data,
    pending: ref(false),
    error: ref(null),
    status: ref('success'),
    refresh: vi.fn(),
    execute: vi.fn(),
  };
}

const mockUseFetch = vi.fn((_url: unknown, opts?: { query?: unknown }) => {
  const rawQuery = opts?.query;
  // query may be a computed ref (has .value) or a plain object
  const resolved =
    rawQuery != null && typeof rawQuery === 'object' && 'value' in rawQuery
      ? (rawQuery as { value: HeroQuery }).value
      : (rawQuery as HeroQuery | undefined);
  if (resolved?.areaName === 'Above Content') {
    return makeFetchReturn(mockHeroData);
  }
  return makeFetchReturn(mockProfileData);
});

// Mock at the module level — Nuxt auto-imports resolve to these internal modules
vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: Parameters<typeof mockUseFetch>) => mockUseFetch(...args),
}));

// Also stub globally for direct access
vi.stubGlobal('useFetch', mockUseFetch);

// A text's params show after its key, so a test can see what a text names.
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' / ')}` : key,
    locale: ref('en'),
  }),
}));

// Stub navigateTo (Nuxt auto-import, not available in component tier)
vi.stubGlobal('navigateTo', vi.fn());

// Mock useFeatureAccess — default: all features denied (organisation tab hidden)
const mockCanAccess = vi.fn<(featureName: string) => boolean>(() => false);
vi.mock('../../../app/composables/useFeatureAccess', () => ({
  useFeatureAccess: () => ({ canAccess: mockCanAccess }),
}));

const iconStub = {
  template: '<span class="icon" :data-name="name"></span>',
  props: ['name'],
};

const stubs = { Icon: iconStub, NuxtIcon: iconStub };

function enableWishlistFeature() {
  const { tenant } = useTenant();
  const current = tenant.value;
  assert.isDefined(current);
  tenant.value = {
    ...current,
    features: {
      ...current.features,
      wishlist: { enabled: true },
    },
  };
}

function disableWishlistFeature() {
  const { tenant } = useTenant();
  const current = tenant.value;
  assert.isDefined(current);
  tenant.value = {
    ...current,
    features: {
      ...current.features,
      wishlist: { enabled: false },
    },
  };
}

describe('PortalShell', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockCanAccess.mockReturnValue(false);
    // Reset tenant features to default (no wishlist)
    disableWishlistFeature();
    // Reset hero data to null (no CMS content configured)
    mockHeroData.value = null;
  });

  it('renders no hero banner or placeholder when CMS area is empty', () => {
    mockHeroData.value = null;
    const wrapper = mountComponent(PortalShell, {
      slots: { default: '<div>content</div>' },
      global: { stubs },
    });
    // No CMS content => no hero element and no empty placeholder shell.
    expect(wrapper.find('[data-testid="portal-hero"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="portal-hero-fallback"]').exists()).toBe(
      false,
    );
  });

  it('shows CMS hero banner when CMS area has containers', () => {
    mockHeroData.value = { containers: [{ id: 'c1', widgets: [] }] };
    const wrapper = mountComponent(PortalShell, {
      slots: { default: '<div>content</div>' },
      global: {
        stubs: {
          ...stubs,
          CmsWidgetArea: {
            template: '<div data-testid="portal-hero"></div>',
            props: ['containers'],
          },
        },
      },
    });
    expect(wrapper.find('[data-testid="portal-hero"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="portal-hero-fallback"]').exists()).toBe(
      false,
    );
  });

  it('renders welcome card with user name', () => {
    const wrapper = mountComponent(PortalShell, {
      slots: { default: '<div>content</div>' },
      global: { stubs },
    });
    expect(wrapper.text()).toContain('portal.welcome');
  });

  it("names the buyer, its customer number and its company from the buyer's profile", () => {
    const lines = mountComponent(PortalShell, {
      slots: { default: '<div>content</div>' },
      global: { stubs },
    })
      .find('[data-testid="portal-welcome"]')
      .findAll('h2, p')
      .map((line) => line.text());

    expect(lines).toEqual([
      'portal.welcome Adam',
      'portal.customer_no 1 / adam@example.com',
      'portal.organisation Company AB',
    ]);
  });

  it('renders all 6 portal tabs when every feature is accessible', () => {
    mockCanAccess.mockReturnValue(true);
    const wrapper = mountComponent(PortalShell, {
      slots: { default: '<div>content</div>' },
      global: { stubs },
    });
    expect(wrapper.text()).toContain('portal.tabs.overview');
    expect(wrapper.text()).toContain('portal.tabs.orders');
    expect(wrapper.text()).toContain('portal.tabs.quotations');
    expect(wrapper.text()).toContain('portal.tabs.products');
    expect(wrapper.text()).toContain('portal.tabs.lists');
    expect(wrapper.text()).toContain('portal.tabs.organisation');
    expect(wrapper.text()).not.toContain('portal.tabs.favorites');
  });

  describe('feature-gated tabs', () => {
    it('hides the quotations tab when the quotes feature is denied', () => {
      mockCanAccess.mockImplementation(
        (feature: string) => feature !== 'quotes',
      );
      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs },
      });
      expect(wrapper.text()).not.toContain('portal.tabs.quotations');
      expect(wrapper.text()).toContain('portal.tabs.orders');
      expect(wrapper.text()).toContain('portal.tabs.lists');
    });

    it('hides the orders tab when the orderHistory feature is denied', () => {
      mockCanAccess.mockImplementation(
        (feature: string) => feature !== 'orderHistory',
      );
      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs },
      });
      expect(wrapper.text()).not.toContain('portal.tabs.orders');
      expect(wrapper.text()).toContain('portal.tabs.quotations');
    });

    it('hides the lists tab when the lists feature is denied', () => {
      mockCanAccess.mockImplementation(
        (feature: string) => feature !== 'lists',
      );
      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs },
      });
      expect(wrapper.text()).not.toContain('portal.tabs.lists');
      expect(wrapper.text()).toContain('portal.tabs.orders');
    });

    it('keeps non-feature-gated tabs (overview, products, organisation) visible when all features are denied', () => {
      mockCanAccess.mockReturnValue(false);
      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs },
      });
      expect(wrapper.text()).toContain('portal.tabs.overview');
      expect(wrapper.text()).toContain('portal.tabs.products');
      expect(wrapper.text()).toContain('portal.tabs.organisation');
      expect(wrapper.text()).not.toContain('portal.tabs.orders');
      expect(wrapper.text()).not.toContain('portal.tabs.quotations');
      expect(wrapper.text()).not.toContain('portal.tabs.lists');
    });
  });

  describe('a sales rep', () => {
    const REP = {
      id: '2',
      name: 'Test Rep',
      email: 'rep@example.com',
      organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
      buysForOwnCompany: false,
      sessionCompany: null,
    };
    const mountShell = () =>
      mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs },
      });

    const workForCustomer = () => {
      useAuthStore().salesRep = {
        ...REP,
        sessionCompany: { id: '3', name: 'Example AB', customerNumber: null },
      };
    };
    const tabLabels = (wrapper: ReturnType<typeof mountShell>) =>
      wrapper.findAll('[data-testid="portal-tabs"] a').map((a) => a.text());

    it('has only the Orders and Quotations tabs while working for a customer', () => {
      mockCanAccess.mockReturnValue(true);
      workForCustomer();

      expect(tabLabels(mountShell())).toEqual([
        'portal.tabs.orders',
        'portal.tabs.quotations',
      ]);
    });

    it('still follows the features for its two tabs', () => {
      mockCanAccess.mockImplementation((feature) => feature !== 'quotes');
      workForCustomer();

      expect(tabLabels(mountShell())).toEqual(['portal.tabs.orders']);
    });

    it('has no quick links while working for a customer', () => {
      enableWishlistFeature();
      workForCustomer();

      const welcome = mountShell().find('[data-testid="portal-welcome"]');

      expect(welcome.text()).not.toContain('portal.quick_links');
      expect(welcome.find('a').exists()).toBe(false);
      expect(welcome.find('button').exists()).toBe(false);
    });

    describe('the welcome card while working for a customer', () => {
      const welcomeLines = (wrapper: ReturnType<typeof mountShell>) =>
        wrapper
          .find('[data-testid="portal-welcome"]')
          .findAll('h2, p')
          .map((line) => line.text());

      it('names the rep by its full name, its email and its sales organisation', () => {
        workForCustomer();

        expect(welcomeLines(mountShell())).toEqual([
          'portal.welcome Test Rep',
          'rep@example.com',
          'portal.sales_rep.role Test Agent AB',
        ]);
      });

      it('shows neither the customer number nor the customer company', () => {
        workForCustomer();

        const text = mountShell().find('[data-testid="portal-welcome"]').text();

        expect(text).not.toContain('portal.customer_no');
        expect(text).not.toContain('portal.organisation');
        expect(text).not.toContain('Company AB');
      });

      it('does not read the profile, which belongs to the customer session', () => {
        workForCustomer();
        mockUseFetch.mockClear();

        mountShell();

        const profileRead = mockUseFetch.mock.calls.find(
          ([url]) => url === '/api/user/profile',
        );
        expect(profileRead?.[1]).toMatchObject({ immediate: false });
      });
    });

    describe('the CMS area while working for a customer', () => {
      const heroStubs = {
        ...stubs,
        CmsWidgetArea: {
          template: '<div data-testid="portal-hero"></div>',
          props: ['containers'],
        },
      };

      it('shows no CMS area, even when the tenant has one', () => {
        mockHeroData.value = { containers: [{ id: 'c1', widgets: [] }] };
        workForCustomer();

        const wrapper = mountComponent(PortalShell, {
          slots: { default: '<div>content</div>' },
          global: { stubs: heroStubs },
        });

        expect(wrapper.find('[data-testid="portal-hero"]').exists()).toBe(
          false,
        );
      });

      it('does not read the CMS area', () => {
        workForCustomer();
        mockUseFetch.mockClear();

        mountShell();

        const heroRead = mockUseFetch.mock.calls.find(
          ([url]) => url === '/api/cms/area',
        );
        expect(heroRead?.[1]).toMatchObject({ immediate: false });
      });
    });

    it('keeps every tab and quick link when buying for its own company', () => {
      mockCanAccess.mockReturnValue(true);
      enableWishlistFeature();
      useAuthStore().salesRep = { ...REP, buysForOwnCompany: true };

      const wrapper = mountShell();

      expect(tabLabels(wrapper)).toEqual([
        'portal.tabs.overview',
        'portal.tabs.orders',
        'portal.tabs.quotations',
        'portal.tabs.products',
        'portal.tabs.lists',
        'portal.tabs.organisation',
      ]);
      expect(wrapper.text()).toContain('portal.quick_links.favorites');
      expect(wrapper.text()).toContain('portal.quick_links.account');
      expect(wrapper.text()).toContain('portal.quick_links.logout');
      expect(wrapper.text()).toContain('portal.customer_no');
      expect(wrapper.text()).not.toContain('portal.sales_rep.role');
    });
  });

  describe('hero width', () => {
    function mountWithHero() {
      mockHeroData.value = { containers: [{ id: 'c1', widgets: [] }] };
      return mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: {
          stubs: {
            ...stubs,
            CmsWidgetArea: {
              template: `<div data-testid="portal-hero"
                :data-full-bleed="String(fullBleed)" :data-flush="String(flush)"></div>`,
              props: { containers: Array, fullBleed: Boolean, flush: Boolean },
            },
          },
        },
      });
    }

    it('lets the hero follow Design settings like the start page', () => {
      const hero = mountWithHero().find('[data-testid="portal-hero"]');
      expect(hero.attributes('data-full-bleed')).toBe('true');
      expect(hero.attributes('data-flush')).not.toBe('true');
      expect(hero.element.closest('.content-column')).toBeNull();
    });

    it('keeps the welcome card in the content column', () => {
      const welcome = mountWithHero().find('[data-testid="portal-welcome"]');
      expect(welcome.element.closest('.content-column')).not.toBeNull();
    });
  });

  it('renders slot content', () => {
    const wrapper = mountComponent(PortalShell, {
      slots: { default: '<div data-testid="slot-content">hello</div>' },
      global: { stubs },
    });
    expect(wrapper.find('[data-testid="slot-content"]').exists()).toBe(true);
  });

  it('renders quick links (favorites, account, logout)', () => {
    enableWishlistFeature();
    const wrapper = mountComponent(PortalShell, {
      slots: { default: '<div>content</div>' },
      global: { stubs },
    });
    expect(wrapper.text()).toContain('portal.quick_links.favorites');
    expect(wrapper.text()).toContain('portal.quick_links.account');
    expect(wrapper.text()).toContain('portal.quick_links.logout');
  });

  describe('favorites quick link', () => {
    it('links to /portal/favorites when wishlist feature is enabled', () => {
      enableWishlistFeature();
      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs },
      });
      const favoritesLink = wrapper
        .findAll('a')
        .find((a) => a.text().includes('portal.quick_links.favorites'));
      expect(favoritesLink).toBeDefined();
      expect(favoritesLink!.attributes('href')).toBe('/se/en/portal/favorites');
    });

    it('hides favorites quick link when wishlist feature is disabled', () => {
      disableWishlistFeature();
      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs },
      });
      const favoritesLink = wrapper
        .findAll('a')
        .find((a) => a.text().includes('portal.quick_links.favorites'));
      expect(favoritesLink).toBeUndefined();
    });

    it('shows inline favorites count when favorites exist', () => {
      enableWishlistFeature();
      const pinia = createPinia();
      setActivePinia(pinia);
      const store = useFavoritesStore();
      store.$patch({ items: ['prod-1', 'prod-2', 'prod-3'] });

      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs, plugins: [pinia] },
      });
      const count = wrapper.find('[data-testid="favorites-count"]');
      expect(count.exists()).toBe(true);
      expect(count.text()).toBe('(3)');
    });

    it('hides inline favorites count when no favorites', () => {
      enableWishlistFeature();
      const pinia = createPinia();
      setActivePinia(pinia);
      const store = useFavoritesStore();
      store.$patch({ items: [] });

      const wrapper = mountComponent(PortalShell, {
        slots: { default: '<div>content</div>' },
        global: { stubs, plugins: [pinia] },
      });
      const count = wrapper.find('[data-testid="favorites-count"]');
      expect(count.exists()).toBe(false);
    });
  });
});
