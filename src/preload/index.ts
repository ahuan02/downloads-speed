import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// ==================== 类型 ====================
interface SetDirResult {
  canceled: boolean
  dir: string
}

// 窗口控制 API
const windowControls = {
  minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  maximize: (): Promise<void> => ipcRenderer.invoke('window:maximize'),
  close: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
  onMaximizeChange: (callback: (isMaximized: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isMaximized: boolean): void =>
      callback(isMaximized)
    ipcRenderer.on('window:maximizeChange', handler)
    return () => {
      ipcRenderer.removeListener('window:maximizeChange', handler)
    }
  },
  isAlwaysOnTop: (): Promise<boolean> => ipcRenderer.invoke('window:isAlwaysOnTop'),
  toggleAlwaysOnTop: (): Promise<boolean> => ipcRenderer.invoke('window:toggleAlwaysOnTop')
}

// 服务端连接状态 API
const serverStatusApi = {
  getStatus: (): Promise<{ status: string; host: string; port: number; error?: string }> =>
    ipcRenderer.invoke('server:getStatus'),
  connect: (url: string): Promise<void> => ipcRenderer.invoke('server:connect', url),
  disconnect: (): Promise<void> => ipcRenderer.invoke('server:disconnect'),
  sendMessage: (data: Record<string, unknown>): Promise<boolean> =>
    ipcRenderer.invoke('server:send', data),
  ready: (): Promise<void> => ipcRenderer.invoke('server:ready'),
  markShutdown: (): Promise<void> => ipcRenderer.invoke('server:markShutdown'),
  onStatusChange: (callback: (info: { status: string; host: string; port: number; error?: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { status: string; host: string; port: number; error?: string }): void => callback(info)
    ipcRenderer.on('server:statusChange', handler)
    return () => { ipcRenderer.removeListener('server:statusChange', handler) }
  },
  onMessage: (callback: (msg: Record<string, unknown>) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, msg: Record<string, unknown>): void => callback(msg)
    ipcRenderer.on('server:message', handler)
    return () => { ipcRenderer.removeListener('server:message', handler) }
  }
}

// 下载 API
const downloadApi = {
  getCpuCores: (): Promise<number> => ipcRenderer.invoke('download:getCpuCores'),
  getDownloadDir: (): Promise<string> => ipcRenderer.invoke('download:getDir'),
  setDownloadDir: (): Promise<SetDirResult> => ipcRenderer.invoke('download:setDir'),
  startDownload: (id: string, url: string, threadCount: number): Promise<void> =>
    ipcRenderer.invoke('download:start', id, url, threadCount),
  pauseDownload: (id: string): Promise<void> => ipcRenderer.invoke('download:pause', id),
  resumeDownload: (id: string): Promise<void> => ipcRenderer.invoke('download:resume', id),
  cancelDownload: (id: string): Promise<void> => ipcRenderer.invoke('download:cancel', id),
  deleteFile: (id: string): Promise<void> => ipcRenderer.invoke('download:deleteFile', id),
  openFolder: (id: string): Promise<{ success: boolean; exists: boolean; message?: string }> => ipcRenderer.invoke('download:openFolder', id),
  getTasks: (): Promise<DownloadTask[]> => ipcRenderer.invoke('download:getTasks'),

  // 事件监听（main → renderer）
  onTaskCreated: (callback: (task: DownloadTask) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, task: DownloadTask): void => callback(task)
    ipcRenderer.on('download:taskCreated', handler)
    return () => ipcRenderer.removeListener('download:taskCreated', handler)
  },
  onTaskUpdated: (callback: (task: DownloadTask) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, task: DownloadTask): void => callback(task)
    ipcRenderer.on('download:taskUpdated', handler)
    return () => ipcRenderer.removeListener('download:taskUpdated', handler)
  },
  onTaskRemoved: (callback: (id: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, id: string): void => callback(id)
    ipcRenderer.on('download:taskRemoved', handler)
    return () => ipcRenderer.removeListener('download:taskRemoved', handler)
  }
}

// 下载任务类型
export interface DownloadTask {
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

export interface DownloadApi {
  getCpuCores: () => Promise<number>
  getDownloadDir: () => Promise<string>
  setDownloadDir: () => Promise<SetDirResult>
  startDownload: (id: string, url: string, threadCount: number) => Promise<void>
  pauseDownload: (id: string) => Promise<void>
  resumeDownload: (id: string) => Promise<void>
  cancelDownload: (id: string) => Promise<void>
  deleteFile: (id: string) => Promise<void>
  openFolder: (id: string) => Promise<void>
  getTasks: () => Promise<DownloadTask[]>
  onTaskCreated: (callback: (task: DownloadTask) => void) => () => void
  onTaskUpdated: (callback: (task: DownloadTask) => void) => () => void
  onTaskRemoved: (callback: (id: string) => void) => () => void
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('windowControls', windowControls)
    contextBridge.exposeInMainWorld('downloadApi', downloadApi)
    contextBridge.exposeInMainWorld('serverApi', serverStatusApi)
    contextBridge.exposeInMainWorld('networkApi', {
      getLanIp: (): Promise<string> => ipcRenderer.invoke('network:getLanIp')
    })
    contextBridge.exposeInMainWorld('dialogApi', {
      openImage: (): Promise<string | null> => ipcRenderer.invoke('dialog:openImage')
    })
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore
  window.electron = electronAPI
  // @ts-ignore
  window.windowControls = windowControls
  // @ts-ignore
  window.downloadApi = downloadApi
  // @ts-ignore
  window.serverApi = serverStatusApi
  // @ts-ignore
  window.networkApi = {
    getLanIp: (): Promise<string> => ipcRenderer.invoke('network:getLanIp')
  }
  // @ts-ignore
  window.dialogApi = {
    openImage: (): Promise<string | null> => ipcRenderer.invoke('dialog:openImage')
  }
}
