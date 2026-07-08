import { EventEmitter } from 'events'
import WebSocket from 'ws'
import { URL } from 'url'

// ---------- 类型 ----------
export type ServerStatus = 'disconnected' | 'connecting' | 'connected'

export interface ServerStatusInfo {
  status: ServerStatus
  host: string
  port: number
  error?: string
}

// ---------- 连接器 ----------
class ServerConnector extends EventEmitter {
  private _status: ServerStatus = 'disconnected'
  private _host = 'localhost'
  private _port = 21789
  private ws: WebSocket | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectDelay = 1000
  private intentionallyStopped = false

  /** 消息缓冲：renderer 未就绪时缓存 WS 消息，就绪后 flush */
  private messageBuffer: Record<string, unknown>[] = []
  private rendererReady = false

  get status(): ServerStatus {
    return this._status
  }

  getStatusInfo(): ServerStatusInfo {
    return { status: this._status, host: this._host, port: this._port }
  }

  /** 标记 renderer 已准备好接收消息（注册了 onMessage 监听器），flush 缓冲区 */
  markMessageListenerReady(): void {
    this.rendererReady = true
    if (this.messageBuffer.length > 0) {
      console.log(`[serverConnector] renderer 就绪，flush ${this.messageBuffer.length} 条缓存消息`)
      for (const msg of this.messageBuffer) {
        this.emit('message', msg)
      }
      this.messageBuffer = []
    }
  }

  /** 连接聊天服务端 */
  connect(url: string): void {
    this.intentionallyStopped = false
    try {
      const u = new URL(url)
      this._host = u.hostname || 'localhost'
      this._port = parseInt(u.port) || 21789
    } catch {
      this._host = 'localhost'
      this._port = 21789
    }

    this.realConnect()
  }

  /** 发送消息到服务端 */
  send(data: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false
    }
    try {
      this.ws.send(JSON.stringify(data))
      return true
    } catch {
      return false
    }
  }

  /** 断开连接 */
  disconnect(): void {
    console.log('[serverConnector] disconnect() 被调用')
    this.intentionallyStopped = true
    this.clearReconnect()
    if (this.ws) {
      try {
        this.ws.close()
      } catch { /* ignore */ }
      this.ws = null
    }
    this.setStatus('disconnected')
  }

  /** 服务端主动关闭时调用，禁止重连 */
  markServerShutdown(): void {
    this.intentionallyStopped = true
    this.clearReconnect()
    // 不关闭连接，服务端会自己关闭
    this.setStatus('disconnected', '服务器已关闭')
  }

  // ---- 内部 ----

  private realConnect(): void {
    if (this.intentionallyStopped) return

    this.cleanup()
    // 新连接开始时重置就绪标志和缓冲区
    this.rendererReady = false
    this.messageBuffer = []
    this.setStatus('connecting')

    const wsUrl = `ws://${this._host}:${this._port}`

    try {
      this.ws = new WebSocket(wsUrl)
    } catch (err: unknown) {
      this.setStatus('disconnected', (err as Error).message)
      this.scheduleReconnect()
      return
    }

    // 捕获当前 WS 引用，回调里用它判断是否是「已废弃的旧连接」
    const ws = this.ws

    ws.on('open', () => {
      if (this.ws !== ws) return
      this.setStatus('connected')
      this.reconnectDelay = 1000 // 重置退避

      // 每 15 秒发 ping 保活
      this.pingTimer = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.ping()
        }
      }, 15000)
    })

    ws.on('close', (code) => {
      if (this.ws !== ws) return // 废弃的旧连接，忽略
      if (!this.intentionallyStopped) {
        this.setStatus('disconnected', `连接关闭 (code: ${code})`)
        this.scheduleReconnect()
      }
    })

    ws.on('error', (err) => {
      if (this.ws !== ws) return // 废弃的旧连接，忽略
      if (!this.intentionallyStopped) {
        this.setStatus('disconnected', err.message)
        this.scheduleReconnect()
      }
    })

    // 服务端发来的消息：
    // - 如果 renderer 已就绪（onMessage 监听器已注册），直接 emit
    // - 否则缓冲起来，等 renderer 调用 ready() 时 flush
    ws.on('message', (data) => {
      if (this.ws !== ws) return
      try {
        const parsed = JSON.parse(data.toString())
        if (this.rendererReady) {
          this.emit('message', parsed)
        } else {
          // 限制缓冲区大小，防止内存泄露
          if (this.messageBuffer.length < 200) {
            this.messageBuffer.push(parsed)
          } else {
            console.warn('[serverConnector] 消息缓冲区已满 (200)，丢弃旧消息')
            this.messageBuffer.shift()
            this.messageBuffer.push(parsed)
          }
        }
      } catch {
        // 非 JSON 消息，忽略
      }
    })

    ws.on('pong', () => {
      // 心跳回包，连接正常
    })
  }

  private scheduleReconnect(): void {
    if (this.intentionallyStopped) return

    this.clearReconnect()
    this.reconnectTimer = setTimeout(() => {
      this.realConnect()
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000) // 退避 max 30s
    }, this.reconnectDelay)
  }

  private cleanup(): void {
    this.clearReconnect()
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
    if (this.ws) {
      try {
        // 不调 removeAllListeners，否则会删掉 ws 库的内部协议处理器
        // 导致 close() 无法正常完成关闭握手，服务端收不到断开通知
        this.ws.close()
      } catch { /* ignore */ }
      this.ws = null
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private setStatus(status: ServerStatus, error?: string): void {
    if (this._status !== status || error) {
      this._status = status
      this.emit('status-change', { ...this.getStatusInfo(), error })
    }
  }
}

/** 全局单例 */
export const serverConnector = new ServerConnector()
