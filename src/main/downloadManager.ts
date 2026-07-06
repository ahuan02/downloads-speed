import { EventEmitter } from 'events'
import https from 'https'
import http from 'http'
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import os from 'os'

// ==================== 类型定义 ====================

export type DownloadStatus = 'downloading' | 'paused' | 'completed' | 'failed' | 'merging'

export interface ChunkInfo {
  index: number
  start: number
  end: number
  downloaded: number
}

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
  status: DownloadStatus
  chunks: ChunkInfo[]
  startTime: number
  lastUpdateTime: number
  error?: string
  /** 暂停前已下载的字节数（用于 resume 后恢复累计计算） */
  _pausedBytes: number
  /**
   * 下载运行代际计数器。每次 startDownload/resumeDownload 都会 +1。
   * 用于识别旧一轮的 Promise 回调/合并逻辑是否已过时，防止 暂停→恢复 快速点击时
   * 两轮 resumeDownload 的合并逻辑同时执行导致文件损坏。
   */
  _runId: number
}

interface ActiveChunk {
  request: http.ClientRequest
  writeStream: fs.WriteStream
  tempPath: string
  chunkIndex: number
  downloaded: number
}

// ==================== 下载管理器 ====================

export class DownloadManager extends EventEmitter {
  private tasks: Map<string, DownloadTask> = new Map()
  private activeDownloads: Map<string, ActiveChunk[]> = new Map()
  private downloadDir: string

  constructor() {
    super()
    this.downloadDir = path.join(app.getPath('downloads'), 'DownloadsSpeed')
    if (!fs.existsSync(this.downloadDir)) {
      fs.mkdirSync(this.downloadDir, { recursive: true })
    }
  }

  // ---- 启动时清理遗留的临时分片文件 ----
  // 用于清理上次应用关闭时未正常合并/未正常取消的 .tmp 残留
  cleanupOrphanTempFiles(): void {
    try {
      if (!fs.existsSync(this.downloadDir)) return
      const files = fs.readdirSync(this.downloadDir)
      let cleaned = 0
      for (const name of files) {
        // 匹配模式：.{任意id}_{数字}.tmp，例如 .dl_1234567890_abc_0.tmp
        if (/^\..+_\d+\.tmp$/.test(name)) {
          const fullPath = path.join(this.downloadDir, name)
          try {
            fs.unlinkSync(fullPath)
            cleaned++
            console.log(`[Download] 清理遗留临时文件: ${name}`)
          } catch (err: any) {
            console.warn(`[Download] 清理失败 ${name}: ${err.message}`)
          }
        }
      }
      if (cleaned > 0) {
        console.log(`[Download] 启动清理完成，共删除 ${cleaned} 个遗留临时文件`)
      }
    } catch (err: any) {
      console.error(`[Download] 启动清理异常: ${err.message}`)
    }
  }

  get cpuCores(): number {
    return os.cpus().length
  }

  getDownloadDir(): string {
    return this.downloadDir
  }

