import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import { mountComponent, shallowMountComponent } from '../../utils/component';
import MobileNavPanel from '../../../app/components/layout/MobileNavPanel.vue';
import type { MenuType } from '@geins/types';

const mockMenu = ref<MenuType | null>(null);
// MobileNavPanel migrated to useCmsMenuData (tenant-config-keyed menu
// resolver). The component now resolves menuLocationId from tenant
// config via CMS_MENUS.MOBILE_DRAWER. Mock the new composable.
//
// The stub answers for `mobile_drawer` only. A blanket stub would answer for
// every key and bind none of them, so the tests below would stay green if the
// component switched to another menu — which is the difference between a test
// that proves this key reaches the panel and one that proves nothing about it.
vi.mock('~/composables/useCmsMenuData', () => ({
  useCmsMenuData: (key: string) => ({
    menu: key === 'mobile_drawer' ? mockMenu : ref(null),
    pending: ref(false),
    error: ref(null),
    isConfigured: ref(key === 'mobile_drawer'),
  }),
}));

vi.stubGlobal('useRequestURL', () => new URL('https://test.example.com'));

vi.mock('~/composables/useLocaleMarket', () => ({
  useLocaleMarket: () => ({
    currentMarket: ref('se'),
    currentLocale: ref('sv'),
    localePath: (path: string) =>
      `/se/sv${path.startsWith('/') ? path : '/' + path}`,
    validMarkets: ref(new Set(['se'])),
    getCleanPath: () => '/',
    switchLocale: vi.fn(),
    switchMarket: vi.fn(),
  }),
}));

const mockAppStore = {
  sidebarOpen: false,
  salesRepSwitchOpen: false,
  setSidebarOpen: vi.fn(),
  toggleSidebar: vi.fn(),
};
vi.mock('~/stores/app', () => ({
  useAppStore: () => mockAppStore,
}));

const authStoreState = {
  isAuthenticated: false,
  salesRepAtOwnCompany: false,
  displayName: '',
  openSheet: vi.fn(),
  logout: vi.fn(),
};
vi.mock('~/stores/auth', () => ({
  useAuthStore: () => authStoreState,
}));

const slotDiv = { template: '<div><slot /></div>' };
const sheetStubs = {
  Sheet: { template: '<div><slot /></div>', props: ['open'] },
  SheetContent: { template: '<div><slot /></div>', props: ['side'] },
  Accordion: { template: '<div><slot /></div>', props: ['type'] },
  AccordionItem: { template: '<div><slot /></div>', props: ['value'] },
  AccordionTrigger: { template: '<button><slot /></button>' },
  AccordionContent: slotDiv,
  UiSheet: { template: '<div><slot /></div>', props: ['open'] },
  UiSheetContent: { template: '<div><slot /></div>', props: ['side'] },
  UiAccordion: { template: '<div><slot /></div>', props: ['type'] },
  UiAccordionItem: { template: '<div><slot /></div>', props: ['value'] },
  UiAccordionTrigger: { template: '<button><slot /></button>' },
  UiAccordionContent: slotDiv,
  User: { template: '<span />' },
};

