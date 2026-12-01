import { describe, it, expect } from 'vitest';
import { h, type VNode } from 'vue';
import { FileText } from 'lucide-vue-next';
import { mountComponent } from '../../utils/component';
import CheckoutNotice from '../../../app/components/checkout/CheckoutNotice.vue';

const mountNotice = (
  props: { title: string; body?: string },
  options: {
    attrs?: Record<string, string>;
    slots?: Record<string, () => VNode>;
  } = {},
) =>
  mountComponent(CheckoutNotice, {
    props: { icon: FileText, ...props },
    ...options,
  });

describe('CheckoutNotice', () => {
  it('shows the title, then the body in the lighter readable shade', () => {
    const wrapper = mountNotice({
      title: 'Ordering',
      body: 'Prices are fixed',
    });

    const [title, body] = wrapper.findAll('p');
    expect(title!.text()).toBe('Ordering');
    expect(title!.classes()).toContain('font-semibold');
    expect(body!.text()).toBe('Prices are fixed');
    expect(body!.classes()).toContain('text-foreground/58');
    expect(body!.classes()).not.toContain('text-muted-foreground');
  });

  it('shows the icon it is given in the tile', () => {
    const wrapper = mountNotice({ title: 'Ordering' });

    // Lucide icons render through the global `Icon` stub here.
    expect(wrapper.find('.bg-info [data-name="file-text"]').exists()).toBe(
      true,
    );
  });

  it('has no body line without a body', () => {
    const wrapper = mountNotice({ title: 'Ordering' });

    expect(wrapper.findAll('p')).toHaveLength(1);
  });

  it('shows an extra line after the body', () => {
    const wrapper = mountNotice(
      { title: 'Ordering', body: 'Prices are fixed' },
      {
        slots: { default: () => h('p', { class: 'extra' }, 'For a customer') },
      },
    );

    const lines = wrapper.findAll('p');
    expect(lines).toHaveLength(3);
    expect(lines[2]!.text()).toBe('For a customer');
  });

  it('puts the page test id on the notice itself', () => {
    const wrapper = mountNotice(
      { title: 'Ordering' },
      { attrs: { 'data-testid': 'quote-order-banner' } },
    );

    expect(wrapper.attributes('data-testid')).toBe('quote-order-banner');
    expect(wrapper.classes()).toContain('bg-info/10');
  });
});
