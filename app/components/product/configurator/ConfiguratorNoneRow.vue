<script setup lang="ts">
import { NONE_ROW_VALUE } from '~/utils/configurator-form';
import { RadioGroupItem } from '~/components/ui/radio-group';

/**
 * "Nothing chosen", first in an optional single-choice group, as the
 * prototype's option layouts. It is the portal's row, not the provider's: the
 * document carries no such option, and choosing it deselects the one that is
 * chosen.
 *
 * Its `RadioGroupItem` belongs to the group's `RadioGroup`, which emits for it.
 * No image box, even where the other rows carry one, no article number and no
 * price. Chosen, it keeps the neutral colour: the selected colour marks a real
 * option only.
 */
const { selected, disabled = false } = defineProps<{
  selected: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{ pick: [] }>();

const { t } = useI18n();

function onRow() {
  if (disabled) return;
  emit('pick');
}
</script>

<template>
  <div
    data-testid="configurator-option-none"
    :data-selected="selected"
    class="p-3 transition-colors"
    :class="disabled ? 'opacity-50' : 'hover:bg-muted cursor-pointer'"
    @click="onRow"
  >
    <div class="flex items-center gap-3">
      <RadioGroupItem
        :value="NONE_ROW_VALUE"
        :disabled="disabled"
        class="cursor-pointer disabled:cursor-default"
        @click.stop
      />
      <p class="min-w-0 flex-1 text-sm font-medium">
        {{ t('configurator.none_option') }}
      </p>
    </div>
  </div>
</template>