describe('MobileNavPanel', () => {
  const mountOptions = { global: { stubs: sheetStubs } };

  beforeEach(() => {
    vi.clearAllMocks();
    mockAppStore.sidebarOpen = true;
    mockAppStore.salesRepSwitchOpen = false;
    authStoreState.isAuthenticated = false;
    authStoreState.salesRepAtOwnCompany = false;
    authStoreState.displayName = '';
  });

  it('renders with data-slot="mobile-nav"', () => {
    mockMenu.value = null;
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    expect(wrapper.find('[data-slot="mobile-nav"]').exists()).toBe(true);
  });

  it('renders CMS menu items', () => {
    mockMenu.value = {
      id: '1',
      title: 'Main',
      menuItems: [
        { id: '1', label: 'Epoxi', canonicalUrl: '/epoxi', order: 1 },
        { id: '2', label: 'Fixturer', canonicalUrl: '/fixturer', order: 2 },
      ],
    };
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    expect(wrapper.text()).toContain('Epoxi');
    expect(wrapper.text()).toContain('Fixturer');
  });

  it('renders children in accordion', () => {
    mockMenu.value = {
      id: '1',
      title: 'Main',
      menuItems: [
        {
          id: '1',
          label: 'Category',
          order: 1,
          children: [
            { id: '1-1', label: 'Sub A', canonicalUrl: '/sub-a', order: 1 },
          ],
        },
      ],
    };
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    expect(wrapper.text()).toContain('Category');
    expect(wrapper.text()).toContain('Sub A');
  });

  // The accordion trigger renders inside an <h3>, which carries the heading
  // font; a top-level row must read in the body font like a plain link row.
  it('sets the body font on a top-level row that has children', () => {
    mockMenu.value = {
      id: '1',
      title: 'Main',
      menuItems: [
        {
          id: '1',
          label: 'Category',
          order: 1,
          children: [
            { id: '1-1', label: 'Sub A', canonicalUrl: '/sub-a', order: 1 },
          ],
        },
      ],
    };
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    const trigger = wrapper.find('button');
    expect(trigger.text()).toBe('Category');
    expect(trigger.classes()).toContain('font-sans');
  });

  it('sizes and pads every top-level row apart from the rows below it', () => {
    mockMenu.value = {
      id: '1',
      title: 'Main',
      menuItems: [
        {
          id: '1',
          label: 'Category',
          order: 1,
          children: [
            { id: '1-1', label: 'Child', canonicalUrl: '/child', order: 1 },
            {
              id: '1-2',
              label: 'Group',
              order: 2,
              children: [
                { id: '1-2-1', label: 'Leaf', canonicalUrl: '/leaf', order: 1 },
              ],
            },
          ],
        },
        { id: '2', label: 'Plain', canonicalUrl: '/plain', order: 2 },
      ],
    };
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    // The innermost element that carries the label is the row itself.
    const row = (label: string) =>
      wrapper
        .findAll('*')
        .filter((el) => el.text() === label)
        .at(-1)!;

    for (const label of ['Category', 'Plain']) {
      expect(row(label).classes(), label).toEqual(
        expect.arrayContaining(['text-base', 'py-5']),
      );
      expect(row(label).classes(), label).not.toContain('text-sm');
    }
    for (const label of ['Child', 'Group', 'Leaf']) {
      expect(row(label).classes(), label).toEqual(
        expect.arrayContaining(['text-sm', 'py-4']),
      );
      expect(row(label).classes(), label).not.toContain('text-base');
      expect(row(label).classes(), label).not.toContain('py-3');
    }
  });

  it('filters hidden items', () => {
    mockMenu.value = {
      id: '1',
      title: 'Main',
      menuItems: [
        { id: '1', label: 'Visible', order: 1 },
        { id: '2', label: 'Hidden', hidden: true, order: 2 },
      ],
    };
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    expect(wrapper.text()).toContain('Visible');
    expect(wrapper.text()).not.toContain('Hidden');
  });

  it('renders login link when not authenticated', () => {
    mockMenu.value = { id: '1', title: 'Main', menuItems: [] };
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    expect(wrapper.text()).toContain('auth.login');
  });

  it('does not render lang/market switchers in the drawer (they live in the topbar)', () => {
    mockMenu.value = { id: '1', title: 'Main', menuItems: [] };
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    expect(wrapper.find('locale-switcher-stub').exists()).toBe(false);
    expect(wrapper.find('market-switcher-stub').exists()).toBe(false);
  });

  it('shows the Customer portal link and a logout button when authenticated', () => {
    mockMenu.value = { id: '1', title: 'Main', menuItems: [] };
    authStoreState.isAuthenticated = true;
    authStoreState.displayName = 'ada@example.com';
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);
    expect(wrapper.text()).toContain('layout.customer_portal');
    expect(wrapper.text()).toContain('auth.logout');
    // The buyer's email must no longer render in the drawer footer.
    expect(wrapper.text()).not.toContain('ada@example.com');
    expect(wrapper.find('[data-testid="mobile-nav-portal"]').exists()).toBe(
      true,
    );
    expect(wrapper.find('[data-testid="mobile-nav-logout"]').exists()).toBe(
      true,
    );
    expect(wrapper.find('[data-testid="mobile-nav-login"]').exists()).toBe(
      false,
    );
  });
});

