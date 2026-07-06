import { ref, inject, type App, type InjectionKey, type Ref } from 'vue'

export type Locale = 'zh' | 'en'

export const messages: Record<Locale, Record<string, any>> = {
  zh: {
    app: {
      title: 'Downloads Speed'
    },
    nav: {
      download: '下载',
      chat: '聊天'
    },
    titlebar: {
      themeLight: '切换亮色主题',
      themeDark: '切换暗色主题',
      langToEn: 'Switch to English',
      langToZh: '切换中文',
      langLabel: '{lang}',
      pinOn: '取消置顶',
      pinOff: '窗口置顶',
      minimize: '最小化',
      restore: '还原',
      maximize: '最大化',
      close: '关闭'
    },
    home: {
      realTimeSpeed: '实时速度',
      downloading: '正在下载',
      completed: '已完成',
      totalSize: '下载总量',
      change: '更改',
      threads: '线程',
      placeholder: '粘贴下载链接，按 Enter 开始下载...',
      download: '下载',
      queue: '下载队列',
      tasks: '个任务',
      size: '大小',
      progress: '进度',
      speed: '速度',
      remaining: '剩余',
      paused: '已暂停',
      done: '已完成',
      failed: '失败',
      merging: '合并中',
      etaSeconds: '{seconds}s',
      etaMinutes: '{minutes}m {seconds}s',
      etaHours: '{hours}h {minutes}m',
      resume: '恢复',
      pause: '暂停',
      openFolder: '打开文件夹',
      delete: '删除',
      confirmDelete: '确定要删除此记录吗？',
      cancel: '取消',
      confirmCancel: '确定要取消此下载吗？',
      ready: '准备就绪',
      readyDesc: '粘贴链接或拖放文件到窗口开始高速下载',
      dropTitle: '检测到 {count} 个下载链接',
      dropMore: '... 还有 {count} 个链接',
      confirmAll: '确认全部下载',
      dropCancel: '取消',
      dropHint: '释放文件或链接开始下载',
      clipboardDetected: '剪贴板检测到链接：',
      clipboardDownload: '下载',
      clipboardIgnore: '忽略',
      noValidUrl: '未检测到有效的下载链接',
      apiNotReady: '下载 API 未就绪，请重启应用',
      dirChanged: '下载目录已切换为：{dir}',
      dirChangeFailed: '选择目录失败: {msg}',
      unknownError: '未知错误',
      fileNotFound: '文件不存在，可能已被手动删除'
    },
    status: {
      downloading: '下载中',
      completed: '已完成',
      paused: '已暂停',
      failed: '失败',
      merging: '合并中'
    }
  },
  en: {
    app: {
      title: 'Downloads Speed'
    },
    nav: {
      download: 'Download',
      chat: 'Chat'
    },
    titlebar: {
      themeLight: 'Switch to light theme',
      themeDark: 'Switch to dark theme',
      langToEn: 'Switch to English',
      langToZh: 'Switch to Chinese',
      langLabel: '{lang}',
      pinOn: 'Unpin',
      pinOff: 'Always on Top',
      minimize: 'Minimize',
      restore: 'Restore',
      maximize: 'Maximize',
      close: 'Close'
    },
    home: {
      realTimeSpeed: 'Real-time Speed',
      downloading: 'Downloading',
      completed: 'Completed',
      totalSize: 'Total Size',
      change: 'Change',
      threads: 'Threads',
      placeholder: 'Paste link and press Enter to start...',
      download: 'Download',
      queue: 'Queue',
      tasks: 'tasks',
      size: 'Size',
      progress: 'Progress',
      speed: 'Speed',
      remaining: 'Remaining',
      paused: 'Paused',
      done: 'Completed',
      failed: 'Failed',
      merging: 'Merging',
      etaSeconds: '{seconds}s',
      etaMinutes: '{minutes}m {seconds}s',
      etaHours: '{hours}h {minutes}m',
      resume: 'Resume',
      pause: 'Pause',
      openFolder: 'Open Folder',
      delete: 'Delete',
      confirmDelete: 'Delete this record?',
      cancel: 'Cancel',
      confirmCancel: 'Cancel this download?',
      ready: 'Ready',
      readyDesc: 'Paste a link or drop files to start high-speed download',
      dropTitle: 'Detected {count} download links',
      dropMore: '... and {count} more links',
      confirmAll: 'Download All',
      dropCancel: 'Cancel',
      dropHint: 'Drop files or links to start download',
      clipboardDetected: 'Clipboard link detected:',
      clipboardDownload: 'Download',
      clipboardIgnore: 'Ignore',
      noValidUrl: 'No valid download link detected',
      apiNotReady: 'Download API is not ready, please restart the app',
      dirChanged: 'Download directory changed to: {dir}',
      dirChangeFailed: 'Failed to select directory: {msg}',
      unknownError: 'Unknown error',
      fileNotFound: 'File not found, may have been manually deleted'
    },
    status: {
      downloading: 'Downloading',
      completed: 'Completed',
      paused: 'Paused',
      failed: 'Failed',
      merging: 'Merging'
    }
  }
}

export const locale: Ref<Locale> = ref('zh')

export function t(key: string, params?: Record<string, string | number>): string {
  const keys = key.split('.')
  let value: any = messages[locale.value]
  for (const k of keys) {
    value = value?.[k]
  }
  if (typeof value !== 'string') return key
  if (!params) return value
  return value.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? `{${k}}`))
}

export const I18nLocaleKey: InjectionKey<Ref<Locale>> = Symbol('locale')
export const I18nTKey: InjectionKey<typeof t> = Symbol('t')

export const i18nPlugin = {
  install(app: App) {
    app.provide(I18nLocaleKey, locale)
    app.provide(I18nTKey, t)
  }
}

export function useI18n() {
  return {
    locale: inject(I18nLocaleKey, locale),
    t: inject(I18nTKey, t)
  }
}
