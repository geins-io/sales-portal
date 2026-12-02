import { defineStore } from 'pinia';
import type { IdentityNow } from '#shared/types/identity-refusal';
import { ANONYMOUS_PAGE_IDENTITY } from '#shared/utils/page-identity';
import { useAuthStore } from '~/stores/auth';
import { continueTarget, identityChangeAction } from '~/utils/identity-change';

/**
 * Another tab changed who is signed in: the page's one reaction, and the
 * blocking dialog that names who is signed in now.
 */
export const useIdentityChangeStore = defineStore('identity-change', () => {
  /** Who is signed in now; the dialog is open while it is set. */
  const now = ref<IdentityNow | null>(null);
  /** A reload has started; the page reacts to nothing more. */
  const left = ref(false);
  /**
   * The page came back through Back or Forward. Page state: whichever check
   * answers next reads it, the history hook's own or any other.
   */
  const fromHistory = ref(false);

  const renderedAnon = () =>
    useAuthStore().pageIdentity === ANONYMOUS_PAGE_IDENTITY;

  /** Whether the page left: the dialog stays, a reload leaves. */
  function react(next: IdentityNow): boolean {
    const action = identityChangeAction({
      left: left.value,
      renderedAnon: renderedAnon(),
      fromHistory: fromHistory.value,
      signedOut: next.kind === 'signed-out',
    });
    if (action === 'ignore') return false;
    if (action === 'dialog') {
      now.value = next;
      return false;
    }
    left.value = true;
    window.location.reload();
    return true;
  }

  /** A page restored from history may react again: its reload never finished. */
  function markFromHistory(): void {
    fromHistory.value = true;
    left.value = false;
  }

  /** The page holds the browser's identity again: an open dialog closes. */
  function unchanged(): void {
    fromHistory.value = false;
    now.value = null;
  }

  function proceed(): void {
    if (!now.value) return;
    const target = continueTarget({
      renderedAnon: renderedAnon(),
      currentPath: window.location.pathname,
    });
    if ('reload' in target) window.location.reload();
    else window.location.assign(target.assign);
  }

  return {
    now,
    left,
    fromHistory,
    react,
    markFromHistory,
    unchanged,
    proceed,
  };
});
