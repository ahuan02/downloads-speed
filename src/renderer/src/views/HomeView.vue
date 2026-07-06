<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useClipboardStore } from '../stores/clipboard'
import {
  NInput,
  NButton,
  NInputNumber,
  NProgress,
  NIcon,
  NPopconfirm,
  NTooltip,
  useMessage,
} from 'naive-ui'
import gsap from '../gsap'
import { useI18n } from '../locales'

// URL 正则
const URL_REGEX = /^(https?|ftp):\/\/[^\s/$.?#].[^\s]*$/i

function isValidUrl(str: string): boolean {
  return URL_REGEX.test(str.trim())
}

function extractUrls(text: string): string[] {
  const urlRegex = /(https?|ftp):\/\/[^\s]+/gi
  const matches = text.match(urlRegex)
  return matches ? [...new Set(matches)] : []
}

// ==================== 类型 ====================
interface DownloadItem {
  id: string
  url: string
  fileName: string
  savePath: string
  totalSize: number
  threadCount: number
  progress: number
  downloadedBytes: number
  speed: number
  status: 'downloading' | 'paused' | 'completed' | 'failed' | 'merging'
  startTime: number
  error?: string
}

// ==================== SVG 图标 ====================
const IconSpeed = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m13 2l-8 10h6l-1 10l8-10h-6z"/></svg>`
const IconDownload = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M12 15.575q-.2 0-.375-.062T11.3 15.3l-3.6-3.6q-.3-.3-.288-.7t.288-.7q.3-.3.713-.312t.712.287L11 12.15V5q0-.425.288-.712T12 4t.713.288T13 5v7.15l1.875-1.875q.3-.3.713-.288t.712.313q.275.3.288.7t-.288.7l-3.6 3.6q-.15.15-.325.213t-.375.062M6 20q-.825 0-1.412-.587T4 18v-2q0-.425.288-.712T5 15t.713.288T6 16v2h12v-2q0-.425.288-.712T19 15t.713.288T20 16v2q0 .825-.587 1.413T18 20z"/></svg>`
const IconCheck = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="m9.55 15.15l8.475-8.475q.3-.3.7-.3t.7.3t.3.713t-.3.712l-9.175 9.2q-.3.3-.7.3t-.7-.3L4.55 13q-.3-.3-.288-.712t.313-.713t.713-.3t.712.3z"/></svg>`
const IconStorage = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M4 20q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4h16q.825 0 1.413.588T22 6v12q0 .825-.587 1.413T20 20zm0-2h16V8H4z"/></svg>`
const IconPause = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M14 19V5h4v14zm-8 0V5h4v14z"/></svg>`
const IconPlay = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M8 19V5l11 7z"/></svg>`
const IconClose = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M6.4 19L5 17.6l5.6-5.6L5 6.4L6.4 5l5.6 5.6L17.6 5L19 6.4L13.4 12l5.6 5.6l-1.4 1.4l-5.6-5.6z"/></svg>`
const IconFolder = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M4 20q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4h5.175q.4 0 .763.15t.637.425L12 6h8q.825 0 1.413.588T22 8v10q0 .825-.587 1.413T20 20zM4 6v12h16V8h-8.825l-2-2H4Zm0 0v12z"/></svg>`
const IconDelete = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M7 21q-.825 0-1.412-.587T5 19V6H4V4h5V3h6v1h5v2h-1v13q0 .825-.587 1.413T17 21zm2-4h2V8H9zm4 0h2V8h-2z"/></svg>`

// ==================== 数据 ====================
const downloadUrl = ref('')
const threadCount = ref(8)
const maxThreads = ref(16)
const downloadList = ref<DownloadItem[]>([])
const downloadDir = ref('')

// 拖放状态
const isDragOver = ref(false)
const dragUrls = ref<string[]>([])

// 剪贴板检测提示
const clipboardUrl = ref('')
const showClipboardPrompt = ref(false)

// Naive UI message
const message = useMessage()

// i18n
const { t } = useI18n()

// 计数器动画目标值
const animSpeed = ref(0)
const animActive = ref(0)
const animCompleted = ref(0)
const animTotalSize = ref(0)
const displaySpeed = ref('0 B/s')
const displayActive = ref(0)
const displayCompleted = ref(0)
const displayTotalSize = ref('0 B')

// ==================== 工具函数 ====================
function formatBytes(bytes: number): string {
  if (bytes <= 0) return '-'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let size = bytes
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024
    i++
  }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec <= 0) return '0 B/s'
  return formatBytes(bytesPerSec) + '/s'
}