  setDownloadDir(dir: string): void {
    this.downloadDir = dir
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true })
        console.log('[DownloadManager] 自动创建目录:', dir)
      } catch (err: any) {
        console.error('[DownloadManager] 创建目录失败:', dir, err.message)
        throw new Error(`无法创建下载目录: ${err.message}`)
      }
    }
  }

  // ---- 获取文件大小 ----
  private getFileSize(
    url: string,
    redirectCount: number = 0
  ): Promise<{ size: number; fileName: string; supportsRange: boolean }> {
    return new Promise((resolve, reject) => {
      if (redirectCount > 5) {
        reject(new Error('重定向次数过多'))
        return
      }

      const parsed = new URL(url)
      const mod = parsed.protocol === 'https:' ? https : http

      const req = mod.request(
        url,
        {
          method: 'HEAD',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) DownloadsSpeed/1.0',
            Accept: '*/*'
          },
          // GitHub 可能需要忽略证书问题（某些环境下）
          rejectUnauthorized: false
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            // 处理重定向链
            const redirectUrl = new URL(res.headers.location, url).href
            console.log(`[Download] HEAD 重定向 (${redirectCount + 1}): ${redirectUrl.slice(0, 80)}`)
            this.getFileSize(redirectUrl, redirectCount + 1).then(resolve).catch(reject)
            return
          }

          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(`HTTP ${res.statusCode}: 无法获取文件信息`))
            return
          }

          const size = parseInt(res.headers['content-length'] || '0', 10)
          const acceptRanges = res.headers['accept-ranges'] === 'bytes'

          // 从 URL 提取文件名
          let fileName = 'download'
          const urlPath = parsed.pathname
          if (urlPath) {
            const segments = urlPath.split('/').filter(Boolean)
            if (segments.length > 0) {
              fileName = decodeURIComponent(segments[segments.length - 1])
            }
          }

          // 从 Content-Disposition 获取文件名
          const disposition = res.headers['content-disposition']
          if (disposition) {
            const match = disposition.match(/filename\*?=(?:UTF-8'')?([^;\s]+)/i)
            if (match) {
              fileName = decodeURIComponent(match[1].replace(/"/g, ''))
            }
          }

          resolve({ size, fileName, supportsRange: acceptRanges })
        }
      )

      req.on('error', (err: NodeJS.ErrnoException) => {
        console.error(`[Download] HEAD 请求失败: ${err.message}`)
        reject(err)
      })
      req.setTimeout(15000, () => {
        req.destroy()
        reject(new Error('获取文件信息超时（15s）'))
      })
      req.end()
    })
  }

  // ---- 开始下载 ----
  async startDownload(
    id: string,
    url: string,
    threadCount: number = 4
  ): Promise<void> {
    // 先立即创建任务（占位），让 UI 立刻显示
    const fileName = url.split('/').pop() || '下载文件'
    const placeholderTask: DownloadTask = {
      id,
      url,
      fileName,
      savePath: path.join(this.downloadDir, fileName),
      totalSize: 0,
      threadCount,
      chunkSize: 0,
      progress: 0,
      downloadedBytes: 0,
      speed: 0,
      status: 'downloading',
      chunks: [],
      startTime: Date.now(),
      lastUpdateTime: Date.now(),
      _pausedBytes: 0,
      _runId: 0
    }

    this.tasks.set(id, placeholderTask)
    // 不 emit task:created；渲染进程自己推送占位，避免双推导致列表时序错乱

    try {
      const { size: totalSize, fileName: realFileName, supportsRange } = await this.getFileSize(url)

      // 如果不支持 Range，则使用单线程
      // 下载线程是 I/O 密集型（HTTP 连接），不是 CPU 密集型，不需要绑 CPU 核心数
      const effectiveThreads = supportsRange ? Math.min(threadCount, 256) : 1
      const chunkSize = totalSize > 0 ? Math.ceil(totalSize / effectiveThreads) : 0

      // 确保文件名不重复
      const ext = path.extname(realFileName)
      const baseName = path.basename(realFileName, ext)
      let finalFileName = realFileName
      let savePath = path.join(this.downloadDir, finalFileName)
      let counter = 1
      while (fs.existsSync(savePath)) {
        finalFileName = `${baseName} (${counter})${ext}`
        savePath = path.join(this.downloadDir, finalFileName)
        counter++
      }

      const chunks: ChunkInfo[] = []
      for (let i = 0; i < effectiveThreads; i++) {
        const start = i * chunkSize
        const end = i === effectiveThreads - 1 ? totalSize - 1 : (i + 1) * chunkSize - 1
        chunks.push({ index: i, start, end, downloaded: 0 })
      }

      // 用真实数据更新占位任务
      const task = this.tasks.get(id)!
      task.fileName = finalFileName
      task.savePath = savePath
      task.totalSize = totalSize
      task.threadCount = effectiveThreads
      task.chunkSize = chunkSize
      task.chunks = chunks
      this.emit('task:updated', task)

      console.log(
        `[Download] 开始下载: ${finalFileName}, 大小=${totalSize}bytes, 线程=${effectiveThreads}`
      )

      // 🔒 下载前确保目标目录存在（防止 setDownloadDir 后目录被手动删除）
      const targetDir = path.dirname(savePath)
      if (!fs.existsSync(targetDir)) {
        try {
          fs.mkdirSync(targetDir, { recursive: true })
          console.log('[DownloadManager] 下载前自动创建目录:', targetDir)
        } catch (err: any) {
          throw new Error(`无法创建下载目录 "${targetDir}": ${err.message}`)
        }
      }

      // ★ 新的下载运行周期，递增代际
      task._runId = (task._runId || 0) + 1
      const myRunId = task._runId

      // 开始下载每个分片
      const activeChunks: ActiveChunk[] = []
      this.activeDownloads.set(id, activeChunks)

      const downloadPromises = chunks
        .filter((c) => c.start < c.end || totalSize === 0)
        .map((chunk) => this.downloadChunk(task, chunk, activeChunks))

      await Promise.all(downloadPromises)

      // ★ 检查是否被新一轮操作取代
      if (task._runId !== myRunId) {
        console.log(`[Download] start: 运行代际不匹配(${myRunId}→${task._runId}), 已被取代, 退出`)
        return
      }

      // 检查是否全部完成
      const currentTask = this.tasks.get(id)
      console.log(`[Download] start: Promise.all完成, status=${currentTask?.status}, chunks=`,
        currentTask?.chunks.map(c => `[${c.index}] start=${c.start} end=${c.end}`))
      if (currentTask && currentTask.status === 'downloading') {
        // 验证所有分片是否真的下载完成
        const incompleteChunks = currentTask.chunks.filter(c => c.downloaded <= c.end)
        if (incompleteChunks.length > 0) {
          console.warn(`[Download] start: ${incompleteChunks.length} 个分片不完整，跳过合并:`,
            incompleteChunks.map(c => `[${c.index}] downloaded=${c.downloaded} end=${c.end}`))
          currentTask.status = 'paused'
          this.emit('task:updated', currentTask)
          return
        }

        // 合并文件
        if (effectiveThreads > 1) {
          currentTask.status = 'merging'
          this.emit('task:updated', currentTask)
          await this.mergeChunks(currentTask)
        } else {
          // 单线程不需要合并（temp文件重命名）
          const tempPath = path.join(this.downloadDir, `.${id}_0.tmp`)
          if (fs.existsSync(tempPath)) {
            fs.renameSync(tempPath, currentTask.savePath)
          }
        }

        currentTask.status = 'completed'
        currentTask.progress = 100
        currentTask.speed = 0
        this.emit('task:updated', currentTask)
      }
    } catch (err: any) {
      const task = this.tasks.get(id)
      if (task) {
        task.status = 'failed'
        task.error = err.message || String(err)
        task.speed = 0
        console.error(`[Download] 下载失败 (${id}):`, task.error)
        this.emit('task:updated', { ...task })
      }
      // 清理活跃连接但不删除任务（让用户看到失败状态）
      const active = this.activeDownloads.get(id)
      if (active) {
        active.forEach((chunk) => {
          try { chunk.request.destroy() } catch { /* ignore */ }
          try { chunk.writeStream.close() } catch { /* ignore */ }
        })
        this.activeDownloads.delete(id)
      }
    }
  }

  // ---- 下载单个分片 ----
  private downloadChunk(
    task: DownloadTask,
    chunk: ChunkInfo,
    activeChunks: ActiveChunk[],
    redirectCount: number = 0
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (redirectCount > 10) {
        reject(new Error(`Chunk ${chunk.index}: 重定向次数过多`))
        return
      }

      const originalStart = chunk.index * task.chunkSize
      const tempPath = path.join(this.downloadDir, `.${task.id}_${chunk.index}.tmp`)
      // 断点续传：如果临时文件已存在（暂停→恢复场景），则追加写；否则新建
      const appendMode = fs.existsSync(tempPath)
      const writeStream = fs.createWriteStream(tempPath, { flags: appendMode ? 'a' : 'w' })

      let downloaded = 0
      let ac: ActiveChunk | null = null
      let finished = false
      // 当前下载运行代际，用于 finish 中判断回调是否过时
      const myRunId = task._runId

      // 安全结束：只调用一次 resolve，确保 writeStream 被正确关闭
      const finish = (err?: Error): void => {
        if (finished) return
        finished = true
        if (ac) {
          const idx = activeChunks.indexOf(ac)
          if (idx !== -1) activeChunks.splice(idx, 1)
          ac = null
        }
        // 只有在当前 runId 依然有效时才更新 chunk 状态
        // 防止旧一轮 downloadChunk 的回调覆盖新一轮的 downloaded 值
        if (task._runId === myRunId) {
          const fileBytes = originalStart + writeStream.bytesWritten
          chunk.downloaded = Math.max(chunk.downloaded, fileBytes)
        }
        if (err) reject(err)
        else resolve()
      }

      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) DownloadsSpeed/1.0',
        Accept: '*/*'
      }
      if (task.totalSize > 0) {
        headers['Range'] = `bytes=${chunk.start}-${chunk.end}`
      }

      const makeRequest = (url: string, rc: number): void => {
        const parsed = new URL(url)
        const mod = parsed.protocol === 'https:' ? https : http

        const req = mod.get(
          url,
          {
            headers,
            rejectUnauthorized: false
          },
          (res) => {
            // 处理重定向
            if (
              res.statusCode &&
              res.statusCode >= 300 &&
              res.statusCode < 400 &&
              res.headers.location
            ) {
              const redirectUrl = new URL(res.headers.location, url).href
              res.resume() // 消费响应体
              makeRequest(redirectUrl, rc + 1)
              return
            }

            if (res.statusCode && res.statusCode >= 400) {
              writeStream.destroy()
              finish(new Error(`Chunk ${chunk.index}: HTTP ${res.statusCode}`))
              return
            }

            ac = {
              request: req,
              writeStream,
              tempPath,
              chunkIndex: chunk.index,
              downloaded: 0
            }
            activeChunks.push(ac)

            res.on('data', (data: Buffer) => {
              if (task.status === 'paused') {
                req.destroy()
                // 关闭写流，让缓冲区刷入磁盘后再 resolve
                writeStream.end(() => finish())
                return
              }
              downloaded += data.length
              chunk.downloaded = chunk.start + downloaded
              ac!.downloaded = downloaded
              this.updateProgress(task)
              writeStream.write(data)
            })

            res.on('end', () => {
              // 正常结束：关闭写流，回调中 finish
              writeStream.end(() => finish())
            })

            res.on('error', (err) => {
              if (task.status === 'paused') {
                writeStream.end(() => finish())
                return
              }
              writeStream.destroy()
              finish(err)
            })
          }
        )

        req.on('error', (err: NodeJS.ErrnoException) => {
          if (task.status === 'paused') {
            writeStream.end(() => finish())
            return
          }
          writeStream.destroy()
          finish(err)
        })

        req.setTimeout(60000, () => {
          if (task.status === 'paused') {
            writeStream.end(() => finish())
            return
          }
          req.destroy()
          writeStream.destroy()
          finish(new Error(`Chunk ${chunk.index}: 下载超时（60s）`))
        })
      }

      makeRequest(task.url, redirectCount)
    })
  }

  // ---- 更新进度 ----
  // 每个任务独立的节流时间戳（防止多任务互相抢占 200ms 窗口）
  private lastEmitTimeMap = new Map<string, number>()

  private updateProgress(task: DownloadTask): void {
    // 统计当前所有分片新下载的字节数
    let newBytes = 0
    for (const c of task.chunks) {
      newBytes += Math.max(0, c.downloaded - c.start)
    }

    // 总下载量 = 暂停前累计 + 当前新下载
    const totalDownloaded = task._pausedBytes + newBytes
    task.downloadedBytes = totalDownloaded
    task.progress =
      task.totalSize > 0 ? Math.min(100, Math.round((totalDownloaded / task.totalSize) * 100)) : 0

    // 基于总时间计算实时平均速度
    const now = Date.now()
    const elapsed = (now - task.startTime) / 1000
    task.speed = elapsed > 0 ? totalDownloaded / elapsed : 0
    task.lastUpdateTime = now

    // 限制发送频率 (每 200ms)，按任务独立节流
    const lastEmit = this.lastEmitTimeMap.get(task.id) || 0
    if (now - lastEmit > 200) {
      this.lastEmitTimeMap.set(task.id, now)
      this.emit('task:updated', { ...task })
    }
  }

  // ---- 合并分片文件 ----
  private mergeChunks(task: DownloadTask): Promise<void> {
    return new Promise((resolve, reject) => {
      const writeStream = fs.createWriteStream(task.savePath)
      let current = 0
      let totalMerged = 0
      const tempFiles: string[] = []

      // 合并前校验各分片文件大小
      for (let i = 0; i < task.threadCount; i++) {
        const tp = path.join(this.downloadDir, `.${task.id}_${i}.tmp`)
        if (fs.existsSync(tp)) {
          const sz = fs.statSync(tp).size
          console.log(`[Download] merge: 分片[${i}] 大小=${sz}, chunk=${JSON.stringify(task.chunks[i])}`)
        } else {
          console.warn(`[Download] merge: 分片[${i}] 临时文件不存在!`)
        }
      }

      const appendNext = (): void => {
        if (current >= task.threadCount || task.status === 'paused') {
          writeStream.end(() => {
            console.log(`[Download] merge: 完成, 合并大小=${totalMerged}, 预期=${task.totalSize}`)
            for (const f of tempFiles) {
              try { fs.unlinkSync(f) } catch { /* ignore */ }
            }
            resolve()
          })
          return
        }

        const tempPath = path.join(this.downloadDir, `.${task.id}_${current}.tmp`)
        if (!fs.existsSync(tempPath)) {
          current++
          appendNext()
          return
        }

        tempFiles.push(tempPath)
        const readStream = fs.createReadStream(tempPath)
        readStream.on('data', (chunk: string | Buffer) => { totalMerged += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk) })
        readStream.pipe(writeStream, { end: false })
        readStream.on('end', () => {
          current++
          appendNext()
        })
        readStream.on('error', reject)
      }

      writeStream.on('error', reject)
      appendNext()
    })
  }

  // ---- 暂停下载 ----
  pauseDownload(id: string): void {
    const task = this.tasks.get(id)
    if (!task || task.status !== 'downloading') {
      console.log(`[Download] pause: 状态不是downloading(${task?.status}), 跳过`)
      return
    }

    task.status = 'paused'
    task.speed = 0

    // 保存当前已下载的累计字节数（作为一个快照）
    task._pausedBytes = task.downloadedBytes

    // 终止所有活跃连接
    // destroy 请求 → 触发 error 处理器 → downloadChunk 内的 finish() 会关写流并 resolve
    // 下面再兜底关一次写流（如果 error 处理器没触发的话）
    const active = this.activeDownloads.get(id)
    if (active) {
      active.forEach((chunk) => {
        try {
          chunk.request.destroy()
          if (!chunk.writeStream.destroyed && !chunk.writeStream.writableEnded) {
            chunk.writeStream.end()
          }
        } catch {
          // ignore
        }
      })
      this.activeDownloads.delete(id)
    }

    this.lastEmitTimeMap.delete(task.id)

    console.log(`[Download] pause: 暂停成功, downloadedBytes=${task.downloadedBytes}, _pausedBytes=${task._pausedBytes}, chunks=`,
      task.chunks.map(c => `[${c.index}] start=${c.start} end=${c.end} downloaded=${c.downloaded}`))
    this.emit('task:updated', task)
  }

  // ---- 恢复下载 ----
  async resumeDownload(id: string): Promise<void> {
    const task = this.tasks.get(id)
    console.log(`[Download] resume: 请求恢复, status=${task?.status}`)
    if (!task || task.status !== 'paused') return

    task.status = 'downloading'
    task.startTime = Date.now()
    task.lastUpdateTime = Date.now()

    // ★ 新的下载运行周期，递增代际（旧的 Promise.all 看到不匹配就会退出）
    task._runId = (task._runId || 0) + 1
    const myRunId = task._runId

    // 从临时文件和内存状态综合计算断点，取保守值避免数据空洞
    for (const chunk of task.chunks) {
      const originalStart = chunk.index * task.chunkSize
      const tempPath = path.join(this.downloadDir, `.${task.id}_${chunk.index}.tmp`)
      let fileSize = 0
      if (fs.existsSync(tempPath)) {
        try {
          fileSize = fs.statSync(tempPath).size
        } catch {
          fileSize = 0
        }
      }
      // 磁盘上实际已有的字节数（从 chunk 起点算）
      const fromDisk = originalStart + fileSize
      // 内存中记录的下载字节数（可能虚高，因为 write 是异步的）
      const fromMemory = chunk.downloaded
      // 取保守值：确保不会跳过未写入磁盘的数据
      const actual = Math.min(fromDisk, fromMemory, chunk.end + 1)
      chunk.start = actual
      chunk.downloaded = actual
    }

    this.emit('task:updated', task)

    // 🔒 恢复下载前确保目标目录存在
    const resumeDir = path.dirname(task.savePath)
    if (!fs.existsSync(resumeDir)) {
      try {
        fs.mkdirSync(resumeDir, { recursive: true })
        console.log('[DownloadManager] 恢复下载前自动创建目录:', resumeDir)
      } catch (err: any) {
        task.status = 'failed'
        task.error = `无法创建下载目录: ${err.message}`
        this.emit('task:updated', task)
        return
      }
    }

    const activeChunks: ActiveChunk[] = []
    this.activeDownloads.set(id, activeChunks)

    const downloadPromises = task.chunks
      .filter((c) => c.start < c.end || task.totalSize === 0)
      .map((chunk) => this.downloadChunk(task, chunk, activeChunks))

    console.log(`[Download] resume: 待下载分片数=${downloadPromises.length}/${task.chunks.length}, runId=${myRunId}, chunks=`,
      task.chunks.map(c => `[${c.index}] start=${c.start} end=${c.end} downloaded=${c.downloaded}`))

    try {
      await Promise.all(downloadPromises)

      // ★ 检查是否被新一轮操作取代
      if (task._runId !== myRunId) {
        console.log(`[Download] resume: 运行代际不匹配(${myRunId}→${task._runId}), 已被取代, 退出`)
        return
      }

      // 暂停状态下所有 Promise 也会 resolve，必须检查避免误判为下载完成
      if (task.status !== 'downloading') {
        console.log(`[Download] resume: 状态不是downloading(${task.status}), 退出`)
        return
      }

      // 验证所有分片是否真的下载完成（> end 才算完成）
      const incompleteChunks = task.chunks.filter(c => c.downloaded <= c.end)
      if (incompleteChunks.length > 0) {
        console.warn(`[Download] resume: ${incompleteChunks.length} 个分片不完整，跳过合并:`,
          incompleteChunks.map(c => `[${c.index}] downloaded=${c.downloaded} end=${c.end}`))
        task.status = 'paused'
        this.emit('task:updated', task)
        return
      }

      if (task.threadCount > 1) {
        task.status = 'merging'
        this.emit('task:updated', task)
        await this.mergeChunks(task)
      } else {
        const tempPath = path.join(this.downloadDir, `.${id}_0.tmp`)
        if (fs.existsSync(tempPath)) {
          fs.renameSync(tempPath, task.savePath)
        }
      }

      task.status = 'completed'
      task.progress = 100
      task.speed = 0
      this.emit('task:updated', task)
    } catch (err: any) {
      task.status = 'failed'
      task.error = err.message
      this.emit('task:updated', task)
    }
  }

  // ---- 取消/删除下载 ----
  cancelDownload(id: string, deleteFiles = true): void {
    const task = this.tasks.get(id)
    if (!task) return

    // 1) 先标记状态，让 downloadChunk 中的 error/data handler 识别并跳过后续操作
    const wasActive = task.status === 'downloading'
    task.status = 'paused'

    // 2) 终止活跃连接
    const active = this.activeDownloads.get(id)
    if (active) {
      for (const chunk of active) {
        // 先移除 error handler，防止 destroy 触发未捕获错误
        chunk.request.removeAllListeners('error')
        chunk.request.removeAllListeners('response')
        try { chunk.request.destroy() } catch { /* ignore */ }

        // 安全关闭文件流：先移除监听再关
        chunk.writeStream.removeAllListeners()
        try {
          if (!chunk.writeStream.destroyed && !chunk.writeStream.writableEnded) {
            chunk.writeStream.end()
          }
        } catch { /* ignore */ }
      }
      this.activeDownloads.delete(id)
    }

    // 3) 如果之前是活跃下载，等一个微任务让 pending 的 I/O 回调完成，再删文件
    if (wasActive) {
      setTimeout(() => this.cleanupFilesAndRemove(id, task, deleteFiles), 100)
    } else {
      this.cleanupFilesAndRemove(id, task, deleteFiles)
    }
  }

  private cleanupFilesAndRemove(id: string, task: DownloadTask, deleteFiles: boolean): void {
    if (deleteFiles) {
      // 删除临时分片
      for (let i = 0; i < task.threadCount; i++) {
        const tempPath = path.join(this.downloadDir, `.${id}_${i}.tmp`)
        try {
          if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
        } catch { /* ignore */ }
      }
      // 删除目标文件
      try {
        if (fs.existsSync(task.savePath)) fs.unlinkSync(task.savePath)
      } catch { /* ignore */ }
    }

    this.tasks.delete(id)
    this.lastEmitTimeMap.delete(id)
    this.emit('task:removed', id)
  }

  // ---- 删除已完成文件 ----
  deleteFile(id: string): void {
    const task = this.tasks.get(id)
    if (!task) return

    // 删除最终文件
    if (fs.existsSync(task.savePath)) {
      try { fs.unlinkSync(task.savePath) } catch { /* ignore */ }
    }

    // 同时清理可能残留的临时分片（暂停/失败等场景）
    for (let i = 0; i < task.threadCount; i++) {
      const tempPath = path.join(this.downloadDir, `.${task.id}_${i}.tmp`)
      if (fs.existsSync(tempPath)) {
        try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
      }
    }

    this.tasks.delete(id)
    this.emit('task:removed', id)
  }

  // ---- 打开文件所在目录 ----
  openFolder(id: string): { success: boolean; exists: boolean; message?: string } {
    const task = this.tasks.get(id)
    if (!task) return { success: false, exists: false, message: '任务不存在' }

    // 先检查文件是否还存在（用户可能已手动删除）
    if (!fs.existsSync(task.savePath)) {
      // 文件已被手动删除，自动移除该任务
      this.tasks.delete(id)
      this.lastEmitTimeMap.delete(id)
      this.emit('task:removed', id)
      return { success: false, exists: false, message: '文件不存在，可能已被手动删除' }
    }

    const { shell } = require('electron')
    shell.showItemInFolder(task.savePath)
    return { success: true, exists: true }
  }

  // ---- 获取所有任务 ----
  getTasks(): DownloadTask[] {
    return Array.from(this.tasks.values())
  }

  // ---- 获取单个任务 ----
  getTask(id: string): DownloadTask | undefined {
    return this.tasks.get(id)
  }
}

// 导出单例
export const downloadManager = new DownloadManager()
