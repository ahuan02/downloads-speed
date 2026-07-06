<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, inject } from 'vue'
import { NTooltip } from 'naive-ui'

import { useI18n } from '../locales'

const { t } = useI18n()

const isMaximized = ref(false)
const isAlwaysOnTop = ref(false)
let cleanup: (() => void) | null = null

onMounted(async () => {
  isMaximized.value = await window.windowControls.isMaximized()
  isAlwaysOnTop.value = await window.windowControls.isAlwaysOnTop()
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

// 主题切换
const toggleTheme = inject<() => void>('toggleTheme', () => {})
const isDark = inject<ReturnType<typeof ref>>('isDark', ref(true))

// 语言切换
const toggleLang = inject<() => void>('toggleLang', () => {})
const isZh = inject<ReturnType<typeof ref>>('isZh', ref(true))

// 服务端连接状态
type ServerStatus = 'disconnected' | 'connecting' | 'connected'
const serverStatus = ref<ServerStatus>('disconnected')
const serverHost = ref('localhost')
const serverPort = ref(9527)
const serverDisplayUrl = computed(() => `${serverHost.value}:${serverPort.value}`)
let unsubServerStatus: (() => void) | null = null

function connectServer(): void {
  if (!window.serverApi) return
  window.serverApi.connect(`ws://${serverHost.value}:${serverPort.value}`)
}

onMounted(async () => {
  if (!window.serverApi) return

  const info = await window.serverApi.getStatus()
  serverStatus.value = info.status as ServerStatus
  serverHost.value = info.host || serverHost.value
  serverPort.value = info.port || serverPort.value

  if (serverStatus.value === 'disconnected') {
    connectServer()
  }

  unsubServerStatus = window.serverApi.onStatusChange((info) => {
    serverStatus.value = info.status as ServerStatus
    if (info.host) serverHost.value = info.host
    if (info.port) serverPort.value = info.port
    // 连接成功后自动发送 auth 认证
    if (info.status === 'connected') {
      sendAuth()
    }
  })

  // 告诉 main 进程：renderer 已就绪，可以 flush 缓存
  window.serverApi.ready()

  // 如果已经连接了，直接发 auth
  if (serverStatus.value === 'connected') {
    sendAuth()
  }
})

function sendAuth(): void {
  if (!window.serverApi) return
  const stored = localStorage.getItem('chat_user_profile')
  let userName = 'Anonymous'
  let userId: string | undefined
  let avatar = ''
  let signature = ''
  if (stored) {
    try {
      const profile = JSON.parse(stored)
      userName = profile.nickname || profile.userId?.slice(0, 8) || 'Anonymous'
      userId = profile.userId
      avatar = profile.avatar || ''
      signature = profile.signature || ''
    } catch { /* ignore */ }
  }
  window.serverApi.sendMessage({
    type: 'auth',
    payload: { userId, userName, avatar, signature }
  })
}

onUnmounted(() => {
  unsubServerStatus?.()
})

// 窗口置顶
async function toggleAlwaysOnTop(): Promise<void> {
  isAlwaysOnTop.value = await window.windowControls.toggleAlwaysOnTop()
}
</script>

<template>
  <div class="titlebar">
    <div class="titlebar-drag-region">
      <div class="titlebar-brand">
        <svg class="brand-icon" width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path d="M12 2L3 7v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-9-5z" fill="currentColor" opacity="0.15"/>
          <path d="M12 2L3 7v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-9-5z" stroke="currentColor" stroke-width="1.5" fill="none"/>
          <path d="M12 22V2" stroke="currentColor" stroke-width="1.5" opacity="0.3"/>
        </svg>
        <span class="titlebar-title">Downloads Speed</span>
      </div>
    </div>

    <!-- 服务端状态指示器 -->
    <NTooltip trigger="hover">
      <template #trigger>
        <div
      class="server-status-indicator"
      :class="'status-' + serverStatus"
    >
      <span class="status-dot"></span>
      <span class="status-label">{{ serverStatus === 'connected' ? '服务正常' : serverStatus === 'connecting' ? '检测中' : '服务离线' }}</span>
    </div>
      </template>
      {{ serverStatus === 'connected' ? '服务器已连接 · ' + serverDisplayUrl : serverStatus === 'connecting' ? '检测中... · ' + serverDisplayUrl : '服务器未连接 · ' + serverDisplayUrl }}
    </NTooltip>

    <!-- 窗口置顶 -->
    <NTooltip trigger="hover">
      <template #trigger>
        <button
      class="pin-btn"
      :class="{ active: isAlwaysOnTop }"
      @click="toggleAlwaysOnTop"
    >
      <svg class="pin-icon" :class="{ pushed: isAlwaysOnTop }" width="14" height="14" viewBox="0 0 24 24">
        <path
          fill="currentColor"
          d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2z"
        />
      </svg>
    </button>
      </template>
      {{ isAlwaysOnTop ? t('titlebar.pinOn') : t('titlebar.pinOff') }}
    </NTooltip>

    <!-- 主题切换 -->
    <NTooltip trigger="hover">
      <template #trigger>
        <button class="theme-btn" @click="toggleTheme">
      <span class="theme-icon-wrap">
        <Transition name="icon-swap" mode="out-in">
          <svg v-if="isDark" key="moon" class="theme-icon" width="14" height="14" viewBox="0 0 24 24">
            <path fill="currentColor" d="M12 21q-3.75 0-6.375-2.625T3 12t2.625-6.375T12 3q.35 0 .688.025t.662.075q-1.025.725-1.637 1.888T11.1 7.5q0 2.25 1.575 3.825T16.5 12.9q1.375 0 2.525-.613T20.9 10.65q.05.325.075.663T21 12q0 3.75-2.625 6.375T12 21"/>
          </svg>
          <svg v-else key="sun" class="theme-icon" width="14" height="14" viewBox="0 0 24 24">
            <path fill="currentColor" d="M12 7q2.075 0 3.538 1.463T17 12t-1.463 3.538T12 17t-3.538-1.463T7 12t1.463-3.538T12 7M2 13q-.425 0-.712-.288T1 12t.288-.712T2 11h2q.425 0 .713.288T5 12t-.288.713T4 13zm18 0q-.425 0-.712-.288T19 12t.288-.712T20 11h2q.425 0 .713.288T23 12t-.288.713T22 13zM12 19q-.425 0-.712-.288T11 18v-2q0-.425.288-.712T12 15t.713.288T13 16v2q0 .425-.288.713T12 19m0-10q-.425 0-.712-.288T11 8V6q0-.425.288-.712T12 5t.713.288T13 6v2q0 .425-.288.713T12 9M5.65 7.05l-.7-.7q-.3-.3-.288-.7t.313-.7t.713-.312t.712.287l.7.7q.3.3.3.713t-.3.712t-.712.3t-.738-.3m12.7 12.7l-.7-.7q-.275-.275-.275-.712t.275-.713t.713-.312t.712.287l.7.7q.3.3.288.7t-.313.7t-.712.313t-.688-.263m-12.7 0q-.3.3-.7.288t-.7-.313Q4 19.425 4 19t.3-.7l.7-.7q.3-.275.713-.263t.712.288t.288.712t-.288.738zm12.7-12.7q-.275-.275-.275-.713t.275-.712l.7-.7q.3-.3.7-.288t.7.313t.288.7t-.288.7l-.7.7q-.3.275-.713.262t-.687-.262"/>
          </svg>
        </Transition>
      </span>
    </button>
      </template>
      {{ isDark ? t('titlebar.themeLight') : t('titlebar.themeDark') }}
    </NTooltip>

    <!-- 语言切换 -->
    <NTooltip trigger="hover">
      <template #trigger>
        <button class="lang-btn" @click="toggleLang">
      <span class="lang-text">{{ isZh ? t('titlebar.langLabel', { lang: 'EN' }) : t('titlebar.langLabel', { lang: '中' }) }}</span>
    </button>
      </template>
      {{ isZh ? t('titlebar.langToEn') : t('titlebar.langToZh') }}
    </NTooltip>

    <div class="titlebar-controls">
      <NTooltip trigger="hover">
        <template #trigger>
          <button class="control-btn minimize" @click="handleMinimize">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <rect y="5.5" width="12" height="1" fill="currentColor" />
        </svg>
      </button>
        </template>
        {{ t('titlebar.minimize') }}
      </NTooltip>
      <NTooltip trigger="hover">
        <template #trigger>
          <button class="control-btn maximize" @click="handleMaximize">
        <svg v-if="!isMaximized" width="12" height="12" viewBox="0 0 12 12">
          <rect x="0.5" y="0.5" width="11" height="11" rx="1" stroke="currentColor" fill="none" />
        </svg>
        <svg v-else width="12" height="12" viewBox="0 0 12 12">
          <rect x="2.5" y="0.5" width="9" height="9" rx="1" stroke="currentColor" fill="none" />
          <rect x="0.5" y="2.5" width="9" height="9" rx="1" stroke="currentColor" fill="none" />
        </svg>
      </button>
        </template>
        {{ isMaximized ? t('titlebar.restore') : t('titlebar.maximize') }}
      </NTooltip>
      <NTooltip trigger="hover">
        <template #trigger>
          <button class="control-btn close" @click="handleClose">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <line x1="1" y1="1" x2="11" y2="11" stroke="currentColor" stroke-width="1.2" />
          <line x1="11" y1="1" x2="1" y2="11" stroke="currentColor" stroke-width="1.2" />
        </svg>
      </button>
        </template>
        {{ t('titlebar.close') }}
      </NTooltip>
    </div>
  </div>
</template>

<style scoped>
.titlebar {
  display: flex;
  align-items: center;
  height: 36px;
  width: 100%;
  background: var(--titlebar-bg);
  user-select: none;
  position: fixed;
  top: 0;
  left: 0;
  z-index: 9999;
  border-bottom: 1px solid var(--border-subtle);
  transition:
    background 0.4s cubic-bezier(0.4, 0, 0.2, 1),
    border-color 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}

.titlebar-drag-region {
  flex: 1;
  height: 100%;
  -webkit-app-region: drag;
  display: flex;
  align-items: center;
  padding-left: 14px;
}

.titlebar-brand {
  display: flex;
  align-items: center;
  gap: 7px;
}

.brand-icon {
  color: var(--accent);
  flex-shrink: 0;
}

.titlebar-title {
  color: var(--titlebar-text);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.3px;
  transition: color 0.4s;
}

/* 窗口置顶按钮 */
.pin-btn {
  height: 28px;
  width: 28px;
  border: none;
  background: transparent;
  color: var(--titlebar-text);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  margin-right: 2px;
  -webkit-app-region: no-drag;
  transition:
    background 0.2s,
    color 0.3s;
}

.pin-btn:hover {
  background: var(--titlebar-hover);
}

.pin-btn:hover .pin-icon:not(.pushed) {
  transform: translateY(-2px) rotate(10deg) scale(1.1);
}

.pin-btn.active {
  color: #3b82f6;
  background: rgba(59, 130, 246, 0.12);
}

.pin-btn.active:hover {
  background: rgba(59, 130, 246, 0.18);
}

.pin-icon {
  transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pin-icon.pushed {
  transform: translateY(1.5px) rotate(-15deg) scale(0.88);
}

.pin-icon:not(.pushed) {
  transform: translateY(0) rotate(0) scale(1);
}

/* 主题切换按钮 */
.theme-btn {
  height: 28px;
  width: 28px;
  border: none;
  background: transparent;
  color: var(--titlebar-text);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  margin-right: 2px;
  -webkit-app-region: no-drag;
  transition:
    background 0.15s ease,
    color 0.2s ease;
}

.theme-btn:hover {
  background: var(--titlebar-hover);
  color: var(--accent);
}

.theme-icon-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
}

.theme-icon {
  display: block;
}

/* Vue <Transition name="icon-swap"> 切换动画 */
.icon-swap-enter-active {
  transition: all 0.25s cubic-bezier(0.34, 1.4, 0.64, 1);
}

.icon-swap-leave-active {
  transition: all 0.15s ease-in;
}

.icon-swap-enter-from {
  opacity: 0;
  transform: scale(0.3);
}

.icon-swap-leave-to {
  opacity: 0;
  transform: scale(0.6);
}

.titlebar-controls {
  display: flex;
  height: 100%;
  -webkit-app-region: no-drag;
}

/* 语言切换按钮 */
.lang-btn {
  height: 28px;
  min-width: 32px;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: var(--titlebar-text);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  margin-right: 2px;
  -webkit-app-region: no-drag;
  transition:
    background 0.15s ease,
    color 0.2s ease;
}

.lang-text {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.5px;
  transition: transform 0.2s ease;
}

.lang-btn:hover {
  background: var(--titlebar-hover);
  color: var(--accent);
}

.lang-btn:hover .lang-text {
  transform: scale(1.08);
}

.control-btn {
  width: 46px;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--titlebar-text);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    background 0.15s ease,
    color 0.2s ease;
}

.control-btn:hover {
  background: var(--titlebar-hover);
}

.control-btn.close:hover {
  background: var(--titlebar-close-hover);
  color: #fff;
}

/* ==================== 服务端状态指示器 ==================== */
.server-status-indicator {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  border-radius: 6px;
  margin-right: 4px;
  -webkit-app-region: no-drag;
  user-select: none;
  transition: all 0.3s ease;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  transition: all 0.3s ease;
}

.status-label {
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  line-height: 1;
}

/* 离线: 红 */
.status-disconnected {
  background: rgba(239, 68, 68, 0.1);
}
.status-disconnected .status-dot {
  background: #ef4444;
  box-shadow: 0 0 4px rgba(239, 68, 68, 0.5);
}
.status-disconnected .status-label {
  color: #f87171;
}

/* 检测中: 黄 */
.status-connecting {
  background: rgba(245, 158, 11, 0.1);
}
.status-connecting .status-dot {
  background: #f59e0b;
  animation: pulse-dot 1s ease-in-out infinite;
}
.status-connecting .status-label {
  color: #fbbf24;
}

@keyframes pulse-dot {
  0%, 100% { opacity: 1; transform: scale(1); }
  50%      { opacity: 0.4; transform: scale(0.7); }
}

/* 在线: 绿 */
.status-connected {
  background: rgba(34, 197, 94, 0.1);
}
.status-connected .status-dot {
  background: #22c55e;
  box-shadow: 0 0 4px rgba(34, 197, 94, 0.4);
}
.status-connected .status-label {
  color: #4ade80;
}
</style>