function formatEta(task: DownloadItem): string {
  if (task.status !== 'downloading' || task.speed <= 0 || task.totalSize <= 0) return '-'
  const remaining = task.totalSize - task.downloadedBytes
  if (remaining <= 0) return '-'
  const seconds = Math.ceil(remaining / task.speed)
  if (seconds < 60) return t('home.etaSeconds', { seconds })
  if (seconds < 3600) {
    return t('home.etaMinutes', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
  }
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return t('home.etaHours', { hours: h, minutes: m })
}

const statusText = (status: string): string => {
  return t(`status.${status}`) || status
}

// ==================== 统计计算 ====================
const stats = computed(() => {
  const active = downloadList.value.filter((d) => d.status === 'downloading')
  const completed = downloadList.value.filter((d) => d.status === 'completed')
  const totalSpeed = active.reduce((sum, d) => sum + d.speed, 0)
  const totalSize = downloadList.value.reduce((sum, d) => sum + d.downloadedBytes, 0)
  return {
    speed: formatSpeed(totalSpeed),
    speedNum: totalSpeed,
    active: active.length,
    completed: completed.length,
    totalSize: formatBytes(totalSize),
    totalSizeNum: totalSize,
  }
})

// 统计数值动画 (GSAP 数字 tween)
watch(
  () => [stats.value.speedNum, stats.value.active, stats.value.completed, stats.value.totalSizeNum] as const,
  ([spd, act, cpl, tsz]) => {
    gsap.to(animSpeed, { value: spd, duration: 0.5, ease: 'power2.out' })
    gsap.to(animActive, { value: act, duration: 0.4, ease: 'power2.out' })
    gsap.to(animCompleted, { value: cpl, duration: 0.4, ease: 'power2.out' })
    gsap.to(animTotalSize, { value: tsz, duration: 0.5, ease: 'power2.out' })
  },
  { immediate: true }
)

watch(animSpeed, (v) => {
  displaySpeed.value = formatSpeed(Math.round(v))
})
watch(animActive, (v) => {
  displayActive.value = Math.round(v)
})
watch(animCompleted, (v) => {
  displayCompleted.value = Math.round(v)
})
watch(animTotalSize, (v) => {
  displayTotalSize.value = formatBytes(Math.round(v))
})

// ==================== 下载操作 ====================
function generateId(): string {
  return `dl_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`
}

async function handleAddDownload(): Promise<void> {
  const url = downloadUrl.value.trim()
  if (!url) return

  if (!window.downloadApi) {
    console.error('[Renderer] window.downloadApi 未就绪!')
    message.error(t('home.apiNotReady'))
    return
  }

  const id = generateId()
  downloadUrl.value = ''

  // 立即加入列表（兜底，防止 IPC 事件丢失）
  const fileName = url.split('/').pop() || t('home.download')
  const placeholder: DownloadItem = {
    id, url, fileName,
    savePath: '', totalSize: 0, threadCount: threadCount.value,
    progress: 0, downloadedBytes: 0, speed: 0,
    status: 'downloading', startTime: Date.now(),
  }
  console.log('[Renderer] handleAddDownload push placeholder:', id, fileName, 'listLength before=', downloadList.value.length)
  downloadList.value.push(placeholder)
  console.log('[Renderer] handleAddDownload 列表长度 after push=', downloadList.value.length)
  nextTick(() => animateListItem(id))

  try {
    console.log('[Renderer] 调用 startDownload IPC:', id, url.slice(0, 80))
    await window.downloadApi.startDownload(id, url, threadCount.value)
  } catch (err: any) {
    console.error('[Renderer] startDownload 失败:', err)
    const idx = downloadList.value.findIndex((d) => d.id === id)
    if (idx !== -1) {
      downloadList.value.splice(idx, 1, { ...downloadList.value[idx], status: 'failed' as const, error: (err as Error).message })
    }
  }
}

function handlePause(item: DownloadItem): void {
  if (item.status === 'downloading') {
    window.downloadApi.pauseDownload(item.id)
  } else if (item.status === 'paused') {
    window.downloadApi.resumeDownload(item.id)
  }
}

function handleCancel(item: DownloadItem): void {
  window.downloadApi.cancelDownload(item.id)
}

function handleDelete(item: DownloadItem): void {
  window.downloadApi.deleteFile(item.id)
}

async function handleOpenFolder(item: DownloadItem): Promise<void> {
  const result = await window.downloadApi.openFolder(item.id)
  if (!result.exists) {
    message.warning(result.message || t('home.fileNotFound'))
    // 任务已在主进程自动移除，onTaskRemoved 事件会同步清理渲染端列表
  }
}

// ==================== 下载目录 ====================
async function handleSelectDir(): Promise<void> {
  if (!window.downloadApi || typeof window.downloadApi.setDownloadDir !== 'function') {
    console.error('[Renderer] window.downloadApi.setDownloadDir 不可用:', window.downloadApi)
    message.error(t('home.apiNotReady'))
    return
  }
  try {
    console.log('[Renderer] 调用 setDownloadDir...')
    const result: any = await window.downloadApi.setDownloadDir()
    console.log('[Renderer] setDownloadDir 返回:', result, typeof result)
    // 兼容旧版本：result 可能是字符串（直接返回目录），也可能是 undefined
    if (result == null) {
      // 用户取消（或旧 handler 返回 undefined）
      return
    }
    if (typeof result === 'string') {
      // 旧版本直接返回目录字符串，无法区分取消/成功；保守处理：仅当与之前不同才提示
      if (result && result !== downloadDir.value) {
        downloadDir.value = result
        message.success(t('home.dirChanged', { dir: result }))
      }
      return
    }
    if (result.canceled) {
      // 用户取消选择，不弹任何提示
      return
    }
    if (result.dir) {
      downloadDir.value = result.dir
      message.success(t('home.dirChanged', { dir: result.dir }))
    }
  } catch (err: any) {
    console.error('[Renderer] 选择目录失败:', err)
    message.error(t('home.dirChangeFailed', { msg: err?.message || t('home.unknownError') }))
  }
}

// ==================== 拖放下载 ====================
function handleDragOver(e: DragEvent): void {
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'copy'
  }
  isDragOver.value = true
}

