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
  private _port = 9527
  private ws: WebSocket | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectDelay = 1000
  private intentionallyStopped = false
  // 缓存连接成功后到首个 message 监听器注册前到达的消息，避免丢消息
  private messageBuffer: Record<string, unknown>[] = []
  private hasMessageListener = false

  get status(): ServerStatus {
    return this._status
  }

  getStatusInfo(): ServerStatusInfo {
    return { status: this._status, host: this._host, port: this._port }
  }

  /** 标记 renderer 已准备好接收消息，flush 缓冲 */
  markMessageListenerReady(): void {
    this.hasMessageListener = true
    const buffered = this.messageBuffer
    this.messageBuffer = []
    for (const msg of buffered) {
      this.emit('message', msg)
    }
  }

  /** 连接聊天服务端 */
  connect(url: string): void {
    this.intentionallyStopped = false
    this.hasMessageListener = false
    this.messageBuffer = []
    try {
      const u = new URL(url)
      this._host = u.hostname || 'localhost'
      this._port = parseInt(u.port) || 9527
    } catch {
      this._host = 'localhost'
      this._port = 9527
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
    this.intentionallyStopped = true
    this.cleanup()
    this.setStatus('disconnected')
  }

  // ---- 内部 ----

  private realConnect(): void {
    if (this.intentionallyStopped) return

    this.cleanup()
    this.setStatus('connecting')

    const wsUrl = `ws://${this._host}:${this._port}`

    try {
      this.ws = new WebSocket(wsUrl)
    } catch (err: unknown) {
      this.setStatus('disconnected', (err as Error).message)
      this.scheduleReconnect()
      return
    }

    this.ws.on('open', () => {
      this.setStatus('connected')
      this.reconnectDelay = 1000 // 重置退避

      // 每 15 秒发 ping 保活
      this.pingTimer = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.ping()
        }
      }, 15000)
    })

    this.ws.on('close', (code) => {
      if (!this.intentionallyStopped) {
        this.setStatus('disconnected', `连接关闭 (code: ${code})`)
        this.scheduleReconnect()
      }
    })

    this.ws.on('error', (err) => {
      if (!this.intentionallyStopped) {
        this.setStatus('disconnected', err.message)
        this.scheduleReconnect()
      }
    })

    // 服务端发来的消息
    this.ws.on('message', (data) => {
      try {
        const parsed = JSON.parse(data.toString())
        if (this.hasMessageListener) {
          this.emit('message', parsed)
        } else {
          // renderer 还没注册监听器，缓存一下
          this.messageBuffer.push(parsed)
          if (this.messageBuffer.length > 100) {
            // 防止无限增长
            this.messageBuffer.shift()
          }
        }
      } catch {
        // 非 JSON 消息，忽略
      }
    })

    this.ws.on('pong', () => {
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
        this.ws.removeAllListeners()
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
