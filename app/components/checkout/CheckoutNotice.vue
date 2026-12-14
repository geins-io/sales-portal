<script setup lang="ts">
import type { Component } from 'vue';

defineProps<{
  icon: Component;
  title: string;
  body?: string;
}>();
</script>

<template>
  <div
    class="border-info/40 bg-info/10 mb-6 flex flex-wrap items-start gap-3 rounded-lg border p-4"
  >
    <div
      class="bg-info flex size-9 shrink-0 items-center justify-center rounded-md"
    >
      <component :is="icon" class="size-4 text-white" />
    </div>
    <div class="min-w-0 flex-1">
      <p class="text-sm font-semibold">
        {{ title }}<slot name="title-aside" />
      </p>
      <p v-if="body" class="text-foreground/58 mt-0.5 text-sm">
        {{ body }}
      </p>
      <slot />
    </div>
  </div>
</template>
