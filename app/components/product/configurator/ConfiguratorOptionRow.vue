<script setup lang="ts">
import type {
  ConfigurationChange,
  ConfigurationOption,
} from '#shared/types/configurator';
import { Lock } from 'lucide-vue-next';
import {
  messagesBesides,
  optionBlockReason,
  optionImage,
  quantityIsFixed,
  quantityStepperMin,
  showsQuantityStepper,
} from '~/utils/configurator-form';
import { isOptionReadOnly } from '#shared/utils/configurator-choice';
import { Checkbox } from '~/components/ui/checkbox';
import { RadioGroupItem } from '~/components/ui/radio-group';

/**
 * One `ConfigurationOption`: the choice, named by the option itself, the
 * catalogue product's image, or a placeholder, when its group has an image
 * column, and whatever the provider said about it.
 *
 * A single-choice row renders a `RadioGroupItem` and does not emit — the
 * `RadioGroup` in the enclosing group owns the selection and emits for it. A
 * multi-choice row owns its own checkbox and emits. The quantity stepper emits
 * either way, because a quantity belongs to the row and not to the group.
 *
 * A click anywhere else on the row does what the control does: the whole row
 * is the target, which is what makes a list of them comfortable to use. The
 * controls stop that click so one press is one change, and they stay the
 * focusable elements, so the keyboard path is unchanged.
 *
 * A settled row is the exception: its group leaves nothing to decide, so the
 * row drops the hover, the pointer and the click, and says it cannot be changed
 * where a chooser row offers its action. The radio stays, checked.
 */
const {
  option,
  single,
  quantityEditable = false,
  imageColumn,
  disabled = false,
  unavailable = false,
  settled = false,
} = defineProps<{
  option: ConfigurationOption;
  single: boolean;
  quantityEditable?: boolean;
  /** The group's: every row has an image box, or none has. */
  imageColumn: boolean;
  /** The parent locks every control while a change batch is in flight. */
  disabled?: boolean;
  /** The group is unavailable, so the row is too, whatever it says itself. */
  unavailable?: boolean;
  /** The group's: there is nothing for the buyer to decide here. */
  settled?: boolean;
}>();

const emit = defineEmits<{ change: [ConfigurationChange] }>();

const { t } = useI18n();

const readOnly = computed(() => isOptionReadOnly(option));

const available = computed(() => option.available && !unavailable);

const blocked = computed(() => disabled || readOnly.value || !available.value);
/** Whether the row answers a pointer: a blocked or settled one does not. */
const pressable = computed(() => !blocked.value && !settled);

const block = computed(() => optionBlockReason(option, disabled, unavailable));
const promoted = computed(() =>
  block.value?.kind === 'message' ? block.value.message : undefined,
);

/** Why the row cannot be used. */
const reason = computed(() => {
  if (!block.value) return undefined;
  if (block.value.kind === 'message') return block.value.message.text;
  return block.value.kind === 'read_only'
    ? t('configurator.read_only')
    : t('configurator.unavailable');
});

/** The reason is shown on the row, so the message it came from is not. */
const messages = computed(() =>
  messagesBesides(option.messages, promoted.value),
);

const image = computed(() => optionImage(option));

/**
 * A quantity the buyer cannot change gets no stepper. Fixed above one, it is
 * still said, beside the name, so the buyer sees how many are included.
 */
const fixedQuantity = computed(() => quantityIsFixed(option));
const steppable = computed(() =>
  showsQuantityStepper(option, quantityEditable),
);
/** Beside the name, not centred on the row, once the controls move under it. */
const indicatorClass = computed(() =>
  steppable.value
    ? '@sm/option:mt-0 @sm/option:self-center mt-0.5 self-start'
    : '',
);
const shownQuantity = computed(
  () =>
    quantityEditable &&
    option.selected &&
    fixedQuantity.value &&
    option.quantity > 1,
);

/**
 * Only the stepper sends a quantity. A pick or a deselect leaves it out and the
 * provider keeps the row's own: sent back, a row's 0 is refused.
 */
function change(selected: boolean, quantity?: number): ConfigurationChange {
  return {
    type: 'option',
    optionId: option.id,
    instanceId: option.instanceId,
    selected,
    ...(quantity !== undefined && { quantity }),
    lock: 'none',
  };
}

function onToggle(checked: boolean | 'indeterminate') {
  emit('change', change(checked === true));
}