function handleDragLeave(e: DragEvent): void {
  e.preventDefault()
  e.stopPropagation()
  // 仅在真正离开容器时取消高亮
  const target = e.currentTarget as HTMLElement | null
  if (target && !target.contains(e.relatedTarget as Node)) {
    isDragOver.value = false
    dragUrls.value = []
  }
}

function handleDrop(e: DragEvent): void {
  e.preventDefault()
  e.stopPropagation()
  isDragOver.value = false
  dragUrls.value = []

  if (!e.dataTransfer) return

  const droppedText = e.dataTransfer.getData('text/plain')
  const droppedHtml = e.dataTransfer.getData('text/html')

  // 优先从 HTML 里提取链接（浏览器拖出的链接带 <a> 标签）
  const urls: string[] = []
  if (droppedHtml) {
    const hrefRegex = /href=["']([^"']+)["']/gi
    let match
    while ((match = hrefRegex.exec(droppedHtml)) !== null) {
      if (isValidUrl(match[1])) urls.push(match[1])
    }
  }

  // 从纯文本提取
  if (droppedText) {
    const textUrls = extractUrls(droppedText)
    textUrls.forEach((u) => {
      if (!urls.includes(u)) urls.push(u)
    })
  }

  if (urls.length === 0) {
    message.warning(t('home.noValidUrl'))
    return
  }

  if (urls.length === 1) {
    // 单个链接直接下载
    startDownloadForUrl(urls[0])
  } else {
    // 多个链接弹出确认
    dragUrls.value = urls
  }
}

function startDownloadForUrl(url: string): void {
  if (!window.downloadApi) {
    console.error('[Renderer] window.downloadApi 未就绪!')
    return
  }

  const id = generateId()
  const fileName = url.split('/').pop() || t('home.download')
  const placeholder: DownloadItem = {
    id, url, fileName,
    savePath: '', totalSize: 0, threadCount: threadCount.value,
    progress: 0, downloadedBytes: 0, speed: 0,
    status: 'downloading', startTime: Date.now(),
  }
  console.log('[Renderer] startDownloadForUrl push placeholder:', id, fileName)
  downloadList.value.push(placeholder)
  nextTick(() => animateListItem(id))

  try {
    window.downloadApi.startDownload(id, url, threadCount.value)
  } catch (err: any) {
    console.error('[Renderer] startDownloadForUrl 失败:', err)
    const idx = downloadList.value.findIndex((d) => d.id === id)
    if (idx !== -1) {
      downloadList.value.splice(idx, 1, { ...downloadList.value[idx], status: 'failed' as const, error: (err as Error).message })
    }
  }
}

function confirmDragDownload(): void {
  dragUrls.value.forEach((url) => startDownloadForUrl(url))
  dragUrls.value = []
}

function cancelDragDownload(): void {
  dragUrls.value = []
}

// ==================== 剪贴板自动检测 ====================
const clipboardStore = useClipboardStore()
let clipboardTimer: ReturnType<typeof setInterval> | null = null

async function checkClipboard(): Promise<void> {
  try {
    const text = await navigator.clipboard.readText()
    const trimmed = text.trim()
    if (!trimmed) return

    // 已提示过的链接不再弹
    if (clipboardStore.hasShown(trimmed)) return

    if (isValidUrl(trimmed) && trimmed.length < 2000) {
      clipboardUrl.value = trimmed
      showClipboardPrompt.value = true
    }
  } catch {
    // 剪贴板读取失败或为空，忽略
  }
}

function handleWindowFocus(): void {
  checkClipboard()
}

function confirmClipboardDownload(): void {
  showClipboardPrompt.value = false
  const url = clipboardUrl.value
  clipboardStore.markShown(url)
  clipboardUrl.value = ''
  startDownloadForUrl(url)
}

function dismissClipboardPrompt(): void {
  showClipboardPrompt.value = false
  // 加入已展示集合，后续不再弹出
  clipboardStore.markShown(clipboardUrl.value)
  clipboardUrl.value = ''
}

// ==================== IPC 事件监听 ====================
let unsubscribeUpdated: (() => void) | null = null
let unsubscribeRemoved: (() => void) | null = null

