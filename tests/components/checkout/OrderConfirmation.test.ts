import { describe, it, expect, beforeEach, vi } from 'vitest';
import { nextTick } from 'vue';
import type { AuthUser } from '@geins/types';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { mountComponent } from '../../utils/component';
import OrderConfirmation from '../../../app/components/checkout/OrderConfirmation.vue';
import { useAuthStore } from '../../../app/stores/auth';
import { useAppStore } from '../../../app/stores/app';
import {
  PLACED_ORDERS_KEY,
  type PlacedOrders,
} from '../../../app/utils/sales-rep-placed-order';

// Shows the named values, so a test can see which names a text was given.
vi.mock('vue-i18n', async () => {
  const { ref } = await import('vue');
  return {
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}(${Object.values(params).join(',')})` : key,
      locale: ref('en'),
    }),
  };
});

const PUBLIC_ID = '8dd16643-aaaa-bbbb-cccc-000000000000';

const SIGNED_IN: AuthUser = { userId: '1', username: 'buyer@example.com' };

function mountConfirmation(props: Record<string, unknown> = {}) {
  return mountComponent(OrderConfirmation, { props });
}

/**
 * The confirmation's own top part. The order itself (rows, amounts, addresses)
 * renders below it with the portal order page's components.
 */
describe('OrderConfirmation', () => {
  beforeEach(() => {
    // Sign out: the Pinia store is shared across this file's tests.
    useAuthStore().user = null;
    useAuthStore().salesRep = null;
    useAppStore().salesRepSwitchOpen = false;
    sessionStorage.clear();
  });

  it('renders the order-confirmed heading', () => {
    const wrapper = mountConfirmation();
    expect(wrapper.text()).toContain('order_confirmation.thank_you');
    expect(wrapper.text()).toContain(
      'order_confirmation.confirmation_subtitle',
    );
  });

  it('renders the check icon using the theme primary token', () => {
    const icon = mountConfirmation().find('[data-testid="confirm-icon"]');
    expect(icon.exists()).toBe(true);
    expect(icon.classes().join(' ')).toContain('text-primary');
  });

  it('shows the order number it is given', () => {
    const badge = mountConfirmation({ orderNumber: '1433' }).find(
      '[data-testid="order-number"]',
    );
    expect(badge.text()).toContain('1433');
  });

  it('shows no order number badge without one', () => {
    expect(
      mountConfirmation().find('[data-testid="order-number"]').exists(),
    ).toBe(false);
  });

  it('shows no portal button to a signed-out buyer', () => {
    expect(
      mountConfirmation({ publicOrderId: PUBLIC_ID })
        .find('[data-testid="view-order-cta"]')
        .exists(),
    ).toBe(false);
  });

  it('shows the portal button to a signed-in buyer', () => {
    useAuthStore().user = SIGNED_IN;
    expect(
      mountConfirmation({ publicOrderId: PUBLIC_ID })
        .find('[data-testid="view-order-cta"]')
        .exists(),
    ).toBe(true);
  });

  it("links to the order's own page, waiting for it", () => {
    useAuthStore().user = SIGNED_IN;
    const cta = mountConfirmation({ publicOrderId: PUBLIC_ID }).find(
      '[data-testid="view-order-cta"]',
    );
    expect(cta.attributes('href')).toBe(
      `/se/en/portal/orders/${PUBLIC_ID}?awaiting=${PUBLIC_ID}`,
    );
  });

  it('links to the order list when there is no order id at all', () => {
    useAuthStore().user = SIGNED_IN;
    const cta = mountConfirmation().find('[data-testid="view-order-cta"]');
    expect(cta.attributes('href')).toBe('/se/en/portal/orders');
  });

  it('renders the back-to-store link below the card', () => {
    const back = mountConfirmation().find('[data-testid="back-to-store"]');
    expect(back.attributes('href')).toBe('/se/en/');
  });

  it('never shows the legacy "order not found" text', () => {
    expect(mountConfirmation().text()).not.toContain(
      'order_confirmation.order_not_found',
    );
  });

  describe('a rep in a customer session', () => {
    function rep(
      sessionCompany: SalesRepProfile['sessionCompany'],
    ): SalesRepProfile {
      return {
        id: 'rep-2',
        name: 'Rita Rep',
        email: 'rita@agent.example',
        organization: { id: 'org-2', name: 'Test Agent AB', type: 'AGENT' },
        buysForOwnCompany: false,
        sessionCompany,
      };
    }
    const ACME = { id: 'c1', name: 'Acme AB', customerNumber: '888888' };

    function signInRep(salesRep: SalesRepProfile): void {
      useAuthStore().user = { userId: '', username: 'rita@agent.example' };
      useAuthStore().salesRep = salesRep;
    }

    function saved(orders: PlacedOrders): void {
      sessionStorage.setItem(PLACED_ORDERS_KEY, JSON.stringify(orders));
    }

    /** Mounted, with the saved order read after mount. */
    async function mountedForRep(props: Record<string, unknown> = {}) {
      const wrapper = mountConfirmation({
        publicOrderId: PUBLIC_ID,
        orderNumber: '1433',
        ...props,
      });
      await nextTick();
      return wrapper;
    }

    const placedBy = (wrapper: ReturnType<typeof mountConfirmation>) =>
      wrapper.find('[data-testid="confirmation-sales-rep-placed-by"]');

    it('says who placed it for whom, and that the contact got the confirmation', async () => {
      signInRep(rep(ACME));
      saved({ [PUBLIC_ID]: { customer: 'Acme AB', contact: 'Bo Ek' } });

      const wrapper = await mountedForRep();

      expect(placedBy(wrapper).text()).toContain(
        'sales_rep.confirmation.placed_by(Rita Rep,Test Agent AB,Acme AB)',
      );
      expect(placedBy(wrapper).text()).toContain(
        'sales_rep.confirmation.sent_to_contact(Bo Ek)',
      );
      expect(placedBy(wrapper).text()).not.toContain(
        'sales_rep.confirmation.sent_to_you',
      );
    });

    it('says the rep got the confirmation when there was no contact', async () => {
      signInRep(rep(ACME));
      saved({ [PUBLIC_ID]: { customer: 'Acme AB', contact: null } });

      const wrapper = await mountedForRep();

      expect(placedBy(wrapper).text()).toContain(
        'sales_rep.confirmation.sent_to_you',
      );
      expect(placedBy(wrapper).text()).not.toContain(
        'sales_rep.confirmation.sent_to_contact',
      );
    });

    it('sits under the subtitle and above the order number', async () => {
      signInRep(rep(ACME));
      const html = (await mountedForRep()).html();
      expect(
        html.indexOf('order_confirmation.confirmation_subtitle'),
      ).toBeLessThan(html.indexOf('confirmation-sales-rep-placed-by'));
      expect(html.indexOf('confirmation-sales-rep-placed-by')).toBeLessThan(
        html.indexOf('data-testid="order-number"'),
      );
    });

    it('names the customer the order was saved for, not the current one', async () => {
      signInRep(rep({ id: 'c2', name: 'Other AB', customerNumber: null }));
      saved({ [PUBLIC_ID]: { customer: 'Acme AB', contact: null } });

      const wrapper = await mountedForRep();

      expect(placedBy(wrapper).text()).toContain(
        'sales_rep.confirmation.placed_by(Rita Rep,Test Agent AB,Acme AB)',
      );
      // The button goes on in the session there is now.
      expect(
        wrapper.find('[data-testid="confirmation-continue-for"]').text(),
      ).toBe('sales_rep.confirmation.continue_for(Other AB)');
    });

    it('names the session company and says nothing of the recipient for an order saved elsewhere', async () => {
      signInRep(rep(ACME));
      saved({ 'another-order': { customer: 'Other AB', contact: 'Bo Ek' } });

      const wrapper = await mountedForRep();

      expect(placedBy(wrapper).text()).toBe(
        'sales_rep.confirmation.placed_by(Rita Rep,Test Agent AB,Acme AB)',
      );
    });

    it('reads the saved order only after mount, so the server render matches', () => {
      signInRep(rep(ACME));
      saved({ [PUBLIC_ID]: { customer: 'Acme AB', contact: 'Bo Ek' } });

      const wrapper = mountConfirmation({ publicOrderId: PUBLIC_ID });

      expect(placedBy(wrapper).text()).toBe(
        'sales_rep.confirmation.placed_by(Rita Rep,Test Agent AB,Acme AB)',
      );
    });

    it('offers to continue for the customer and to switch company, instead of back to store', async () => {
      signInRep(rep(ACME));

      const wrapper = await mountedForRep();

      expect(wrapper.find('[data-testid="back-to-store"]').exists()).toBe(
        false,
      );
      const go = wrapper.find('[data-testid="confirmation-continue-for"]');
      expect(go.text()).toBe('sales_rep.confirmation.continue_for(Acme AB)');
      expect(go.attributes('href')).toBe('/se/en/');
      expect(wrapper.find('[data-testid="view-order-cta"]').exists()).toBe(
        true,
      );
    });

    it("opens the banner's Switch company panel", async () => {
      signInRep(rep(ACME));

      const wrapper = await mountedForRep();
      const button = wrapper.find(
        '[data-testid="confirmation-switch-company"]',
      );
      expect(button.text()).toBe('sales_rep.banner.switch');
      await button.trigger('click');

      expect(useAppStore().salesRepSwitchOpen).toBe(true);
    });

    it('shows the page as today on the hosted-checkout return', async () => {
      signInRep(rep(ACME));

      const wrapper = await mountedForRep({
        publicOrderId: '',
        orderNumber: '',
      });

      expect(placedBy(wrapper).exists()).toBe(false);
      expect(wrapper.find('[data-testid="back-to-store"]').exists()).toBe(true);
      expect(
        wrapper.find('[data-testid="confirmation-switch-company"]').exists(),
      ).toBe(false);
    });

    it('shows the page as today to a rep at its own company', async () => {
      signInRep({ ...rep(null), buysForOwnCompany: true });
      saved({ [PUBLIC_ID]: { customer: 'Acme AB', contact: null } });

      const wrapper = await mountedForRep();

      expect(placedBy(wrapper).exists()).toBe(false);
      expect(wrapper.find('[data-testid="back-to-store"]').exists()).toBe(true);
      expect(
        wrapper.find('[data-testid="confirmation-continue-for"]').exists(),
      ).toBe(false);
    });

    it('shows the page as today to a buyer and to login-as, which have no rep', async () => {
      useAuthStore().user = SIGNED_IN;
      saved({ [PUBLIC_ID]: { customer: 'Acme AB', contact: null } });

      const wrapper = await mountedForRep();

      expect(placedBy(wrapper).exists()).toBe(false);
      expect(wrapper.find('[data-testid="back-to-store"]').exists()).toBe(true);
      expect(
        wrapper.find('[data-testid="confirmation-switch-company"]').exists(),
      ).toBe(false);
    });
  });
});
