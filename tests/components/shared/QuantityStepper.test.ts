import { describe, it, expect } from 'vitest';
import { mountComponent } from '../../utils/component';
import QuantityStepper from '../../../app/components/shared/QuantityStepper.vue';

describe('QuantityStepper', () => {
  it('renders the current quantity value', () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 3 },
    });
    expect(wrapper.find('[data-testid="qty-value"]').text()).toBe('3');
  });

  it('emits updated value when increment is clicked', async () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 2 },
    });
    await wrapper.find('[data-testid="qty-increment"]').trigger('click');
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([3]);
  });

  it('emits updated value when decrement is clicked', async () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 3 },
    });
    await wrapper.find('[data-testid="qty-decrement"]').trigger('click');
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([2]);
  });

  it('does not decrement below default min of 1', async () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 1 },
    });
    const decrementBtn = wrapper.find('[data-testid="qty-decrement"]');
    expect(decrementBtn.attributes('disabled')).toBeDefined();
    await decrementBtn.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeFalsy();
  });

  it('does not decrement below custom min', async () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 5, min: 5 },
    });
    const decrementBtn = wrapper.find('[data-testid="qty-decrement"]');
    expect(decrementBtn.attributes('disabled')).toBeDefined();
    await decrementBtn.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeFalsy();
  });

  it('does not increment above max', async () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 10, max: 10 },
    });
    const incrementBtn = wrapper.find('[data-testid="qty-increment"]');
    expect(incrementBtn.attributes('disabled')).toBeDefined();
    await incrementBtn.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeFalsy();
  });

  it('disables both buttons when disabled prop is true', () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 3, disabled: true },
    });
    expect(
      wrapper.find('[data-testid="qty-decrement"]').attributes('disabled'),
    ).toBeDefined();
    expect(
      wrapper.find('[data-testid="qty-increment"]').attributes('disabled'),
    ).toBeDefined();
  });

  it('enables decrement when value is above min', () => {
    const wrapper = mountComponent(QuantityStepper, {
      props: { modelValue: 2 },
    });
    const decrementBtn = wrapper.find('[data-testid="qty-decrement"]');
    expect(decrementBtn.attributes('disabled')).toBeUndefined();
  });

  describe('size', () => {
    const DEFAULT = ['rounded-md', 'border'];

    it('keeps the default size without a size', () => {
      const wrapper = mountComponent(QuantityStepper, {
        props: { modelValue: 2 },
      });

      expect(wrapper.classes()).toEqual(expect.arrayContaining(DEFAULT));
      for (const button of ['qty-decrement', 'qty-increment']) {
        expect(wrapper.find(`[data-testid="${button}"]`).classes()).toContain(
          'size-8',
        );
      }
    });

    // 26 px, white, a --border line around and between the parts, and a radius
    // of its own that a tenant's radius 0 does not square.
    it('draws the compact size small, white, lined and on a fixed radius', () => {
      const wrapper = mountComponent(QuantityStepper, {
        props: { modelValue: 2, size: 'compact' },
      });

      expect(wrapper.classes()).toEqual(
        expect.arrayContaining([
          'h-6.5',
          'bg-background',
          'border',
          'border-border',
          'divide-x',
          'divide-border',
          'rounded-[4px]',
        ]),
      );
      expect(wrapper.classes()).not.toContain('rounded-md');
      for (const button of ['qty-decrement', 'qty-increment']) {
        const classes = wrapper.find(`[data-testid="${button}"]`).classes();
        expect(classes).toContain('w-6.5');
        expect(classes).not.toContain('size-8');
      }
    });

    it('steps the same at the compact size', async () => {
      const wrapper = mountComponent(QuantityStepper, {
        props: { modelValue: 2, max: 3, size: 'compact' },
      });

      await wrapper.find('[data-testid="qty-increment"]').trigger('click');
      expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([3]);
    });
  });
});
