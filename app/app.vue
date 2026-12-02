<script setup lang="ts">
useHead({
  bodyAttrs: {
    class: 'bg-site-background',
  },
});
</script>

<template>
  <div>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <AuthIdentityChangedDialog />
  </div>
</template>