onMounted(async () => {
  // 下载线程数是 I/O 密集型（HTTP 并发连接），不需要限制为 CPU 核心数
  // 上限 256，和主流下载工具对齐（IDM/Aria2 等常用 128~256 线程）
  maxThreads.value = 256

  // ★★★ 第一步：同步注册所有 IPC 事件监听（必须在 await 之前，防止竞态丢失事件）★★★
  unsubscribeUpdated = window.downloadApi.onTaskUpdated((task) => {
    console.log('[Renderer] ← task:updated 收到:', task.id, task.status, 'progress=', task.progress, 'listLength=', downloadList.value.length)
    const idx = downloadList.value.findIndex((d) => d.id === task.id)
    if (idx !== -1) {
      // 使用 splice 替换，确保 Vue 响应式系统检测到数组变化
      downloadList.value.splice(idx, 1, { ...downloadList.value[idx], ...task } as DownloadItem)
    } else {
      console.log('[Renderer] task:updated 兜底 push:', task.id, task.fileName)
      downloadList.value.push(task as DownloadItem)
      nextTick(() => animateListItem(task.id))
    }
  })

  unsubscribeRemoved = window.downloadApi.onTaskRemoved((id) => {
    const idx = downloadList.value.findIndex((d) => d.id === id)
    if (idx !== -1) {
      downloadList.value.splice(idx, 1)
    }
  })

  try {
    downloadDir.value = await window.downloadApi.getDownloadDir()
  } catch {
    // ignore
  }

  // 加载已有的任务（防止组件重新挂载时丢失），以主进程为准合并，不覆盖本地已存在的占位
  try {
    const existingTasks = await window.downloadApi.getTasks()
    for (const task of existingTasks) {
      const idx = downloadList.value.findIndex((d) => d.id === task.id)
      if (idx !== -1) {
        Object.assign(downloadList.value[idx], task as DownloadItem)
      } else {
        downloadList.value.push(task as DownloadItem)
      }
    }
  } catch { /* ignore */ }

  // 窗口焦点事件 → 剪贴板检测
  window.addEventListener('focus', handleWindowFocus)
  checkClipboard()

  // 初始入场动画
  nextTick(() => {
    gsap.from('.stat-card', {
      y: 24,
      opacity: 0,
      duration: 0.5,
      stagger: 0.08,
      ease: 'power3.out',
    })
    gsap.from('.input-section', {
      y: 16,
      opacity: 0,
      duration: 0.4,
      delay: 0.25,
      ease: 'power2.out',
    })
  })
})

onUnmounted(() => {
  console.log('[Renderer] HomeView onUnmounted, 清理 IPC 监听')
  unsubscribeUpdated?.()
  unsubscribeRemoved?.()
  window.removeEventListener('focus', handleWindowFocus)
  if (clipboardTimer) clearInterval(clipboardTimer)
})

function animateListItem(id: string): void {
  nextTick(() => {
    const el = document.querySelector(`[data-dl-id="${id}"]`)
    if (el) {
      gsap.from(el, {
        y: -20,
        opacity: 0,
        duration: 0.4,
        ease: 'power3.out',
      })
    }
  })
}
</script>

