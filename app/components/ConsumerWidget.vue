<script setup lang="ts">
  /*
   * A component that needs one cookie. It reaches for the shared composable,
   * which is the normal way to consume app-wide state.
   */
  const { locale } = useAppCookies();

  defineProps<{ index: number }>();
</script>

<template>
  <li>widget {{ index }} — locale: {{ locale ?? 'unset' }}</li>
</template>
