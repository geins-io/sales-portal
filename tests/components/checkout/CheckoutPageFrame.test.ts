import { describe, it, expect } from 'vitest';
import { h, type VNode } from 'vue';
import { mountComponent } from '../../utils/component';
import CheckoutPageFrame from '../../../app/components/checkout/CheckoutPageFrame.vue';

type FrameProps = {
  title: string;
  titleTestid: string;
  backTo?: string;
  backLabel?: string;
  backTestid?: string;
  loading?: boolean;
};

const SLOTS = {
  notices: () => h('div', { 'data-testid': 'notice' }, 'Notice'),
  default: () => h('div', { 'data-testid': 'main' }, 'Main'),
  summary: () => h('div', { 'data-testid': 'summary' }, 'Summary'),
};

const mountFrame = (
  props: Partial<FrameProps> = {},
  slots: Record<string, () => VNode> = SLOTS,
) =>
  mountComponent(CheckoutPageFrame, {
    props: { title: 'Checkout', titleTestid: 'page-title', ...props },
    attrs: { 'data-testid': 'page' },
    slots,
  });

/** The test ids of the content column's children, in order. */
const order = (wrapper: ReturnType<typeof mountFrame>) =>
  Array.from(
    wrapper
      .find('[data-testid="page"]')
      .element.querySelectorAll('[data-testid]'),
  ).map((el) => el.getAttribute('data-testid'));

describe('CheckoutPageFrame', () => {
  it('puts the page test id on the content column, inside the page background', () => {
    const wrapper = mountFrame();

    expect(wrapper.attributes('data-testid')).toBeUndefined();
    expect(wrapper.classes()).toContain('bg-neutral-50');
    const column = wrapper.find('[data-testid="page"]');
    expect(column.classes()).toContain('content-column');
    expect(column.element.parentElement).toBe(wrapper.element);
  });

  it('has no back link unless it is given where to go', () => {
    const wrapper = mountFrame();

    expect(wrapper.find('a').exists()).toBe(false);
  });

  it('links back with the label and test id it is given', () => {
    const wrapper = mountFrame({
      backTo: '/se/sv/portal/quotations/q-1',
      backLabel: 'Back to the quotation',
      backTestid: 'page-back',
    });

    const back = wrapper.find('[data-testid="page-back"]');
    expect(back.attributes('href')).toBe('/se/sv/portal/quotations/q-1');
    expect(back.text()).toBe('Back to the quotation');
  });

  it('shows the back link, the notices, the heading, then the main and summary columns', () => {
    const wrapper = mountFrame({ backTo: '/x', backTestid: 'page-back' });

    expect(order(wrapper)).toEqual([
      'page-back',
      'notice',
      'page-title',
      'main',
      'summary',
    ]);
    expect(wrapper.find('[data-testid="page-title"]').text()).toBe('Checkout');
    expect(wrapper.find('h1').attributes('data-testid')).toBe('page-title');
  });

  it('puts the summary in its own column beside the main column', () => {
    const wrapper = mountFrame();

    const main = wrapper.find('[data-testid="main"]').element.parentElement!;
    const summary = wrapper.find('[data-testid="summary"]').element
      .parentElement!;
    expect(main).not.toBe(summary);
    expect(main.parentElement).toBe(summary.parentElement);
    expect(summary.className).toContain('lg:w-80');
  });

  it('shows a spinner under the heading instead of the columns while loading', () => {
    const wrapper = mountFrame({ loading: true });

    expect(order(wrapper)).toEqual([
      'notice',
      'page-title',
      'checkout-loading',
    ]);
  });

  it('shows only what the page puts in place of the notices, heading and columns', () => {
    const wrapper = mountFrame(
      { backTo: '/x', backTestid: 'page-back' },
      { ...SLOTS, body: () => h('div', { 'data-testid': 'empty' }, 'Empty') },
    );

    expect(order(wrapper)).toEqual(['page-back', 'empty']);
  });
});
