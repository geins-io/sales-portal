import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { IdentityNow } from '#shared/types/identity-refusal';
import { useAuthStore } from '../../app/stores/auth';
import { useIdentityChangeStore } from '../../app/stores/identity-change';
import {
  createIdentityWatch,
  type IdentityCheck,
} from '../../app/utils/identity-watch';

const reload = vi.fn();
const assign = vi.fn();
vi.stubGlobal('window', {
  location: { pathname: '/se/sv/p/kopparror', reload, assign },
});

const SIGNED_IN: IdentityNow = { kind: 'buyer', name: 'b@example.com' };

/**
 * The page's watch wired to the store, with a server whose identity changed
 * or not. A changed answer reaches the store through the fetch watcher, as
 * the 409 of `/api/auth/identity` does in the page.
 */
function page(server: 'changed' | 'unchanged') {
  const store = useIdentityChangeStore();
  const watch = createIdentityWatch({
    pageIdentity: () => useAuthStore().pageIdentity,
    check: async (): Promise<IdentityCheck> => {
      if (server === 'unchanged') return 'unchanged';
      store.react(SIGNED_IN);
      return 'changed';
    },
    markFromHistory: () => store.markFromHistory(),
    unchanged: () => store.unchanged(),
    done: () => store.reacted,
    post: vi.fn(),
    now: () => 0,
  });
  return { store, watch };
}

function renderedAs(identity: string) {
  useAuthStore().pageIdentity = identity;
}

beforeEach(() => {
  setActivePinia(createPinia());
  reload.mockReset();
  assign.mockReset();
});

describe('identity change on a page back from history', () => {
  describe.each([
    [
      'pageshow persisted',
      (w: ReturnType<typeof page>['watch']) => w.pageShow(true),
    ],
    [
      'back_forward boot',
      (w: ReturnType<typeof page>['watch']) => w.boot('back_forward'),
    ],
  ])('%s', (_label, restore) => {
    it('changed, rendered anonymous: reloads the same URL silently, no dialog', async () => {
      renderedAs('anon');
      const { store, watch } = page('changed');

      await restore(watch);

      expect(reload).toHaveBeenCalledOnce();
      expect(store.now).toBeNull();
    });

    it('changed, rendered signed in: the dialog, no reload', async () => {
      renderedAs('p.c');
      const { store, watch } = page('changed');

      await restore(watch);

      expect(reload).not.toHaveBeenCalled();
      expect(store.now).toEqual(SIGNED_IN);
    });

    it('unchanged: nothing', async () => {
      renderedAs('anon');
      const { store, watch } = page('unchanged');

      await restore(watch);

      expect(reload).not.toHaveBeenCalled();
      expect(store.now).toBeNull();
      expect(store.fromHistory).toBe(false);
    });
  });

  it('pageshow and visibility together, changed, rendered anonymous: exactly one silent reload', async () => {
    renderedAs('anon');
    const { store, watch } = page('changed');

    await Promise.all([watch.pageShow(true), watch.visible()]);

    expect(reload).toHaveBeenCalledOnce();
    expect(store.now).toBeNull();
  });

  it('the mark is page state: a refused write after a failed check reloads silently', () => {
    renderedAs('anon');
    const store = useIdentityChangeStore();

    store.markFromHistory();
    store.react(SIGNED_IN);

    expect(reload).toHaveBeenCalledOnce();
    expect(store.now).toBeNull();
  });

  it('an unchanged check clears the mark: a later change opens the dialog', () => {
    renderedAs('anon');
    const store = useIdentityChangeStore();

    store.markFromHistory();
    store.unchanged();
    store.react(SIGNED_IN);

    expect(reload).not.toHaveBeenCalled();
    expect(store.now).toEqual(SIGNED_IN);
  });
});

describe('a page that did not come back from history', () => {
  it('rendered anonymous, opens the dialog: no silent reload', () => {
    renderedAs('anon');
    const store = useIdentityChangeStore();

    store.react(SIGNED_IN);

    expect(reload).not.toHaveBeenCalled();
    expect(store.now).toEqual(SIGNED_IN);
  });
});

describe('a page restored from history again', () => {
  it('keeps an open dialog as it is', () => {
    renderedAs('p.c');
    const store = useIdentityChangeStore();
    store.react(SIGNED_IN);

    store.markFromHistory();
    store.react({ kind: 'signed-out' });

    expect(store.now).toEqual(SIGNED_IN);
  });

  it('may react again once it reloaded and came back', () => {
    renderedAs('anon');
    const store = useIdentityChangeStore();
    store.markFromHistory();
    store.react(SIGNED_IN);

    store.markFromHistory();
    store.react(SIGNED_IN);

    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe('the dialog', () => {
  it('opens once per page life, and stays on the page', () => {
    renderedAs('p.c');
    const store = useIdentityChangeStore();

    expect(store.react(SIGNED_IN)).toBe(false);
    expect(store.react({ kind: 'signed-out' })).toBe(false);

    expect(store.now).toEqual(SIGNED_IN);
  });

  it('answers that the page left when it reloads', () => {
    renderedAs('anon');
    const store = useIdentityChangeStore();
    store.markFromHistory();

    expect(store.react(SIGNED_IN)).toBe(true);
  });

  it('goes nowhere while no dialog is open', () => {
    renderedAs('p.c');

    useIdentityChangeStore().proceed();

    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('continues to the portal start for a page rendered signed in', () => {
    renderedAs('p.c');
    const store = useIdentityChangeStore();
    store.react(SIGNED_IN);

    store.proceed();

    expect(assign).toHaveBeenCalledWith('/se/sv/portal');
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads the same URL for a page rendered anonymous', () => {
    renderedAs('anon');
    const store = useIdentityChangeStore();
    store.react(SIGNED_IN);

    store.proceed();

    expect(reload).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  });
});