function onQuantity(quantity: number) {
  emit('change', change(true, quantity));
}

/**
 * A row of a single-choice group sends the same change its `RadioGroup` would
 * have sent — the group forwards it either way, and only one of the two paths
 * can fire for one click.
 */
function onRow() {
  if (!pressable.value) return;
  emit('change', change(single ? true : !option.selected));
}
</script>

<template>
  <div
    data-testid="configurator-option"
    :data-option-id="option.id"
    :data-selected="option.selected"
    class="@container/option p-3 transition-colors"
    :class="[
      blocked ? 'opacity-50' : '',
      pressable ? 'hover:bg-muted cursor-pointer' : '',
      readOnly || settled ? 'cursor-default' : '',
    ]"
    @click="onRow"
  >
    <!-- One centre line, as the prototype's option layouts: indicator, image,
         text, stepper, and the price at the right edge. A narrow card moves the
         stepper and price under the text, and the indicator up to the name. -->
    <div class="flex items-center gap-3">
      <!-- The chosen mark is the one colour the tenant theme does not get to
           decide: a tenant whose primary is a near-black neutral would mark
           its choices in grey. Written here rather than in the shared
           controls, which every other form in the portal uses. -->
      <RadioGroupItem
        v-if="single"
        :value="option.id"
        :disabled="blocked"
        :title="reason"
        class="data-[state=checked]:border-success [&_svg]:fill-success disabled:cursor-default"
        :class="[indicatorClass, settled ? 'cursor-default' : 'cursor-pointer']"
        @click.stop
      />
      <Checkbox
        v-else
        :model-value="option.selected"
        :disabled="blocked"
        :title="reason"
        class="data-[state=checked]:border-success data-[state=checked]:bg-success cursor-pointer disabled:cursor-default"
        :class="indicatorClass"
        @click.stop
        @update:model-value="onToggle"
      />

      <ConfiguratorOptionImage
        v-if="imageColumn"
        :file-name="image?.fileName"
        :url="image?.url"
        :alt="option.name"
      />

      <ConfiguratorOptionBody :stacked="steppable">
        <div class="min-w-0 flex-1">
          <p class="flex min-w-0 items-center gap-1.5 text-sm font-medium">
            {{ option.name }}
            <span
              v-if="shownQuantity"
              data-testid="configurator-option-fixed-quantity"
              class="text-muted-foreground shrink-0 font-normal"
            >
              {{
                t('configurator.panel.quantity_suffix', {
                  count: option.quantity,
                })
              }}
            </span>
            <Lock
              v-if="readOnly"
              data-testid="configurator-option-lock"
              class="text-muted-foreground size-3 shrink-0"
              :aria-label="t('configurator.read_only')"
            />
          </p>

          <p
            v-if="option.description"
            data-testid="configurator-option-description"
            class="text-muted-foreground text-xs"
          >
            {{ option.description }}
          </p>

          <p v-if="option.articleNumber" class="text-muted-foreground text-xs">
            {{ option.articleNumber }}
          </p>

          <!-- A row the rules refuse states why in the colour of a refusal; one
               the provider owns states it in the colour of a note. -->
          <p
            v-if="reason"
            data-testid="configurator-option-reason"
            class="text-xs"
            :class="available ? 'text-muted-foreground' : 'text-danger'"
          >
            {{ reason }}
          </p>

          <ConfiguratorMessages :messages="messages" class="mt-2" />
        </div>

        <template #controls>
          <QuantityStepper
            v-if="steppable"
            data-testid="configurator-option-quantity"
            :model-value="option.quantity"
            :min="quantityStepperMin(option)"
            :max="option.maxQuantity"
            :disabled="blocked"
            :aria-label="t('configurator.quantity')"
            class="shrink-0"
            @click.stop
            @update:model-value="onQuantity"
          />

          <ConfiguratorOptionPrice :option="option" class="shrink-0" />

          <!-- Where a chooser row offers its action, the reason this row has
               none. A narrow row gives it up for the price. -->
          <span
            v-if="settled"
            data-testid="configurator-option-settled"
            class="text-muted-foreground ml-3 hidden shrink-0 text-xs @sm/option:inline"
          >
            {{ t('configurator.cannot_change') }}
          </span>
        </template>
      </ConfiguratorOptionBody>
    </div>
  </div>
</template>
