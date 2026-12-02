import { describe, it, expect, vi, beforeEach } from 'vitest';
import { reactive } from 'vue';
import type { IdentityNow } from '#shared/types/identity-refusal';
import { mountComponent } from '../../utils/component';
import AuthIdentityChangedDialog from '../../../app/components/auth/AuthIdentityChangedDialog.vue';

const store = reactive({
  now: null as IdentityNow | null,
  proceed: vi.fn(),
});
vi.mock('../../../app/stores/identity-change', () => ({
  useIdentityChangeStore: () => store,
}));

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' | ')}` : key,
  }),
}));

const contentProps: Record<string, unknown>[] = [];
const stubs = {
  Dialog: { template: '<div v-if="open"><slot /></div>', props: ['open'] },
  DialogContent: {
    props: ['showCloseButton'],
    emits: ['escapeKeyDown', 'pointerDownOutside', 'interactOutside'],
    setup(props: Record<string, unknown>) {
      contentProps.push(props);
    },
    template: '<div data-testid="content"><slot /></div>',
  },
  DialogHeader: { template: '<div><slot /></div>' },
  DialogTitle: { template: '<h2><slot /></h2>' },
  DialogFooter: { template: '<div><slot /></div>' },
  Button: {
    emits: ['click'],
    template: '<button @click="$emit(\'click\')"><slot /></button>',
  },
};

function mounted(now: IdentityNow | null) {
  store.now = now;
  return mountComponent(AuthIdentityChangedDialog, { global: { stubs } });
}

beforeEach(() => {
  store.proceed.mockReset();
  contentProps.length = 0;
});

describe('AuthIdentityChangedDialog', () => {
  it('is closed until the identity changed', () => {
    expect(mounted(null).find('h2').exists()).toBe(false);
  });

  it.each([
    [
      { kind: 'customer', companyId: '4', name: 'Example Industri AB' },
      'identity_change.customer Example Industri AB',
      'identity_change.continue_for Example Industri AB',
    ],
    [
      { kind: 'buyer', name: 'b@example.com' },
      'identity_change.signed_in_as b@example.com',
      'identity_change.continue_as b@example.com',
    ],
    [
      { kind: 'rep', name: 'rep@example.com' },
      'identity_change.signed_in_as rep@example.com',
      'identity_change.continue_as rep@example.com',
    ],
    [
      { kind: 'customer', companyId: '4', name: '' },
      'identity_change.customer_unnamed',
      'identity_change.continue',
    ],
    [
      { kind: 'buyer', name: '' },
      'identity_change.signed_in_unnamed',
      'identity_change.continue',
    ],
  ] as const)('says who is signed in now: %j', (now, text, button) => {
    const wrapper = mounted(now);

    expect(wrapper.find('h2').text()).toBe(text);
    expect(wrapper.find('button').text()).toBe(button);
  });

  it('never opens for a sign-out: that page reloads instead', () => {
    expect(mounted({ kind: 'signed-out' }).find('h2').exists()).toBe(false);
  });

  it('cannot be dismissed: no close button, no Escape, no click outside', () => {
    const wrapper = mounted({ kind: 'buyer', name: 'b@example.com' });
    const content = wrapper.findComponent(stubs.DialogContent);

    expect(contentProps[0]?.showCloseButton).toBe(false);
    for (const name of [
      'escapeKeyDown',
      'pointerDownOutside',
      'interactOutside',
    ]) {
      const event = { preventDefault: vi.fn() };
      content.vm.$emit(name, event);
      expect(event.preventDefault, name).toHaveBeenCalled();
    }
    expect(wrapper.findAll('button')).toHaveLength(1);
  });

  it('continues through the store', async () => {
    const wrapper = mounted({ kind: 'buyer', name: 'b@example.com' });

    await wrapper.find('button').trigger('click');

    expect(store.proceed).toHaveBeenCalledOnce();
  });
});