<template>
  <div
    class="home"
    :class="{ 'is-dragover': isDragOver }"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
  >
    <!-- ====== 拖放遮罩层 ====== -->
    <Transition name="overlay">
      <div v-if="isDragOver || dragUrls.length > 0" class="drop-overlay">
        <template v-if="dragUrls.length > 0">
          <div class="drop-dialog">
            <div class="drop-icon-wrap">
              <span v-html="IconDownload" class="drop-icon"></span>
            </div>
            <p class="drop-title">{{ t('home.dropTitle', { count: dragUrls.length }) }}</p>
            <div class="drop-url-list">
              <div v-for="(url, i) in dragUrls.slice(0, 5)" :key="i" class="drop-url-item">
                <span class="drop-url-index">{{ i + 1 }}</span>
                <span class="drop-url-text">{{ url.length > 55 ? url.slice(0, 55) + '...' : url }}</span>
              </div>
              <p v-if="dragUrls.length > 5" class="drop-url-more">{{ t('home.dropMore', { count: dragUrls.length - 5 }) }}</p>
            </div>
            <div class="drop-actions">
              <NButton type="primary" @click="confirmDragDownload" size="medium">{{ t('home.confirmAll') }}</NButton>
              <NButton @click="cancelDragDownload" size="medium" quaternary>{{ t('home.dropCancel') }}</NButton>
            </div>
          </div>
        </template>
        <template v-else>
          <div class="drop-hint">
            <div class="drop-hint-ring">
              <span v-html="IconDownload" class="drop-hint-icon"></span>
            </div>
            <p class="drop-hint-text">{{ t('home.dropHint') }}</p>
          </div>
        </template>
      </div>
    </Transition>

    <!-- ====== 剪贴板提示 ====== -->
    <Transition name="clip-toast">
      <div v-if="showClipboardPrompt" class="clipboard-toast">
        <div class="clip-content">
          <div class="clip-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <rect x="8" y="2" width="8" height="2" rx="1" fill="currentColor" opacity="0.4"/>
              <path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2" stroke="currentColor" stroke-width="1.5" fill="none"/>
            </svg>
          </div>
          <span class="clip-label">{{ t('home.clipboardDetected') }}</span>
          <span class="clip-url">{{ clipboardUrl.length > 40 ? clipboardUrl.slice(0, 40) + '...' : clipboardUrl }}</span>
          <div class="clip-actions">
            <NButton type="primary" size="tiny" @click="confirmClipboardDownload" round>{{ t('home.clipboardDownload') }}</NButton>
            <NButton size="tiny" @click="dismissClipboardPrompt" round>{{ t('home.clipboardIgnore') }}</NButton>
          </div>
        </div>
      </div>
    </Transition>

    <!-- ====== 左右分栏 ====== -->
    <div class="home-layout">
      <!-- 左侧：统计面板（垂直排列） -->
      <aside class="stats-panel">
        <div class="stat-card">
          <div class="stat-card-bg card-accent"></div>
          <div class="stat-icon-wrap"><span v-html="IconSpeed" class="stat-icon"></span></div>
          <span class="stat-value">{{ displaySpeed }}</span>
          <span class="stat-label">{{ t('home.realTimeSpeed') }}</span>
        </div>
        <div class="stat-card">
          <div class="stat-card-bg card-success"></div>
          <div class="stat-icon-wrap"><span v-html="IconDownload" class="stat-icon"></span></div>
          <span class="stat-value">{{ displayActive }}</span>
          <span class="stat-label">{{ t('home.downloading') }}</span>
        </div>
        <div class="stat-card">
          <div class="stat-card-bg card-info"></div>
          <div class="stat-icon-wrap"><span v-html="IconCheck" class="stat-icon"></span></div>
          <span class="stat-value">{{ displayCompleted }}</span>
          <span class="stat-label">{{ t('home.completed') }}</span>
        </div>
        <div class="stat-card">
          <div class="stat-card-bg card-pink"></div>
          <div class="stat-icon-wrap"><span v-html="IconStorage" class="stat-icon"></span></div>
          <span class="stat-value">{{ displayTotalSize }}</span>
          <span class="stat-label">{{ t('home.totalSize') }}</span>
        </div>
      </aside>

      <!-- 右侧：主内容区 -->
      <main class="main-panel">
        <!-- 顶部目录栏 -->
        <header class="panel-header">
          <div class="dir-bar">
            <svg class="dir-icon" width="14" height="14" viewBox="0 0 24 24"><path fill="currentColor" d="M4 20q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4h5.175q.4 0 .763.15t.637.425L12 6h8q.825 0 1.413.588T22 8v10q0 .825-.587 1.413T20 20zM4 6v12h16V8h-8.825l-2-2H4Zm0 0v12z"/></svg>
            <span class="dir-path">{{ downloadDir }}</span>
            <NButton size="tiny" quaternary @click="handleSelectDir" class="dir-btn">{{ t('home.change') }}</NButton>
          </div>
        </header>

        <!-- 输入区域 -->
        <section class="input-section">
          <div class="input-card">
            <div class="input-row">
              <div class="thread-picker">
                <span class="thread-label">{{ t('home.threads') }}</span>
                <NInputNumber
                  v-model:value="threadCount"
                  :min="1"
                  :max="maxThreads"
                  size="small"
                  :style="{ width: '84px' }"
                />
              </div>
              <NInput
                v-model:value="downloadUrl"
                type="text"
                :placeholder="t('home.placeholder')"
                size="large"
                clearable
                round
                @keyup.enter="handleAddDownload"
                class="url-input"
                :style="{
                  '--n-border': 'transparent',
                  '--n-border-hover': 'transparent',
                  '--n-border-focus': 'transparent'
                }"
              />
              <NButton
                type="primary"
                @click="handleAddDownload"
                size="large"
                class="download-btn"
                :disabled="!downloadUrl.trim()"
              >
                <template #icon><NIcon><span v-html="IconDownload" style="display:inline-flex"/></NIcon></template>
                {{ t('home.download') }}
              </NButton>
            </div>
          </div>
        </section>

        <!-- 下载列表 -->
        <section v-show="downloadList.length > 0" class="list-section">
          <div class="list-header">
            <span class="list-title">{{ t('home.queue') }}</span>
            <span class="list-count">{{ downloadList.length }} {{ t('home.tasks') }}</span>
          </div>
          <div class="list-table">
            <div class="list-body">
              <div
                v-for="item in downloadList"
                :key="item.id"
                :data-dl-id="item.id"
                class="dl-row"
                :class="{
                  'is-active': item.status === 'downloading',
                  'is-done': item.status === 'completed',
                  'is-fail': item.status === 'failed'
                }"
              >
                <!-- 文件信息 -->
                <div class="dl-file">
                  <div class="dl-file-icon" :class="`ficon-${item.status}`">
                    <span v-html="item.status === 'completed' ? IconCheck : IconDownload"></span>
                  </div>
                  <div class="dl-file-info">
                    <NTooltip trigger="hover">
                      <template #trigger>
                        <span class="dl-name">{{ item.fileName }}</span>
                      </template>
                      {{ item.fileName }}
                    </NTooltip>
                    <NTooltip trigger="hover">
                      <template #trigger>
                        <span class="dl-url">{{ item.url }}</span>
                      </template>
                      {{ item.url }}
                    </NTooltip>
                  </div>
                </div>

                <!-- 进度 -->
                <div class="dl-progress">
                  <NProgress
                    :percentage="item.progress"
                    :status="item.status === 'failed' ? 'error' : item.status === 'completed' ? 'success' : item.status === 'paused' ? 'warning' : 'default'"
                    :height="6"
                    :border-radius="3"
                    :show-indicator="false"
                  />
                  <div class="dl-progress-meta">
                    <span class="dl-size">{{ formatBytes(item.totalSize) }}</span>
                    <span class="dl-pct">{{ item.progress }}%</span>
                  </div>
                </div>

                <!-- 速度 -->
                <div class="dl-speed">
                  <template v-if="item.status === 'downloading'">
                    <span class="dl-speed-val">{{ formatSpeed(item.speed) }}</span>
                    <span class="dl-eta">{{ formatEta(item) }}</span>
                  </template>
                  <span v-else-if="item.status === 'paused'" class="dl-status-text paused">{{ t('home.paused') }}</span>
                  <span v-else-if="item.status === 'completed'" class="dl-status-text done">{{ t('home.done') }}</span>
                  <NTooltip v-else-if="item.status === 'failed'" trigger="hover">
                    <template #trigger>
                      <span class="dl-status-text fail">{{ item.error || t('home.failed') }}</span>
                    </template>
                    {{ item.error || t('home.failed') }}
                  </NTooltip>
                  <span v-else class="dl-status-text">{{ statusText(item.status) }}</span>
                </div>

                <!-- 操作 -->
                <div class="dl-actions">
                  <NTooltip v-if="item.status === 'downloading' || item.status === 'paused'" trigger="hover">
                    <template #trigger>
                      <NButton
                    size="tiny" quaternary circle
                    @click="handlePause(item)"
                  >
                    <template #icon><NIcon><span v-html="item.status === 'downloading' ? IconPause : IconPlay" style="display:inline-flex"/></NIcon></template>
                  </NButton>
                    </template>
                    {{ item.status === 'paused' ? t('home.resume') : t('home.pause') }}
                  </NTooltip>
                  <NTooltip v-if="item.status === 'completed'" trigger="hover">
                    <template #trigger>
                      <NButton
                    size="tiny" quaternary circle
                    @click="handleOpenFolder(item)"
                  >
                    <template #icon><NIcon><span v-html="IconFolder" style="display:inline-flex"/></NIcon></template>
                  </NButton>
                    </template>
                    {{ t('home.openFolder') }}
                  </NTooltip>
                  <NPopconfirm
                    v-if="item.status === 'completed' || item.status === 'failed'"
                    @positive-click="() => handleDelete(item)"
                  >
                    <template #trigger>
                      <NTooltip trigger="hover">
                        <template #trigger>
                          <NButton size="tiny" quaternary circle type="error">
                        <template #icon><NIcon><span v-html="IconDelete" style="display:inline-flex"/></NIcon></template>
                      </NButton>
                    </template>
                    {{ t('home.delete') }}
                  </NTooltip>
                    </template>
                    {{ t('home.confirmDelete') }}
                  </NPopconfirm>
                  <NPopconfirm
                    v-if="item.status === 'downloading' || item.status === 'paused'"
                    @positive-click="() => handleCancel(item)"
                  >
                    <template #trigger>
                      <NTooltip trigger="hover">
                        <template #trigger>
                          <NButton size="tiny" quaternary circle type="error">
                        <template #icon><NIcon><span v-html="IconClose" style="display:inline-flex"/></NIcon></template>
                      </NButton>
                    </template>
                    {{ t('home.cancel') }}
                  </NTooltip>
                    </template>
                    {{ t('home.confirmCancel') }}
                  </NPopconfirm>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- 空状态 -->
        <section v-show="downloadList.length === 0" class="empty-state">
          <div class="empty-icon-wrap">
            <span v-html="IconDownload" class="empty-icon"></span>
          </div>
          <h2 class="empty-title">{{ t('home.ready') }}</h2>
          <p class="empty-desc">{{ t('home.readyDesc') }}</p>
        </section>
      </main>
    </div>
  </div>
