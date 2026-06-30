<script setup lang="ts">
import { ref, computed } from 'vue'

const downloadUrl = ref('')
const downloadList = ref([
  { id: 1, name: 'Visual Studio Code Setup.exe', url: 'https://example.com/vscode.exe', size: '86.2 MB', progress: 78, speed: '4.2 MB/s', status: 'downloading', eta: '12s' },
  { id: 2, name: 'ubuntu-24.04-desktop-amd64.iso', url: 'https://example.com/ubuntu.iso', size: '2.4 GB', progress: 45, speed: '8.1 MB/s', status: 'downloading', eta: '3m 20s' },
  { id: 3, name: 'node-v20.11.0-x64.msi', url: 'https://example.com/node.msi', size: '28.5 MB', progress: 100, speed: '15.3 MB/s', status: 'completed', eta: '-' },
  { id: 4, name: 'Postman-win64-Setup.exe', url: 'https://example.com/postman.exe', size: '132 MB', progress: 0, speed: '-', status: 'paused', eta: '-' }
])

const stats = computed(() => {
  const active = downloadList.value.filter(d => d.status === 'downloading')
  const completed = downloadList.value.filter(d => d.status === 'completed')
  const totalSize = '3.6 GB'
  const currentSpeed = active.length > 0 ? '12.3 MB/s' : '0 B/s'
  return {
    speed: currentSpeed,
    active: active.length,
    completed: completed.length,
    totalSize
  }
})

const statusText = (status: string): string => {
  const map: Record<string, string> = {
    downloading: '下载中',
    completed: '已完成',
    paused: '已暂停',
    failed: '失败'
  }
  return map[status] || status
}

const statusClass = (status: string): string => `status-${status}`

const handleAddDownload = (): void => {
  if (!downloadUrl.value.trim()) return
  const name = downloadUrl.value.split('/').pop() || '未命名文件'
  downloadList.value.unshift({
    id: Date.now(),
    name,
    url: downloadUrl.value,
    size: '未知',
    progress: 0,
    speed: '-',
    status: 'downloading',
    eta: '计算中...'
  })
  downloadUrl.value = ''
}
</script>

<template>
  <div class="home">
    <!-- 顶部统计数据 -->
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-icon speed">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
          </svg>
        </div>
        <div class="stat-info">
          <span class="stat-value">{{ stats.speed }}</span>
          <span class="stat-label">实时速度</span>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon active">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
        </div>
        <div class="stat-info">
          <span class="stat-value">{{ stats.active }}</span>
          <span class="stat-label">正在下载</span>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon completed">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </svg>
        </div>
        <div class="stat-info">
          <span class="stat-value">{{ stats.completed }}</span>
          <span class="stat-label">已完成</span>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon total">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="6" x2="12" y2="12" />
            <line x1="12" y1="12" x2="16" y2="14" />
          </svg>
        </div>
        <div class="stat-info">
          <span class="stat-value">{{ stats.totalSize }}</span>
          <span class="stat-label">下载总量</span>
        </div>
      </div>
    </div>

    <!-- 新建下载 -->
    <div class="input-section">
      <div class="input-wrapper">
        <svg class="input-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
        <input
          v-model="downloadUrl"
          type="text"
          placeholder="粘贴下载链接，按 Enter 开始下载..."
          class="download-input"
          @keyup.enter="handleAddDownload"
        />
        <button class="btn-add" @click="handleAddDownload">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>新建下载</span>
        </button>
      </div>
    </div>

    <!-- 下载列表 -->
    <div class="download-list">
      <div class="list-header">
        <span class="col-name">文件名</span>
        <span class="col-size">大小</span>
        <span class="col-progress">进度</span>
        <span class="col-speed">速度</span>
        <span class="col-status">状态</span>
      </div>
      <div class="list-body">
        <div
          v-for="item in downloadList"
          :key="item.id"
          class="download-item"
        >
          <div class="col-name">
            <div class="file-icon">
              <svg v-if="item.name.endsWith('.iso')" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
              <svg v-else width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
            </div>
            <span class="file-name" :title="item.name">{{ item.name }}</span>
          </div>
          <span class="col-size">{{ item.size }}</span>
          <div class="col-progress">
            <div class="progress-bar">
              <div
                class="progress-fill"
                :class="item.status"
                :style="{ width: item.progress + '%' }"
              />
            </div>
            <span class="progress-text">{{ item.progress }}%</span>
          </div>
          <span class="col-speed">{{ item.speed }}</span>
          <span class="col-status">
            <span class="status-badge" :class="statusClass(item.status)">
              {{ statusText(item.status) }}
            </span>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.home {
  width: 100%;
  height: calc(100vh - 36px);
  padding: 24px 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  overflow-y: auto;
}

/* ========== 统计卡片 ========== */
.stats-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16px;
}