describe('MobileNavPanel Switch company', () => {
  const mountOptions = { global: { stubs: sheetStubs } };
  const entry = (wrapper: ReturnType<typeof shallowMountComponent>) =>
    wrapper.find('[data-testid="mobile-nav-switch-company"]');

  beforeEach(() => {
    vi.clearAllMocks();
    mockMenu.value = { id: '1', title: 'Main', menuItems: [] };
    mockAppStore.sidebarOpen = true;
    mockAppStore.salesRepSwitchOpen = false;
    authStoreState.isAuthenticated = true;
    authStoreState.salesRepAtOwnCompany = false;
  });

  it('is first, above the portal link, for a rep who also buys at its own company', () => {
    authStoreState.salesRepAtOwnCompany = true;
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);

    expect(entry(wrapper).text()).toContain('sales_rep.banner.switch');
    expect(
      entry(wrapper).element.nextElementSibling?.getAttribute('data-testid'),
    ).toBe('mobile-nav-portal');
  });

  it('closes the menu and opens the Switch company panel', async () => {
    authStoreState.salesRepAtOwnCompany = true;
    const wrapper = shallowMountComponent(MobileNavPanel, mountOptions);

    await entry(wrapper).trigger('click');

    expect(mockAppStore.setSidebarOpen).toHaveBeenCalledWith(false);
    expect(mockAppStore.salesRepSwitchOpen).toBe(true);
  });

  it('is not there for a buyer, a rep-only login or a rep at work for a customer', () => {
    // All three answer salesRepAtOwnCompany false.
    expect(
      entry(shallowMountComponent(MobileNavPanel, mountOptions)).exists(),
    ).toBe(false);
  });

  it('is not there for a visitor who is signed out', () => {
    authStoreState.isAuthenticated = false;
    authStoreState.salesRepAtOwnCompany = true;
    expect(
      entry(shallowMountComponent(MobileNavPanel, mountOptions)).exists(),
    ).toBe(false);
  });
});

// Real accordions, so opening and closing is the component's own behaviour.
describe('MobileNavPanel second-level groups', () => {
  beforeEach(() => {
    mockAppStore.sidebarOpen = true;
    mockMenu.value = {
      id: '1',
      title: 'Main',
      menuItems: [
        {
          id: '1',
          label: 'Category',
          order: 1,
          children: [
            { id: '1-1', label: 'Child', canonicalUrl: '/child', order: 1 },
            {
              id: '1-2',
              label: 'Group',
              order: 2,
              children: [
                { id: '1-2-1', label: 'Leaf', canonicalUrl: '/leaf', order: 1 },
              ],
            },
          ],
        },
      ],
    };
  });

  const mountReal = () =>
    mountComponent(MobileNavPanel, {
      global: {
        stubs: {
          Sheet: sheetStubs.Sheet,
          SheetContent: sheetStubs.SheetContent,
          BrandLogo: true,
          User: true,
          LogOut: true,
        },
      },
    });

  const trigger = (wrapper: ReturnType<typeof mountReal>, label: string) =>
    wrapper
      .findAll('[data-slot="accordion-trigger"]')
      .find((b) => b.text() === label)!;

  it('shows a group closed, and its children once it is opened', async () => {
    const wrapper = mountReal();
    await trigger(wrapper, 'Category').trigger('click');

    const group = trigger(wrapper, 'Group');
    expect(group.element.tagName).toBe('BUTTON');
    expect(group.attributes('data-state')).toBe('closed');
    expect(group.classes()).toContain('font-sans');
    expect(wrapper.text()).not.toContain('Leaf');

    await group.trigger('click');
    expect(group.attributes('data-state')).toBe('open');
    const leaf = wrapper.findAll('a').find((a) => a.text() === 'Leaf');
    expect(leaf?.attributes('href')).toBe('/se/sv/leaf');
  });

  it('keeps a second-level row without children a plain link', async () => {
    const wrapper = mountReal();
    await trigger(wrapper, 'Category').trigger('click');

    expect(trigger(wrapper, 'Child')).toBeUndefined();
    const child = wrapper.findAll('a').find((a) => a.text() === 'Child');
    expect(child?.attributes('href')).toBe('/se/sv/child');
  });
});