</template>

<style scoped>
/* ============================================================
   基础布局
   ============================================================ */
.home {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-primary);
  transition: background 0.4s;
}

/* ====== 左右分栏 ====== */
.home-layout {
  flex: 1;
  display: flex;
  min-height: 0;
  overflow: hidden;
}

/* ============================================================
   左侧 —— 统计面板（垂直排列）
   ============================================================ */
.stats-panel {
  width: 200px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px 12px 16px;
  border-right: 1px solid var(--border-subtle);
  overflow-y: auto;
}

.stats-panel::-webkit-scrollbar { width: 3px; }
.stats-panel::-webkit-scrollbar-thumb { background: var(--border-card); border-radius: 2px; }

/* ============================================================
   右侧 —— 主内容区
   ============================================================ */
.main-panel {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 16px 20px;
  gap: 14px;
  overflow: hidden;
}

/* 目录栏 */
.panel-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.dir-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 14px;
  border-radius: 8px;
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  transition: background 0.4s, border-color 0.4s;
}

.dir-icon { color: var(--accent); flex-shrink: 0; }

.dir-path {
  font-size: 12px;
  color: var(--text-secondary);
  max-width: 320px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.4s;
}

.dir-btn { flex-shrink: 0; }

.stat-card {
  position: relative;
  height: 108px;
  padding: 0 12px;
  border-radius: 12px;
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  overflow: hidden;
  transition: transform 0.2s, box-shadow 0.2s, border-color 0.3s, background 0.4s;
  cursor: default;
}