.stat-card {
  background: var(--ev-c-black-soft);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  padding: 18px 20px;
  display: flex;
  align-items: center;
  gap: 14px;
  transition: border-color 0.2s, transform 0.2s;
}

.stat-card:hover {
  border-color: rgba(255, 255, 255, 0.12);
  transform: translateY(-1px);
}

.stat-icon {
  width: 46px;
  height: 46px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.stat-icon.speed {
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.2), rgba(99, 102, 241, 0.1));
  color: #818cf8;
}

.stat-icon.active {
  background: linear-gradient(135deg, rgba(34, 197, 94, 0.2), rgba(34, 197, 94, 0.1));
  color: #4ade80;
}

.stat-icon.completed {
  background: linear-gradient(135deg, rgba(14, 165, 233, 0.2), rgba(14, 165, 233, 0.1));
  color: #38bdf8;
}

.stat-icon.total {
  background: linear-gradient(135deg, rgba(244, 114, 182, 0.2), rgba(244, 114, 182, 0.1));
  color: #f472b6;
}

.stat-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat-value {
  font-size: 20px;
  font-weight: 700;
  color: var(--ev-c-text-1);
  letter-spacing: -0.3px;
}

.stat-label {
  font-size: 12px;
  color: var(--ev-c-text-3);
  font-weight: 500;
}

/* ========== 输入区域 ========== */
.input-section {
  flex-shrink: 0;
}

.input-wrapper {
  display: flex;
  align-items: center;
  gap: 0;
  background: var(--ev-c-black-soft);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  overflow: hidden;
  transition: border-color 0.2s;
}

.input-wrapper:focus-within {
  border-color: rgba(99, 102, 241, 0.4);
}

.input-icon {
  margin-left: 16px;
  color: var(--ev-c-text-3);
  flex-shrink: 0;
}

.download-input {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--ev-c-text-1);
  padding: 14px 12px;
  font-size: 14px;
  outline: none;
  font-family: inherit;
}

.download-input::placeholder {
  color: var(--ev-c-text-3);
}

.btn-add {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 20px;
  margin: 5px 5px 5px 0;
  border: none;
  border-radius: 9px;
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 0.2s;
  font-family: inherit;
}

.btn-add:hover {
  opacity: 0.9;
}

/* ========== 下载列表 ========== */
.download-list {
  flex: 1;
  background: var(--ev-c-black-soft);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
}

.list-header {
  display: flex;
  align-items: center;
  padding: 12px 20px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  font-size: 11px;
  font-weight: 600;
  color: var(--ev-c-text-3);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  gap: 16px;
}

.list-body {
  flex: 1;
  overflow-y: auto;
}

.list-body::-webkit-scrollbar {
  width: 4px;
}

.list-body::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.1);
  border-radius: 2px;
}

.download-item {
  display: flex;
  align-items: center;
  padding: 14px 20px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.03);
  transition: background 0.15s;
  gap: 16px;
}

.download-item:hover {
  background: rgba(255, 255, 255, 0.03);
}

.download-item:last-child {
  border-bottom: none;
}

.col-name {
  flex: 2.5;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.col-size {
  flex: 0.8;
  font-size: 13px;
  color: var(--ev-c-text-2);
  text-align: right;
}

.col-progress {
  flex: 1.5;
  display: flex;
  align-items: center;
  gap: 10px;
}

.col-speed {
  flex: 0.8;
  font-size: 13px;
  color: var(--ev-c-text-2);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.col-status {
  flex: 0.8;
  display: flex;
  justify-content: flex-end;
}

.file-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--ev-c-text-2);
}

.file-name {
  font-size: 13px;
  color: var(--ev-c-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 500;
}

/* 进度条 */
.progress-bar {
  flex: 1;
  height: 6px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.4s ease;
}

.progress-fill.downloading {
  background: linear-gradient(90deg, #6366f1, #8b5cf6);
}

.progress-fill.completed {
  background: linear-gradient(90deg, #22c55e, #4ade80);
}

.progress-fill.paused {
  background: rgba(255, 255, 255, 0.15);
}

.progress-text {
  font-size: 12px;
  color: var(--ev-c-text-3);
  font-variant-numeric: tabular-nums;
  width: 36px;
  text-align: right;
}

/* 状态标签 */
.status-badge {
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 20px;
  font-weight: 600;
  letter-spacing: 0.3px;
}

.status-downloading {
  background: rgba(99, 102, 241, 0.15);
  color: #a5b4fc;
}

.status-completed {
  background: rgba(34, 197, 94, 0.15);
  color: #4ade80;
}

.status-paused {
  background: rgba(255, 255, 255, 0.06);
  color: var(--ev-c-text-3);
}

.status-failed {
  background: rgba(239, 68, 68, 0.15);
  color: #f87171;
}
</style>
