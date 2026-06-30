<script setup lang="ts">
import TitleBar from './components/TitleBar.vue'
</script>

<template>
  <TitleBar />
  <div class="app-content">
    <router-view />
  </div>
</template>
