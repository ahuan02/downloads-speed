<script setup lang="ts">
import { ref, onMounted, onUnmounted, inject } from 'vue'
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

// ==================== 服务端连接 ====================
const serverStatus = ref<'disconnected' | 'connecting' | 'connected'>('disconnected')
const serverAddr = ref('')
const showAddrDialog = ref(false)
const addrInput = ref('')
let unsubServerStatus: (() => void) | null = null

// 读取/初始化用户资料并发送 auth（让用户一连接就出现在在线列表）
const STORAGE_PROFILE = 'chat_user_profile'

function ensureProfileUserId(): string {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILE)
    let profile: { userId?: string; nickname?: string; avatar?: string; signature?: string } = {}
    if (raw) profile = JSON.parse(raw)
    if (!profile.userId) {
      profile.userId = crypto.randomUUID()
      localStorage.setItem(STORAGE_PROFILE, JSON.stringify(profile))
    }
    return profile.userId
  } catch {
    const id = crypto.randomUUID()
    localStorage.setItem(STORAGE_PROFILE, JSON.stringify({ userId: id }))
    return id
  }
}

function sendAuthFromTitleBar(): void {
  if (!window.serverApi || serverStatus.value !== 'connected') return
  try {
    const raw = localStorage.getItem(STORAGE_PROFILE)
    let profile: { userId?: string; nickname?: string; avatar?: string; signature?: string } = {}
    if (raw) profile = JSON.parse(raw)
    const userId = ensureProfileUserId()
    const fallbackName = userId.slice(0, 8)
    const userName = profile.nickname || fallbackName
    console.log('[TitleBar] 发 auth: userId=' + userId.slice(0, 8) + ', userName=' + userName)
    window.serverApi.sendMessage({
      type: 'auth',
      payload: {
        userId,
        userName,
        avatar: profile.avatar || '',
        signature: profile.signature || ''
      }
    })
  } catch { /* ignore */ }
}

onMounted(async () => {
  serverAddr.value = localStorage.getItem('server_addr') || 'localhost:21789'

  if (!window.serverApi) return

  // 监听状态变化，连接成功后立即发 auth 让用户出现在在线列表
  unsubServerStatus = window.serverApi.onStatusChange((info) => {
    serverStatus.value = info.status as typeof serverStatus.value
    if (info.status === 'connected') {
      sendAuthFromTitleBar()
    }
  })

  doConnect()
})

function doConnect(): void {
  if (!window.serverApi) return
  const addr = serverAddr.value.trim()
  if (!addr) return
  const url = addr.startsWith('ws://') || addr.startsWith('wss://') ? addr : `ws://${addr}`
  console.log('[TitleBar] 连接:', url)
  window.serverApi.connect(url)
}

