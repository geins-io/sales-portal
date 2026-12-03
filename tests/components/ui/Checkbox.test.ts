import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { Checkbox } from '../../../app/components/ui/checkbox';

// The checkbox sits on white cards and on the grey (`bg-muted`) order summary;
// it needs its own fill and an edge darker than the input border to read on both.
describe('Checkbox', () => {
  it('fills the box with the theme background', () => {
    const box = mount(Checkbox).get('[data-slot="checkbox"]');
    expect(box.classes()).toContain('bg-background');
  });

  it('draws the edge in a darker theme token than the input border', () => {
    const box = mount(Checkbox).get('[data-slot="checkbox"]');
    expect(box.classes()).toContain('border-muted-foreground/80');
    expect(box.classes()).not.toContain('border-input');
  });

  it('keeps the primary fill and border when checked', () => {
    const box = mount(Checkbox, { props: { modelValue: true } }).get(
      '[data-slot="checkbox"]',
    );
    expect(box.attributes('data-state')).toBe('checked');
    expect(box.classes()).toContain('data-[state=checked]:bg-primary');
    expect(box.classes()).toContain('data-[state=checked]:border-primary');
  });
});
