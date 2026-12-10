<script setup lang="ts">
import { AlertCircle, LogIn, Loader2, ShoppingCart } from 'lucide-vue-next';
import { Button } from '~/components/ui/button';
import { useAuthStore } from '~/stores/auth';
import type { StockBlock } from '~/utils/stock-in-cart';

/**
 * What the buyer does with the configuration: sign in to see what it costs, or
 * put it in the cart, which commits it and adds the committed line. While a
 * configured cart line is being edited the same press updates that line, and
 * the buyer can also go back to the line's own choices or leave it as it was.
 * A quotation draft line is edited the same way, and the press updates the
 * draft. Without order placement there is no cart add, as on the ordinary
 * product page; an edit still updates its line.
 */
const {
  canCommit,
  busy,
  incomplete,
  error = null,
  editing = false,
  quoteEditing = false,
  stockBlock = null,
} = defineProps<{
  canCommit: boolean;
  busy: boolean;
  /** The provider says required choices are still missing. */
  incomplete: boolean;
  /** Why the action cannot be taken, when it is not the missing choices. */
  error?: string | null;
  /** A configured cart line is being edited: the action updates it. */
  editing?: boolean;
  /** A configured quotation draft line is being edited: the action updates it. */
  quoteEditing?: boolean;
  /** The stock stops the action, as on the ordinary product page. */
  stockBlock?: StockBlock | null;
}>();

const emit = defineEmits<{ submit: []; revert: []; cancel: [] }>();

const { t } = useI18n();
const { showPrice, canUnlockByAuth } = usePriceVisibility();
const auth = useAuthStore();
const { canAccess } = useFeatureAccess();
const showsCommit = computed(
  () => editing || quoteEditing || canAccess('orderPlacement'),
);
</script>

<template>
  <div class="px-4 py-3 not-has-[>:not(:empty)]:hidden">
    <!-- Hidden when no child shows anything, so a buyer with neither a cart
         add nor a quote menu gets no empty band, as on the product page. -->
    <Button
      v-if="!showPrice && canUnlockByAuth"
      class="w-full"
      size="lg"
      variant="outline"
      data-testid="configurator-signin"
      @click="auth.openSheet('login')"
    >
      <LogIn class="size-4" />
      {{ t('product.login_for_prices') }}
    </Button>

    <!-- Never dead without a reason: the label says required choices remain,
         and the page lists which. Not `disabled`: that lets a press fall
         through, and the press that blurs a typed field lands while the
         field's batch runs. The page decides what a press does. -->
    <template v-else-if="showsCommit">
      <Button
        class="w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        size="lg"
        variant="purchase"
        :aria-disabled="!canCommit"
        :aria-busy="busy"
        data-testid="configurator-commit"
        @click="emit('submit')"
      >
        <Loader2 v-if="busy" class="size-4 animate-spin" />
        <ShoppingCart
          v-else
          class="size-4"
          data-testid="configurator-cart-icon"
        />
        {{
          t(
            stockBlock === 'out_of_stock'
              ? 'product.out_of_stock'
              : stockBlock === 'max_in_cart'
                ? 'product.max_in_cart'
                : incomplete
                  ? 'configurator.commit_incomplete'
                  : quoteEditing
                    ? 'configurator.quote.update'
                    : editing
                      ? 'configurator.edit.update'
                      : 'product.add_to_cart',
          )
        }}
      </Button>
      <p
        v-if="stockBlock === 'max_in_cart'"
        class="text-muted-foreground mt-2 text-xs"
        data-testid="configurator-max-quantity-info"
      >
        {{ t('product.max_quantity_info') }}
      </p>
    </template>

    <!-- The quote menu, only where the press adds a new line. -->
    <div
      v-if="(showPrice || !canUnlockByAuth) && !editing && !quoteEditing"
      class="mt-2 empty:hidden"
    >
      <slot name="quote" />
    </div>

    <div v-if="editing || quoteEditing" class="mt-2 flex gap-2">
      <Button
        variant="outline"
        class="flex-1"
        :disabled="busy"
        data-testid="configurator-edit-revert"
        @click="emit('revert')"
      >
        {{ t('configurator.edit.revert') }}
      </Button>
      <Button
        variant="ghost"
        class="flex-1"
        :disabled="busy"
        data-testid="configurator-edit-cancel"
        @click="emit('cancel')"
      >
        {{ t('configurator.edit.cancel') }}
      </Button>
    </div>

    <p
      v-if="error"
      class="text-danger mt-2 flex items-start gap-2 text-sm"
      data-testid="configurator-action-error"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0" />
      {{ error }}
    </p>
  </div>
</template>
