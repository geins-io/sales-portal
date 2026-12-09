<script setup lang="ts">
/**
 * An option row's grid: what leads it (the mark and the image), the text, the
 * price, and the action a chooser row adds. The first line holds them all,
 * centred on each other, so the mark and the image sit beside the text however
 * many lines it runs to. A row with a stepper gets a second line for the
 * stepper alone, starting where the text starts.
 *
 * The card names itself `@container/option`. The stepper, price and action
 * slots hand their element its grid cell as `cell`, so one that renders
 * nothing leaves no wrapper and no gap.
 */
const cells = {
  stepper: 'col-start-2 row-start-2 justify-self-start',
  price: 'col-start-3 row-start-1 ml-3 whitespace-nowrap',
  action: 'col-start-4 row-start-1 ml-6',
};
</script>

<template>
  <div
    data-testid="configurator-option-body"
    class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-y-2.5"
  >
    <div
      v-if="$slots.lead"
      data-testid="configurator-option-lead"
      class="col-start-1 row-start-1 mr-3 flex items-center gap-3"
    >
      <slot name="lead" />
    </div>
    <div
      data-testid="configurator-option-text"
      class="col-start-2 row-start-1 min-w-0"
    >
      <slot />
    </div>
    <slot name="stepper" :cell="cells.stepper" />
    <slot name="price" :cell="cells.price" />
    <slot name="action" :cell="cells.action" />
  </div>
</template>
