<script setup lang="ts">
import type {
  ConfigurationChange,
  ConfigurationOption,
} from '#shared/types/configurator';
import { ChevronRight, Lock } from 'lucide-vue-next';
import {
  optionBlockReason,
  optionImage,
  quantityStepperMin,
  showsQuantityStepper,
} from '~/utils/configurator-form';
import { isOptionReadOnly } from '#shared/utils/configurator-choice';

/**
 * The one row a long single-choice group shows in place of its rows: what to
 * choose while nothing is, or the chosen row once something is. The whole row
 * opens the group's full list. A group the buyer may skip has "nothing chosen"
 * chosen rather than nothing, so it reads that, as the none row does: no image
 * box, no article number, no price.
 *
 * A group with nothing to choose says so in place of the prompt, and still
 * opens: the buyer sees what the earlier choices ruled out.
 *
 * It stays openable while a batch is in flight: opening a list sends nothing,
 * and the rows in it carry the form's lock.
 *
 * A chosen row whose quantity the group lets the buyer edit carries the same
 * stepper as an option row. The row is therefore not one button: the open
 * button holds the text and stretches over the row, and the stepper sits above
 * it, so a click on − or + changes the quantity and opens nothing.
 */
const {
  chosen,
  none = false,
  count,
  quantityEditable = false,
  imageColumn,
  disabled = false,
  unavailable = false,
  nothingToChoose = false,
} = defineProps<{
  chosen: ConfigurationOption | undefined;
  /** The group offers "nothing chosen", which stands in when nothing is. */
  none?: boolean;
  /** Every row of the group, for the line under the prompt. */
  count: number;
  /** The group's: the chosen row's quantity can be edited. */
  quantityEditable?: boolean;
  /** The group's: the chosen option's image or a placeholder, or no box. */
  imageColumn: boolean;
  /** The form's lock, which keeps a batch in flight out of the reason. */
  disabled?: boolean;
  /** The group is unavailable, so a chosen row is too. */
  unavailable?: boolean;
  /** Said in place of the prompt while nothing is chosen. */
  nothingToChoose?: boolean;
}>();

const emit = defineEmits<{ open: []; change: [ConfigurationChange] }>();

const { t } = useI18n();

const readOnly = computed(() => !!chosen && isOptionReadOnly(chosen));

const showsNothing = computed(() => !chosen && nothingToChoose);

const showsNone = computed(() => !chosen && !nothingToChoose && none);

const steppable = computed(
  () => !!chosen && showsQuantityStepper(chosen, quantityEditable),
);

const stepperLocked = computed(
  () => disabled || readOnly.value || !chosen?.available || unavailable,
);

/** Only the stepper sends a quantity (see `ConfiguratorOptionRow`). */
function onQuantity(quantity: number) {
  if (!chosen) return;
  emit('change', {
    type: 'option',
    optionId: chosen.id,
    instanceId: chosen.instanceId,
    selected: true,
    quantity,
    lock: 'none',
  });
}

const block = computed(() =>
  chosen ? optionBlockReason(chosen, disabled, unavailable) : undefined,
);

const reason = computed(() => {
  if (!block.value) return undefined;
  if (block.value.kind === 'message') return block.value.message.text;
  return block.value.kind === 'read_only'
    ? t('configurator.read_only')
    : t('configurator.unavailable');
});
</script>

<template>
  <div
    data-testid="configurator-group-chooser"
    :data-option-id="chosen?.id"
    :data-selected="!!chosen"
    :data-none="showsNone"
    class="hover:bg-muted @container/option relative w-full cursor-pointer p-3 text-left transition-colors"
    @click="emit('open')"
  >
    <ConfiguratorOptionBody>
      <template v-if="imageColumn && !showsNone" #lead>
        <ConfiguratorOptionImage
          :file-name="chosen ? optionImage(chosen)?.fileName : undefined"
          :url="chosen ? optionImage(chosen)?.url : null"
          :alt="chosen?.name ?? ''"
        />
      </template>
      <button
        type="button"
        class="focus-visible:after:ring-ring block w-full min-w-0 cursor-pointer text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2"
      >
        <span
          data-testid="configurator-chooser-name"
          class="flex min-w-0 items-start gap-1.5 text-sm font-medium wrap-anywhere"
        >
          {{
            chosen
              ? chosen.name
              : showsNothing
                ? t('configurator.nothing_to_choose')
                : showsNone
                  ? t('configurator.none_option')
                  : t('configurator.choose')
          }}
          <Lock
            v-if="readOnly"
            data-testid="configurator-chooser-lock"
            class="text-muted-foreground mt-1 size-3 shrink-0"
            :aria-label="t('configurator.read_only')"
          />
        </span>
        <span
          v-if="!showsNone && !showsNothing"
          class="text-muted-foreground block text-xs"
        >
          {{
            chosen
              ? chosen.articleNumber
              : t('configurator.option_count', { count })
          }}
        </span>
        <span
          v-if="reason"
          data-testid="configurator-chooser-reason"
          class="block text-xs"
          :class="
            chosen?.available && !unavailable
              ? 'text-muted-foreground'
              : 'text-danger'
          "
        >
          {{ reason }}
        </span>
      </button>
      <template #stepper="{ cell }">
        <QuantityStepper
          v-if="chosen && steppable"
          data-testid="configurator-option-quantity"
          :model-value="chosen.quantity"
          :min="quantityStepperMin(chosen)"
          :max="chosen.maxQuantity"
          :disabled="stepperLocked"
          :aria-label="t('configurator.quantity')"
          size="compact"
          class="relative z-10"
          :class="cell"
          @click.stop
          @update:model-value="onQuantity"
        />
      </template>
      <template #price="{ cell }">
        <ConfiguratorOptionPrice v-if="chosen" :option="chosen" :class="cell" />
      </template>
      <!-- What the arrow does, in a word; none when the list only shows what
           the earlier choices ruled out. A narrow row gives it up for the
           name and the price. -->
      <template #action="{ cell }">
        <span class="flex items-center gap-0.5" :class="cell">
          <span
            v-if="!showsNothing"
            data-testid="configurator-chooser-action"
            class="text-muted-foreground hidden text-xs @sm/option:inline"
          >
            {{
              chosen || showsNone
                ? t('configurator.change_choice')
                : t('configurator.choose')
            }}
          </span>
          <ChevronRight class="text-muted-foreground size-5 shrink-0" />
        </span>
      </template>
    </ConfiguratorOptionBody>
  </div>
</template>
