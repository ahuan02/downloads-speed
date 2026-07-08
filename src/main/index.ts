import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join, extname, dirname } from 'path'
import { readFileSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { networkInterfaces } from 'os'
import icon from '../../resources/icon.png?asset'
import { downloadManager } from './downloadManager'
import { serverConnector } from './serverConnector'

// 将 userData 指向项目本地目录，避免 Windows 上磁盘缓存权限问题
if (is.dev) {
  const devDataPath = join(dirname(app.getPath('exe')), '..', '..', 'dev-cache')
  app.setPath('userData', devDataPath)
}

function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1000,
    height: 720,
    show: false,
    frame: false, // 去除默认标题栏
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // ---- 窗口控制 IPC ----
  ipcMain.handle('window:minimize', () => mainWindow.minimize())
  ipcMain.handle('window:maximize', () => {
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.handle('window:close', () => mainWindow.close())
  ipcMain.handle('window:isMaximized', () => mainWindow.isMaximized())

  mainWindow.on('maximize', () => mainWindow.webContents.send('window:maximizeChange', true))
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('window:maximizeChange', false))

  // 获取本机局域网 IP
  ipcMain.handle('network:getLanIp', () => getLanIp())

  // 窗口置顶
  ipcMain.handle('window:isAlwaysOnTop', () => mainWindow.isAlwaysOnTop())
  ipcMain.handle('window:toggleAlwaysOnTop', () => {
    const current = mainWindow.isAlwaysOnTop()
    mainWindow.setAlwaysOnTop(!current)
    return !current
  })

  // ---- 下载 IPC ----
  // 获取 CPU 核数
  ipcMain.handle('download:getCpuCores', () => downloadManager.cpuCores)

  // 开始下载
  ipcMain.handle('download:start', (_event, id: string, url: string, threadCount: number) => {
    console.log('[IPC] download:start 收到请求:', id, url.slice(0, 80))
    // 不 await，异步执行；但返回 id 表示请求已接收
    downloadManager.startDownload(id, url, threadCount).catch((err) =>
      console.error('[IPC] download:start 后台失败:', err.message)
    )
    return id
  })

  // 暂停
  ipcMain.handle('download:pause', (_event, id: string) => {
    downloadManager.pauseDownload(id)
  })

  // 恢复
  ipcMain.handle('download:resume', (_event, id: string) => {
    downloadManager.resumeDownload(id).catch(console.error)
  })

  // 取消
  ipcMain.handle('download:cancel', (_event, id: string) => {
    downloadManager.cancelDownload(id)
  })

  // 删除文件
  ipcMain.handle('download:deleteFile', (_event, id: string) => {
    downloadManager.deleteFile(id)
  })

  // 打开文件夹（返回结果让渲染层判断文件是否存在）
  ipcMain.handle('download:openFolder', (_event, id: string) => {
    return downloadManager.openFolder(id)
  })

  // 获取所有任务
  ipcMain.handle('download:getTasks', () => downloadManager.getTasks())

  // 获取下载目录
  ipcMain.handle('download:getDir', () => downloadManager.getDownloadDir())

  // 设置下载目录
  // 返回结构化结果：{ canceled, dir }，让渲染进程能区分"取消"和"切换成功"
  ipcMain.handle('download:setDir', async (): Promise<{ canceled: boolean; dir: string }> => {
    console.log('[IPC] download:setDir 开始')
    try {
      const win = BrowserWindow.getFocusedWindow() || mainWindow
      if (!win) {
        console.error('[IPC] 无可用的 BrowserWindow')
        throw new Error('窗口未就绪')
      }
      console.log('[IPC] 准备弹出目录选择对话框...')
      const result = await dialog.showOpenDialog(win, {
        title: '选择下载目录',
        properties: ['openDirectory', 'createDirectory']
      })
      console.log('[IPC] 对话框返回:', JSON.stringify(result))
      const currentDir = downloadManager.getDownloadDir()
      if (result.canceled) {
        console.log('[IPC] 用户取消了选择')
        return { canceled: true, dir: currentDir }
      }
      if (result.filePaths.length > 0) {
        console.log('[IPC] 用户选择了:', result.filePaths[0])
        downloadManager.setDownloadDir(result.filePaths[0])
        return { canceled: false, dir: downloadManager.getDownloadDir() }
      }
      return { canceled: true, dir: currentDir }
    } catch (err: any) {
      console.error('[IPC] 选择目录异常:', err.message, err.stack)
      throw err // 直接抛错，让 ipcMain.handle 把错误传到渲染进程
    }
  })

  // ---- 文件选择对话框 ----
  ipcMain.handle('dialog:openImage', async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
      title: '选择头像',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
      properties: ['openFile']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    try {
      const buffer = readFileSync(result.filePaths[0])
      const ext = extname(result.filePaths[0]).slice(1).replace('jpg', 'jpeg')
      return `data:image/${ext};base64,${buffer.toString('base64')}`
    } catch {
      return null
    }
  })

  // ---- 聊天服务端连接 IPC ----
  ipcMain.handle('server:getStatus', () => serverConnector.getStatusInfo())

  ipcMain.handle('server:connect', (_event, url: string) => {
    serverConnector.connect(url)
  })

  ipcMain.handle('server:disconnect', () => {
    serverConnector.disconnect()
  })

  ipcMain.handle('server:send', (_event, data: Record<string, unknown>) => {
    return serverConnector.send(data)
  })

  // renderer 注册好 message 监听器后调用，flush 缓冲区
  ipcMain.handle('server:ready', () => {
    serverConnector.markMessageListenerReady()
  })

  // 服务端主动关闭，标记禁止重连
  ipcMain.handle('server:markShutdown', () => {
    serverConnector.markServerShutdown()
  })

  // 服务端状态变化 → 通知渲染进程
  serverConnector.on('status-change', (info) => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('server:statusChange', info)
    }
  })

  // 服务端推送消息 → 通知渲染进程
  serverConnector.on('message', (msg) => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('server:message', msg)
    }
  })

  // 监听下载管理器事件，转发给渲染进程
  downloadManager.on('task:updated', (task) => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('download:taskUpdated', task)
    } else {
      console.warn('[Main] 窗口已销毁，丢弃 task:updated:', task.id)
    }
  })
  downloadManager.on('task:removed', (id) => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('download:taskRemoved', id)
    } else {
      console.warn('[Main] 窗口已销毁，丢弃 task:removed:', id)
    }
  })

  // HMR for renderer base on electron-vite cli.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // 页面加载完成后，由渲染进程发起连接（支持自定义地址）
}

/** 获取本机局域网 IPv4 地址 */
function getLanIp(): string {
  const interfaces = networkInterfaces()
  for (const [, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue
    for (const addr of addrs) {
      // 跳过内部回环地址和 IPv6
      if (addr.family === 'IPv4' && !addr.internal) {
        return addr.address
      }
    }
  }
  return '127.0.0.1'
}

// 禁用 GPU 着色器磁盘缓存，消除 Windows "拒绝访问" 错误
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.electron')

  // 启动时清理上次残留的临时分片文件
  downloadManager.cleanupOrphanTempFiles()

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.on('ping', () => console.log('pong'))

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // 退出前清理 WebSocket 连接，避免服务端残留连接导致内存泄漏
  serverConnector.disconnect()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
