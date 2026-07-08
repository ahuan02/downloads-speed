import { ElectronAPI } from '@electron-toolkit/preload'

interface DownloadTask {
  id: string
  url: string
  fileName: string
  savePath: string
  totalSize: number
  threadCount: number
  chunkSize: number
  progress: number
  downloadedBytes: number
  speed: number
  status: 'downloading' | 'paused' | 'completed' | 'failed' | 'merging'
  startTime: number
  lastUpdateTime: number
  error?: string
}

interface DownloadApi {
  getCpuCores: () => Promise<number>
  getDownloadDir: () => Promise<string>
  setDownloadDir: () => Promise<SetDirResult>
  startDownload: (id: string, url: string, threadCount: number) => Promise<void>
  pauseDownload: (id: string) => Promise<void>
  resumeDownload: (id: string) => Promise<void>
  cancelDownload: (id: string) => Promise<void>
  deleteFile: (id: string) => Promise<void>
  openFolder: (id: string) => Promise<{ success: boolean; exists: boolean; message?: string }>
  getTasks: () => Promise<DownloadTask[]>
  onTaskCreated: (callback: (task: DownloadTask) => void) => () => void
  onTaskUpdated: (callback: (task: DownloadTask) => void) => () => void
  onTaskRemoved: (callback: (id: string) => void) => () => void
}

declare global {
  interface Window {
    electron: ElectronAPI
    windowControls: {
      minimize: () => Promise<void>
      maximize: () => Promise<void>
      close: () => Promise<void>
      isMaximized: () => Promise<boolean>
      onMaximizeChange: (callback: (isMaximized: boolean) => void) => () => void
      isAlwaysOnTop: () => Promise<boolean>
      toggleAlwaysOnTop: () => Promise<boolean>
    }
    downloadApi: DownloadApi
    serverApi: {
      getStatus: () => Promise<{ status: string; host: string; port: number; error?: string }>
      connect: (url: string) => Promise<void>
      disconnect: () => Promise<void>
      sendMessage: (data: Record<string, unknown>) => Promise<boolean>
      ready: () => Promise<void>
      markShutdown: () => Promise<void>
      onStatusChange: (callback: (info: { status: string; host: string; port: number; error?: string }) => void) => () => void
      onMessage: (callback: (msg: Record<string, unknown>) => void) => () => void
    }
    dialogApi: {
      openImage: () => Promise<string | null>
    }
    networkApi: {
      getLanIp: () => Promise<string>
    }
  }
}
