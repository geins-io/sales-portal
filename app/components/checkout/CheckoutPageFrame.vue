<script setup lang="ts">
import { ArrowLeft, Loader2 } from 'lucide-vue-next';

// The page's own attributes (its test id) go on the content column.
defineOptions({ inheritAttrs: false });

withDefaults(
  defineProps<{
    title: string;
    titleTestid: string;
    backTo?: string;
    backLabel?: string;
    backTestid?: string;
    loading?: boolean;
  }>(),
  {
    backTo: undefined,
    backLabel: undefined,
    backTestid: undefined,
    loading: false,
  },
);
</script>

<template>
  <div class="min-h-full bg-neutral-50">
    <div v-bind="$attrs" class="content-column py-8">
      <NuxtLink
        v-if="backTo"
        :to="backTo"
        :data-testid="backTestid"
        class="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft class="size-4" />
        {{ backLabel }}
      </NuxtLink>

      <slot name="body">
        <!-- No wrapper: each notice carries its own bottom margin. -->
        <slot name="notices" />

        <h1
          class="mb-6 text-2xl font-semibold wrap-break-word"
          :data-testid="titleTestid"
        >
          {{ title }}
        </h1>

        <div
          v-if="loading"
          class="flex items-center justify-center py-24"
          data-testid="checkout-loading"
        >
          <Loader2 class="text-muted-foreground size-8 animate-spin" />
        </div>

        <div v-else class="flex flex-col gap-8 lg:flex-row lg:items-start">
          <div class="min-w-0 flex-1 space-y-6">
            <slot />
          </div>

          <!-- self-stretch on desktop lets the column match the main column's
               height so the summary's sticky positioning has room to engage
               while scrolling. -->
          <div class="w-full lg:w-80 lg:shrink-0 lg:self-stretch">
            <slot name="summary" />
          </div>
        </div>
      </slot>
    </div>
  </div>
</template>
