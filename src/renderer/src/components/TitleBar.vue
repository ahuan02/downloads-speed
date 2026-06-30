<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'

const isMaximized = ref(false)
let cleanup: (() => void) | null = null

onMounted(async () => {
  isMaximized.value = await window.windowControls.isMaximized()
  cleanup = window.windowControls.onMaximizeChange((maximized: boolean) => {
    isMaximized.value = maximized
  })
})

onUnmounted(() => {
  cleanup?.()
})

const handleMinimize = (): void => {
  window.windowControls.minimize()
}

const handleMaximize = (): void => {
  window.windowControls.maximize()
}

const handleClose = (): void => {
  window.windowControls.close()
}
</script>

<template>
  <div class="titlebar">
    <div class="titlebar-drag-region">
      <span class="titlebar-title">Downloads Speed</span>
    </div>
    <div class="titlebar-controls">
      <button class="control-btn minimize" @click="handleMinimize" title="最小化">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <rect y="5.5" width="12" height="1" fill="currentColor" />
        </svg>
      </button>
      <button class="control-btn maximize" @click="handleMaximize" :title="isMaximized ? '还原' : '最大化'">
        <svg v-if="!isMaximized" width="12" height="12" viewBox="0 0 12 12">
          <rect x="0.5" y="0.5" width="11" height="11" rx="1" stroke="currentColor" fill="none" />
        </svg>
        <svg v-else width="12" height="12" viewBox="0 0 12 12">
          <rect x="2.5" y="0.5" width="9" height="9" rx="1" stroke="currentColor" fill="none" />
          <rect x="0.5" y="2.5" width="9" height="9" rx="1" stroke="currentColor" fill="none" />
        </svg>
      </button>
      <button class="control-btn close" @click="handleClose" title="关闭">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <line x1="1" y1="1" x2="11" y2="11" stroke="currentColor" stroke-width="1.2" />
          <line x1="11" y1="1" x2="1" y2="11" stroke="currentColor" stroke-width="1.2" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.titlebar {
  display: flex;
  align-items: center;
  height: 36px;
  width: 100%;
  background: #2c2c2c;
  user-select: none;
  position: fixed;
  top: 0;
  left: 0;
  z-index: 9999;
}

.titlebar-drag-region {
  flex: 1;
  height: 100%;
  -webkit-app-region: drag;
  display: flex;
  align-items: center;
  padding-left: 14px;
}

.titlebar-title {
  color: #ccc;
  font-size: 13px;
  font-weight: 500;
}

.titlebar-controls {
  display: flex;
  height: 100%;
  -webkit-app-region: no-drag;
}

.control-btn {
  width: 46px;
  height: 100%;
  border: none;
  background: transparent;
  color: #ccc;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s;
}

.control-btn:hover {
  background: rgba(255, 255, 255, 0.1);
}

.control-btn.close:hover {
  background: #e81123;
  color: #fff;
}
</style>
