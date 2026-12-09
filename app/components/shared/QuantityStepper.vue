<script setup lang="ts">
import { Minus, Plus } from 'lucide-vue-next';
const props = withDefaults(
  defineProps<{
    modelValue: number;
    min?: number;
    max?: number;
    disabled?: boolean;
    /**
     * `compact` for a line of its own in a row that hovers: 26 px, white, a
     * `--border` line around and between the parts, and a fixed 4 px radius,
     * so a tenant's radius 0 does not square it into plain text.
     */
    size?: 'default' | 'compact';
  }>(),
  { min: 1, disabled: false, size: 'default' },
);

const compact = computed(() => props.size === 'compact');

const emit = defineEmits<{
  'update:modelValue': [value: number];
}>();

const { t } = useI18n();

const canDecrement = computed(
  () => !props.disabled && props.modelValue > props.min,
);
const canIncrement = computed(
  () =>
    !props.disabled &&
    (props.max === undefined || props.modelValue < props.max),
);

function decrement() {
  if (canDecrement.value) {
    emit('update:modelValue', props.modelValue - 1);
  }
}

function increment() {
  if (canIncrement.value) {
    emit('update:modelValue', props.modelValue + 1);
  }
}
</script>

<template>
  <div
    :class="
      compact
        ? 'bg-background border-border divide-border inline-flex h-6.5 items-stretch divide-x rounded-[4px] border'
        : 'inline-flex items-center rounded-md border'
    "
  >
    <button
      type="button"
      data-testid="qty-decrement"
      class="flex items-center justify-center text-sm disabled:cursor-not-allowed disabled:opacity-50"
      :class="compact ? 'w-6.5' : 'size-8'"
      :disabled="!canDecrement"
      :aria-label="t('common.decrease_quantity')"
      @click="decrement"
    >
      <Minus class="size-3.5" />
    </button>
    <span
      data-testid="qty-value"
      class="min-w-8 text-center text-sm tabular-nums select-none"
      :class="compact ? 'flex items-center justify-center' : ''"
      >{{ modelValue }}</span
    >
    <button
      type="button"
      data-testid="qty-increment"
      class="flex items-center justify-center text-sm disabled:cursor-not-allowed disabled:opacity-50"
      :class="compact ? 'w-6.5' : 'size-8'"
      :disabled="!canIncrement"
      :aria-label="t('common.increase_quantity')"
      @click="increment"
    >
      <Plus class="size-3.5" />
    </button>
  </div>
</template>
