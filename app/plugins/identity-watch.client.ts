import type { Pinia } from 'pinia';
import { useBroadcastChannel, useDocumentVisibility } from '@vueuse/core';
import { useAuthStore } from '~/stores/auth';
import { useIdentityChangeStore } from '~/stores/identity-change';
import {
  createIdentityWatch,
  type IdentityCheck,
} from '~/utils/identity-watch';

/** A changed identity answers 409; the fetch watcher has reacted to it. */
async function checkIdentity(): Promise<IdentityCheck> {
  try {
    await $fetch('/api/auth/identity');
    return 'unchanged';
  } catch (error) {
    return Reflect.get(Object(error), 'statusCode') === 409
      ? 'changed'
      : 'failed';
  }
}

// Tells this page, without a click, when another tab signed in, out, or
// switched customer: the server refuses its writes either way.
export default defineNuxtPlugin({
  name: 'identity-watch',
  setup(nuxtApp) {
    const pinia = nuxtApp.$pinia as Pinia;
    const auth = useAuthStore(pinia);
    const change = useIdentityChangeStore(pinia);
    const channel = useBroadcastChannel<
      { identity: string },
      { identity: string }
    >({ name: 'portal-identity' });

    const identity = createIdentityWatch({
      pageIdentity: () => auth.pageIdentity,
      check: checkIdentity,
      markFromHistory: () => change.markFromHistory(),
      unchanged: () => change.unchanged(),
      done: () => change.left,
      dialogOpen: () => change.now !== null,
      post: (message) => {
        if (channel.isSupported.value) channel.post(message);
      },
      now: () => Date.now(),
    });

    watch(channel.data, (message) => void identity.message(message));
    watch(useDocumentVisibility(), (state) => {
      if (state === 'visible') void identity.visible();
    });
    // Register and sign-out change it in place.
    watch(
      () => auth.pageIdentity,
      () => identity.announce(),
    );
    window.addEventListener('pageshow', (event) => {
      void identity.pageShow(event.persisted);
    });
    nuxtApp.hook('app:mounted', () => {
      identity.announce();
      const [navigation] = performance.getEntriesByType('navigation') as
        PerformanceNavigationTiming[] | [];
      void identity.boot(navigation?.type);
    });
  },
});
