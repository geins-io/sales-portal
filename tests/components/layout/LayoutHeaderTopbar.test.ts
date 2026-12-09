import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { shallowMountComponent } from '../../utils/component';
import { useAppStore } from '../../../app/stores/app';
import LayoutHeaderTopbar from '../../../app/components/layout/header/LayoutHeaderTopbar.vue';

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

const enabledFeatures = new Set<string>([
  'search',
  'authentication',
  'cart',
  'applyForAccount',
]);

vi.mock('../../../app/composables/useTenant', () => ({
  useTenant: () => ({
    hasFeature: (name: string) => enabledFeatures.has(name),
  }),
}));

// Controllable refs driven per-test via the helper below
const contactToRef = ref<string | null>('/se/sv/kontakt');
const contactResolvedRef = ref(true);
const applyToRef = ref<string | null>('/se/sv/ansok-om-konto');
const applyResolvedRef = ref(true);

vi.mock('../../../app/composables/useCmsPageLink', () => ({
  useCmsPageLink: (tag: string) => {
    if (tag === 'contact')
      return { to: contactToRef, isResolved: contactResolvedRef };
    if (tag === 'apply')
      return { to: applyToRef, isResolved: applyResolvedRef };
    return { to: ref('/'), isResolved: ref(true) };
  },
}));