// 点击状态点 → 弹出改地址对话框
function openAddrDialog(): void {
  addrInput.value = serverAddr.value
  showAddrDialog.value = true
}
function confirmAddr(): void {
  const val = addrInput.value.trim()
  if (!val) return
  serverAddr.value = val
  localStorage.setItem('server_addr', val)
  showAddrDialog.value = false
  doConnect()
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

    <!-- 服务端连接状态 -->
    <NTooltip trigger="hover">
      <template #trigger>
        <div class="server-status-dot" :class="'dot-' + serverStatus" @click="openAddrDialog">
          <span v-if="serverStatus === 'connecting'" class="btn-spinner"></span>
        </div>
      </template>
      <span v-if="serverStatus === 'connected'">已连接 {{ serverAddr }}</span>
      <span v-else-if="serverStatus === 'connecting'">连接中...</span>
      <span v-else>未连接 {{ serverAddr }}</span>
    </NTooltip>

    <!-- 改地址弹窗 -->
    <Teleport to="body">
      <Transition name="addr-dialog">
        <div v-if="showAddrDialog" class="addr-overlay" @click.self="showAddrDialog = false">
          <div class="addr-card">
            <div class="addr-card-header">
              <div class="addr-card-title-group">
                <svg class="addr-card-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="2" y="2" width="20" height="8" rx="2" ry="2"/>
                  <rect x="2" y="14" width="20" height="8" rx="2" ry="2"/>
                  <line x1="6" y1="6" x2="6.01" y2="6"/>
                  <line x1="6" y1="18" x2="6.01" y2="18"/>
                </svg>
                <span class="addr-card-title">服务器连接</span>
              </div>
              <button class="addr-close-btn" @click="showAddrDialog = false">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
            <div class="addr-card-body">
              <div class="addr-input-label">WebSocket 地址</div>
              <div class="addr-input-wrap">
                <svg class="addr-input-prefix-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <circle cx="12" cy="12" r="10"/>
                  <path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                </svg>
                <input
                  v-model="addrInput"
                  class="addr-input"
                  placeholder="例如 localhost:21789 或 192.168.1.100:21789"
                  @keyup.enter="confirmAddr"
                  autofocus
                />
              </div>
              <div class="addr-hint">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                输入服务器的 IP:端口 地址即可建立连接
              </div>
            </div>
            <div class="addr-card-footer">
              <button class="addr-btn addr-btn-cancel" @click="showAddrDialog = false">取消</button>
              <button class="addr-btn addr-btn-confirm" @click="confirmAddr">连接</button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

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

/* ==================== 服务端连接状态 ==================== */

.server-status-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 8px;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
  cursor: pointer;
  transition:
    background 0.3s,
    box-shadow 0.3s;
}
.server-status-dot:hover {
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.15);
}
.dot-disconnected { background: #6b7280; }
.dot-connecting { background: #f59e0b; display: flex; align-items: center; justify-content: center; }
.dot-connected { background: #22c55e; box-shadow: 0 0 6px rgba(34, 197, 94, 0.4); }

.btn-spinner {
  width: 10px;
  height: 10px;
  border: 2px solid rgba(245, 158, 11, 0.3);
  border-top-color: #f59e0b;
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}

</style>

<!-- 服务器地址弹窗样式（Teleport 到 body，不加 scoped） -->
<style>
.addr-overlay {
  position: fixed;
  inset: 0;
  z-index: 99999;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
}

.addr-card {
  width: 380px;
  background: var(--bg-secondary, #1e1e2e);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: 16px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.4);
  overflow: hidden;
}

.addr-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px 12px;
}

.addr-card-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.addr-card-icon {
  color: var(--accent, #6366f1);
  flex-shrink: 0;
}

.addr-card-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary, #e0e0e0);
}

.addr-close-btn {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted, #888);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s;
}

.addr-close-btn:hover {
  background: var(--bg-card, rgba(255, 255, 255, 0.06));
  color: var(--text-primary, #e0e0e0);
}

.addr-card-body {
  padding: 0 20px 16px;
}

.addr-input-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted, #888);
  margin-bottom: 8px;
  text-transform: uppercase;
  letter-spacing: 0.6px;
}

.addr-input-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px;
  height: 42px;
  background: var(--bg-primary, #16162a);
  border: 1px solid var(--border-card, rgba(255, 255, 255, 0.08));
  border-radius: 10px;
  transition: border-color 0.2s;
}

.addr-input-wrap:focus-within {
  border-color: var(--accent, #6366f1);
  box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.12);
}

.addr-input-prefix-icon {
  color: var(--text-muted, #666);
  flex-shrink: 0;
  transition: color 0.2s;
}

.addr-input-wrap:focus-within .addr-input-prefix-icon {
  color: var(--accent, #6366f1);
}

.addr-input {
  flex: 1;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text-primary, #e0e0e0);
  font-size: 14px;
  font-family: inherit;
  outline: none;
}

.addr-input::placeholder {
  color: var(--text-muted, #555);
}

.addr-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  font-size: 11px;
  color: var(--text-muted, #666);
  padding-left: 2px;
}

.addr-card-footer {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  padding: 12px 20px 18px;
  border-top: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.05));
}

.addr-btn {
  padding: 8px 20px;
  border: none;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
  font-family: inherit;
}

.addr-btn-cancel {
  background: var(--bg-card, rgba(255, 255, 255, 0.06));
  color: var(--text-secondary, #aaa);
}

.addr-btn-cancel:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.1));
  color: var(--text-primary, #e0e0e0);
}

.addr-btn-confirm {
  background: var(--accent, #6366f1);
  color: #fff;
}

.addr-btn-confirm:hover {
  background: var(--accent-hover, #818cf8);
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(99, 102, 241, 0.3);
}

/* 弹窗进出动画 */
.addr-dialog-enter-active {
  transition: all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.addr-dialog-leave-active {
  transition: all 0.15s ease;
}
.addr-dialog-enter-from {
  opacity: 0;
}
.addr-dialog-enter-from .addr-card {
  transform: scale(0.92) translateY(12px);
  opacity: 0;
}
.addr-dialog-leave-to {
  opacity: 0;
}
.addr-dialog-leave-to .addr-card {
  transform: scale(0.95) translateY(6px);
  opacity: 0;
}
.addr-dialog-enter-to .addr-card,
.addr-dialog-leave-from .addr-card {
  transform: scale(1) translateY(0);
  opacity: 1;
}
.addr-dialog-enter-active .addr-card {
  transition: all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.addr-dialog-leave-active .addr-card {
  transition: all 0.15s ease;
}
</style>
