<script setup lang="ts">
import { LoaderCircle } from 'lucide-vue-next';
import { Badge } from '~/components/ui/badge';

/**
 * "Ditt företag": the company a rep who also buys works at as itself. Not one
 * of its customers, so it has a group of its own above them, and opening it
 * starts no customer session.
 */
defineProps<{
  /** Null while it is being read, or when it could not be. */
  name: string | null;
  /** Working there now: shown, not offered again. */
  current: boolean;
  disabled: boolean;
  opening: boolean;
}>();

defineEmits<{ open: [] }>();

const { t } = useI18n();
</script>

<template>
  <section data-testid="sales-rep-picker-own">
    <h3
      class="text-muted-foreground mb-1 text-xs font-medium tracking-wide uppercase"
    >
      {{ t('sales_rep.picker.your_company') }}
    </h3>
    <ul>
      <li class="border-border/60 border-b">
        <div
          v-if="current"
          class="flex items-center gap-3 px-3 py-2.5"
          data-testid="sales-rep-pick-own"
        >
          <span class="min-w-0 flex-1 truncate font-medium">
            {{ name ?? t('sales_rep.picker.your_company') }}
          </span>
          <Badge variant="success" class="shrink-0">
            {{ t('sales_rep.customers.current') }}
          </Badge>
        </div>
        <button
          v-else
          type="button"
          class="hover:bg-muted focus-visible:ring-ring/50 flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none focus-visible:ring-[3px] disabled:opacity-60"
          :disabled="disabled"
          data-testid="sales-rep-pick-own"
          @click="$emit('open')"
        >
          <span class="min-w-0 flex-1 truncate font-medium">
            {{ name ?? t('sales_rep.picker.your_company') }}
          </span>
          <LoaderCircle
            v-if="opening"
            class="text-muted-foreground size-4 animate-spin"
            aria-hidden="true"
          />
        </button>
      </li>
    </ul>
  </section>
</template>