.stat-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.1);
  border-color: rgba(255, 255, 255, 0.08);
}

.stat-card-bg {
  position: absolute;
  inset: 0;
  opacity: 0.05;
  transition: opacity 0.3s;
}
.stat-card:hover .stat-card-bg { opacity: 0.09; }

.card-accent { background: #6366f1; }
.card-success { background: #22c55e; }
.card-info   { background: #3b82f6; }
.card-pink   { background: #ec4899; }

.stat-icon-wrap {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  position: relative;
  z-index: 1;
}

.stat-card:nth-child(1) .stat-icon-wrap { background: rgba(99, 102, 241, 0.15); color: #6366f1; }
.stat-card:nth-child(2) .stat-icon-wrap { background: rgba(34, 197, 94, 0.15); color: #22c55e; }
.stat-card:nth-child(3) .stat-icon-wrap { background: rgba(59, 130, 246, 0.15); color: #3b82f6; }
.stat-card:nth-child(4) .stat-icon-wrap { background: rgba(236, 72, 153, 0.15); color: #ec4899; }

.stat-icon { display: inline-flex; align-items: center; font-size: 16px; }

.stat-value {
  position: relative;
  z-index: 1;
  font-size: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  letter-spacing: -0.5px;
  white-space: nowrap;
  text-align: center;
  transition: color 0.4s;
  line-height: 1.2;
}

.stat-label {
  position: relative;
  z-index: 1;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
  white-space: nowrap;
  text-align: center;
  letter-spacing: 0.3px;
}

/* ============================================================
   输入区域
   ============================================================ */
.input-section { flex-shrink: 0; }

.input-card {
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  border-radius: 14px;
  padding: 8px;
  transition: border-color 0.3s, background 0.4s, box-shadow 0.3s;
}

.input-card:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}

.input-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.thread-picker {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding-left: 8px;
}

.thread-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  white-space: nowrap;
}

.url-input { flex: 1; }

.download-btn {
  flex-shrink: 0;
  height: 38px;
  padding: 0 20px;
  border-radius: 10px;
  font-weight: 600;
  font-size: 13px;
}

/* ============================================================
   下载列表
   ============================================================ */
.list-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 120px;
  overflow: hidden;
}

.list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px 12px;
  flex-shrink: 0;
}

.list-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
  transition: color 0.4s;
}

.list-count {
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.list-table {
  flex: 1;
  min-height: 0;
  border-radius: 12px;
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: background 0.4s, border-color 0.4s;
}

.list-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.list-body::-webkit-scrollbar { width: 4px; }
.list-body::-webkit-scrollbar-track { background: transparent; }
.list-body::-webkit-scrollbar-thumb { background: var(--border-card); border-radius: 2px; }

.dl-row {
  display: flex;
  align-items: center;
  padding: 12px 16px;
  gap: 14px;
  border-bottom: 1px solid var(--border-subtle);
  transition: background 0.2s;
  position: relative;
}

.dl-row:last-child { border-bottom: none; }
.dl-row:hover { background: var(--bg-card-hover); }

.dl-row.is-active {
  background: linear-gradient(90deg,
    color-mix(in srgb, var(--info) 5%, transparent),
    transparent 30%
  );
}

.dl-row.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 4px;
  bottom: 4px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--info);
}

.dl-row.is-done::before {
  content: '';
  position: absolute;
  left: 0;
  top: 4px;
  bottom: 4px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--success);
}

.dl-row.is-fail::before {
  content: '';
  position: absolute;
  left: 0;
  top: 4px;
  bottom: 4px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--error);
}

/* 文件信息 */
.dl-file {
  flex: 2;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.dl-file-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 13px;
}

.dl-file-icon :deep(svg) { display: flex; }

.ficon-downloading { background: rgba(59, 130, 246, 0.12); color: var(--info); }
.ficon-paused     { background: rgba(245, 158, 11, 0.12); color: var(--warning); }
.ficon-completed  { background: rgba(34, 197, 94, 0.12);  color: var(--success); }
.ficon-failed     { background: rgba(239, 68, 68, 0.12);  color: var(--error); }
.ficon-merging    { background: rgba(99, 102, 241, 0.12);  color: var(--accent); }

.dl-file-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}

.dl-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.4s;
}

.dl-url {
  font-size: 10px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 300px;
}

/* 进度 */
.dl-progress {
  flex: 1.4;
  min-width: 0;
}

