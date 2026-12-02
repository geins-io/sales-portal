<script setup lang="ts">
import { Button } from '~/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog';
import { useIdentityChangeStore } from '~/stores/identity-change';

const { t } = useI18n();
const store = useIdentityChangeStore();

/** The new identity's name, never the previous one's. */
const texts = computed(() => {
  const now = store.now;
  if (!now) return null;
  if (now.kind === 'signed-out') {
    return {
      title: t('identity_change.signed_out'),
      button: t('identity_change.sign_in'),
    };
  }
  if (now.kind === 'customer') {
    return now.name
      ? {
          title: t('identity_change.customer', { name: now.name }),
          button: t('identity_change.continue_for', { name: now.name }),
        }
      : {
          title: t('identity_change.customer_unnamed'),
          button: t('identity_change.continue'),
        };
  }
  return now.name
    ? {
        title: t('identity_change.signed_in_as', { name: now.name }),
        button: t('identity_change.continue_as', { name: now.name }),
      }
    : {
        title: t('identity_change.signed_in_unnamed'),
        button: t('identity_change.continue'),
      };
});

// The page may show the previous identity's prices and cart: it cannot be
// dismissed, only left.
function stay(event: Event) {
  event.preventDefault();
}
</script>

<template>
  <Dialog :open="texts !== null">
    <DialogContent
      :show-close-button="false"
      data-testid="identity-changed"
      @escape-key-down="stay"
      @pointer-down-outside="stay"
      @interact-outside="stay"
    >
      <DialogHeader>
        <DialogTitle>{{ texts?.title }}</DialogTitle>
      </DialogHeader>
      <DialogFooter>
        <Button
          data-testid="identity-changed-continue"
          @click="store.proceed()"
        >
          {{ texts?.button }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