describe('LayoutHeaderTopbar', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    authStoreState.isAuthenticated = false;
    authStoreState.salesRepAtOwnCompany = false;
    authStoreState.displayName = '';
    authStoreState.logout.mockClear();
    contactToRef.value = '/se/sv/kontakt';
    contactResolvedRef.value = true;
    applyToRef.value = '/se/sv/ansok-om-konto';
    applyResolvedRef.value = true;
  });

  it('keeps its background full width and its content in the content column', () => {
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    const bar = wrapper.find('[data-slot="topbar"]');
    expect(bar.classes()).toContain('w-full');
    const row = bar.element.firstElementChild!;
    expect([...row.classList]).toContain('content-column');
    expect([...row.classList]).not.toContain('px-4');
  });

  it('renders login link when not authenticated', () => {
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    expect(wrapper.text()).toContain('auth.login');
  });

  it('shows the apply-for-account link when not authenticated and feature enabled', () => {
    authStoreState.isAuthenticated = false;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    expect(wrapper.text()).toContain('layout.apply_for_account');
  });

  it('hides the apply-for-account link when authenticated', () => {
    authStoreState.isAuthenticated = true;
    authStoreState.displayName = 'ada@example.com';
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    expect(wrapper.text()).not.toContain('layout.apply_for_account');
  });

  it('shows the Customer portal link (not the buyer email) when authenticated', () => {
    authStoreState.isAuthenticated = true;
    authStoreState.displayName = 'ada@example.com';
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    expect(wrapper.text()).toContain('layout.customer_portal');
    // The buyer's email/displayName must no longer leak into the topbar.
    expect(wrapper.text()).not.toContain('ada@example.com');
    // Login control is replaced by the authenticated controls.
    expect(wrapper.find('[data-testid="topbar-login"]').exists()).toBe(false);
  });

  it('Customer portal link points at the localized /portal route', () => {
    authStoreState.isAuthenticated = true;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    const portalLink = wrapper.find('[data-testid="topbar-portal"]');
    expect(portalLink.exists()).toBe(true);
    expect(portalLink.attributes('href')).toBe('/se/en/portal');
  });

  it('renders a logout button that triggers the store logout when authenticated', async () => {
    authStoreState.isAuthenticated = true;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    const logoutButton = wrapper.find('[data-testid="topbar-logout"]');
    expect(logoutButton.exists()).toBe(true);
    expect(wrapper.text()).toContain('auth.logout');
    await logoutButton.trigger('click');
    expect(authStoreState.logout).toHaveBeenCalledTimes(1);
  });

  describe('Switch company', () => {
    const switchButton = (wrapper: ReturnType<typeof shallowMountComponent>) =>
      wrapper.find('[data-testid="topbar-switch-company"]');

    it('is there for a rep who also buys, at its own company, and opens the panel', async () => {
      authStoreState.isAuthenticated = true;
      authStoreState.salesRepAtOwnCompany = true;
      const wrapper = shallowMountComponent(LayoutHeaderTopbar);

      const button = switchButton(wrapper);
      expect(button.text()).toContain('sales_rep.banner.switch');
      expect(button.attributes('aria-label')).toBe('sales_rep.banner.switch');
      await button.trigger('click');
      expect(useAppStore().salesRepSwitchOpen).toBe(true);
    });

    it('sits before the portal link, hidden below lg like Log out', () => {
      authStoreState.isAuthenticated = true;
      authStoreState.salesRepAtOwnCompany = true;
      const wrapper = shallowMountComponent(LayoutHeaderTopbar);

      const button = switchButton(wrapper);
      expect(button.classes()).toEqual(
        expect.arrayContaining(['hidden', 'lg:flex']),
      );
      expect(
        button.element.nextElementSibling?.getAttribute('data-testid'),
      ).toBe('topbar-portal');
    });

    it('is not there for a buyer, a rep at work for a customer, or a signed-out visitor', () => {
      authStoreState.isAuthenticated = true;
      expect(
        switchButton(shallowMountComponent(LayoutHeaderTopbar)).exists(),
      ).toBe(false);

      authStoreState.isAuthenticated = false;
      expect(
        switchButton(shallowMountComponent(LayoutHeaderTopbar)).exists(),
      ).toBe(false);
    });
  });

  it('shows neither portal link nor logout button when not authenticated', () => {
    authStoreState.isAuthenticated = false;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    expect(wrapper.find('[data-testid="topbar-portal"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="topbar-logout"]').exists()).toBe(false);
  });

  it('(a) contact anchor href equals the CMS-resolved value from useCmsPageLink', () => {
    contactToRef.value = '/se/sv/kontakt';
    contactResolvedRef.value = true;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    // NuxtLink stub renders as <a :href="to">; find the contact anchor by aria-label
    const contactAnchor = wrapper.find('a[aria-label="layout.contact_us"]');
    expect(contactAnchor.exists()).toBe(true);
    expect(contactAnchor.attributes('href')).toBe('/se/sv/kontakt');
  });

  it('(b) contact anchor is absent when useCmsPageLink yields isResolved false', () => {
    contactToRef.value = null;
    contactResolvedRef.value = false;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    const contactAnchor = wrapper.find('a[aria-label="layout.contact_us"]');
    expect(contactAnchor.exists()).toBe(false);
  });

  it('(c) apply anchor href equals CMS-resolved value when applyForAccount enabled and not authenticated', () => {
    authStoreState.isAuthenticated = false;
    applyToRef.value = '/se/sv/ansok-om-konto';
    applyResolvedRef.value = true;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    const applyAnchor = wrapper.find('a[href="/se/sv/ansok-om-konto"]');
    expect(applyAnchor.exists()).toBe(true);
  });

  it('apply anchor is absent when isResolved false, even with feature enabled and not authenticated', () => {
    authStoreState.isAuthenticated = false;
    applyToRef.value = null;
    applyResolvedRef.value = false;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    // Assert on the anchor element, not just text: the apply NuxtLink must be
    // removed by v-if, not rendered as a hrefless anchor.
    const applyAnchor = wrapper
      .findAll('a')
      .find((a) => a.text().includes('layout.apply_for_account'));
    expect(applyAnchor).toBeUndefined();
  });

  it('(c2) apply anchor is absent when authenticated, regardless of useCmsPageLink value', () => {
    authStoreState.isAuthenticated = true;
    authStoreState.displayName = 'Ada';
    applyToRef.value = '/se/sv/ansok-om-konto';
    applyResolvedRef.value = true;
    const wrapper = shallowMountComponent(LayoutHeaderTopbar);
    // The apply link is gated by !authStore.isAuthenticated
    const applyText = wrapper.text();
    expect(applyText).not.toContain('layout.apply_for_account');
  });
});