.dl-progress-meta {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.dl-size { color: var(--text-muted); }
.dl-pct  { color: var(--text-secondary); font-weight: 600; }

/* 速度/状态 */
.dl-speed {
  width: 120px;
  flex-shrink: 0;
  text-align: right;
}

.dl-speed-val {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--info);
  font-variant-numeric: tabular-nums;
}

.dl-eta {
  display: block;
  font-size: 10px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.dl-status-text {
  font-size: 12px;
  font-weight: 500;
}

.dl-status-text.paused { color: var(--warning); }
.dl-status-text.done   { color: var(--success); }
.dl-status-text.fail   { color: var(--error); font-size: 11px; max-width: 110px; display: inline-block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* 操作 */
.dl-actions {
  flex-shrink: 0;
  display: flex;
  gap: 2px;
}

/* ============================================================
   空状态
   ============================================================ */
.empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.empty-icon-wrap {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  font-size: 24px;
  transition: background 0.4s, border-color 0.4s;
}

.empty-icon-wrap :deep(svg) { display: flex; }

.empty-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 0;
}

.empty-desc {
  font-size: 12px;
  color: var(--text-muted);
  margin: 0;
}

/* ============================================================
   拖放遮罩
   ============================================================ */
.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
}

[data-theme='light'] .drop-overlay { background: rgba(0, 0, 0, 0.3); }

.drop-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  animation: drop-pulse 1.5s ease-in-out infinite;
}

.drop-hint-ring {
  width: 80px;
  height: 80px;
  border: 3px dashed var(--accent);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  animation: spin 4s linear infinite;
}

.drop-hint-icon { display: inline-flex; font-size: 32px; }

.drop-hint-text {
  font-size: 16px;
  font-weight: 600;
  color: #fff;
  letter-spacing: 0.5px;
}

@keyframes drop-pulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.03); }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* 拖放对话框 */
.drop-dialog {
  background: var(--bg-secondary);
  border: 1px solid var(--border-card);
  border-radius: 16px;
  padding: 28px 32px;
  max-width: 480px;
  width: 90%;
  display: flex;
  flex-direction: column;
  gap: 18px;
  box-shadow: var(--shadow-lg);
  animation: dialog-in 0.35s cubic-bezier(0.4, 0, 0.2, 1);
}

@keyframes dialog-in {
  from { transform: scale(0.92); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}

.drop-icon-wrap {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  margin: 0 auto;
}

.drop-icon { display: inline-flex; font-size: 24px; }

.drop-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
  text-align: center;
  margin: 0;
}

.drop-url-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 200px;
  overflow-y: auto;
  padding: 12px;
  background: var(--bg-card);
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
}

.drop-url-item { display: flex; align-items: center; gap: 8px; }

.drop-url-index {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.drop-url-text { font-size: 12px; color: var(--text-secondary); word-break: break-all; }

.drop-url-more {
  font-size: 11px;
  color: var(--text-muted);
  text-align: center;
  margin: 0;
  padding-top: 4px;
}

.drop-actions { display: flex; gap: 10px; justify-content: center; }

.overlay-enter-active { transition: opacity 0.25s ease; }
.overlay-leave-active { transition: opacity 0.2s ease; }
.overlay-enter-from,
.overlay-leave-to { opacity: 0; }

/* ============================================================
   剪贴板提示
   ============================================================ */
.clipboard-toast {
  position: fixed;
  top: 48px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 10001;
  animation: toast-in 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}

.clip-content {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 18px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-card);
  border-radius: 24px;
  box-shadow: var(--shadow-md);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  white-space: nowrap;
}

.clip-icon { color: var(--accent); flex-shrink: 0; display: flex; }
.clip-label { font-size: 12px; color: var(--text-secondary); flex-shrink: 0; }

.clip-url {
  font-size: 12px;
  color: var(--accent);
  font-weight: 500;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.clip-actions { display: flex; gap: 6px; flex-shrink: 0; }

@keyframes toast-in {
  from { transform: translateX(-50%) translateY(-12px); opacity: 0; }
  to { transform: translateX(-50%) translateY(0); opacity: 1; }
}

.clip-toast-enter-active { transition: all 0.35s cubic-bezier(0.4, 0, 0.2, 1); }
.clip-toast-leave-active { transition: all 0.2s ease; }
.clip-toast-enter-from { opacity: 0; transform: translateX(-50%) translateY(-12px); }
.clip-toast-leave-to { opacity: 0; transform: translateX(-50%) translateY(-8px); }

/* ============================================================
   响应式
   ============================================================ */
@media (max-width: 900px) {
  .home-layout { flex-direction: column; }
  .stats-panel {
    width: 100%;
    flex-direction: row;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px;
    border-right: none;
    border-bottom: 1px solid var(--border-subtle);
  }
  .stat-card { flex: 1; min-width: 140px; }
  .main-panel { padding: 12px 14px; }
  .dl-row { flex-wrap: wrap; gap: 8px; }
  .dl-file { flex: 1 1 100%; min-width: 100%; }
}
</style>
