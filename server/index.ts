/**
 * 信令 + 群聊服务端
 * 启动: npm start       生产
 *       npm run dev     开发（文件变动自动重启）
 *
 * 端口默认 9527，可通过环境变量 PORT 覆盖
 *
 * ==================== 消息协议 ====================
 *
 * 客户端 → 服务端:
 *   { type: "auth",     payload: { userName: string } }
 *   { type: "text",      payload: { content: string } }
 *   { type: "file",      payload: { fileName: string, fileSize: number, fileType: string } }
 *   { type: "signaling", payload: { signalType: "offer"|"answer"|"ice-candidate", targetId: string, data: unknown } }
 *
 * 服务端 → 客户端:
 *   { type: "system",  payload: { action: "welcome", userId, roomUsers } }
 *   { type: "system",  payload: { action: "user-joined", user } }
 *   { type: "system",  payload: { action: "user-left", userId, userName } }
 *   { type: "text",    payload: { fromId, fromName, content, timestamp } }
 *   { type: "file",    payload: { fromId, fromName, fileName, fileSize, fileType, timestamp } }
 *   { type: "signaling", payload: { signalType, fromId, fromName, data } }
 *   { type: "error",   payload: { message: string } }
 */

import { WebSocketServer, WebSocket } from 'ws'
import { v4 as uuidv4 } from 'uuid'

// ==================== 类型定义 ====================

type SignalType = 'offer' | 'answer' | 'ice-candidate'
type SystemAction = 'welcome' | 'user-joined' | 'user-left'

interface RoomUser {
  userId: string
  userName: string
}

interface Client {
  ws: WebSocket
  userId: string
  userName: string
}

// -- 客户端 → 服务端 --
interface AuthPayload {
  userName: string
}
interface TextPayload {
  content: string
}
interface FilePayload {
  fileName: string
  fileSize?: number
  fileType?: string
}
interface SignalingPayload {
  signalType: SignalType
  targetId: string
  data: unknown
}

type ClientMessage =
  | { type: 'auth'; payload: AuthPayload }
  | { type: 'heartbeat'; payload: Record<string, never> }
  | { type: 'text'; payload: TextPayload }
  | { type: 'file'; payload: FilePayload }
  | { type: 'signaling'; payload: SignalingPayload }

// -- 服务端 → 客户端 --
interface SystemWelcomePayload {
  action: 'welcome'
  userId: string
  roomUsers: RoomUser[]
}
interface SystemUserJoinedPayload {
  action: 'user-joined'
  user: RoomUser
}
interface SystemUserLeftPayload {
  action: 'user-left'
  userId: string
  userName: string
}
type SystemPayload = SystemWelcomePayload | SystemUserJoinedPayload | SystemUserLeftPayload

interface TextBroadcastPayload {
  fromId: string
  fromName: string
  content: string
  timestamp: number
}
interface FileBroadcastPayload {
  fromId: string
  fromName: string
  fileName: string
  fileSize?: number
  fileType?: string
  timestamp: number
}
interface SignalingForwardPayload {
  signalType: SignalType
  fromId: string
  fromName: string
  data: unknown
}
interface ErrorPayload {
  message: string
}

type ServerMessage =
  | { type: 'system'; payload: SystemPayload }
  | { type: 'text'; payload: TextBroadcastPayload }
  | { type: 'file'; payload: FileBroadcastPayload }
  | { type: 'signaling'; payload: SignalingForwardPayload }
  | { type: 'error'; payload: ErrorPayload }

// ==================== 配置 ====================

const PORT = parseInt(process.env.PORT || '9527', 10)

// ==================== 全局状态 ====================

const clients = new Map<string, Client>()

// ==================== 工具函数 ====================

/** 广播给所有人（不含发送者） */
function broadcast(senderId: string, message: ServerMessage): void {
  const raw = JSON.stringify(message)
  for (const [id, client] of clients) {
    if (id !== senderId && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(raw)
    }
  }
}

/** 发给指定用户 */
function sendTo(targetId: string, message: ServerMessage): void {
  const client = clients.get(targetId)
  if (client && client.ws.readyState === WebSocket.OPEN) {
    client.ws.send(JSON.stringify(message))
  }
}

/** 回复发送者本人 */
function reply(selfId: string, message: ServerMessage): void {
  sendTo(selfId, message)
}

/** 获取房间用户列表 */
function getRoomUsers(): RoomUser[] {
  return Array.from(clients.values()).map((c) => ({
    userId: c.userId,
    userName: c.userName
  }))
}

// ==================== 消息处理 ====================

function handleAuth(client: Client, payload: AuthPayload): void {
  client.userName = payload.userName || 'Anonymous'

  reply(client.userId, {
    type: 'system',
    payload: {
      action: 'welcome',
      userId: client.userId,
      roomUsers: getRoomUsers()
    }
  })

  broadcast(client.userId, {
    type: 'system',
    payload: {
      action: 'user-joined',
      user: { userId: client.userId, userName: client.userName }
    }
  })

  console.log(`[join]  ${client.userName} (${client.userId}) 加入，当前 ${clients.size} 人`)
}



function handleText(client: Client, payload: TextPayload): void {
  const { content } = payload
  if (!content) {
    reply(client.userId, { type: 'error', payload: { message: '消息内容不能为空' } })
    return
  }
  broadcast(client.userId, {
    type: 'text',
    payload: {
      fromId: client.userId,
      fromName: client.userName,
      content,
      timestamp: Date.now()
    }
  })
  console.log(`[text]  ${client.userName}: ${content.slice(0, 40)}`)
}

function handleFile(client: Client, payload: FilePayload): void {
  const { fileName, fileSize, fileType } = payload
  if (!fileName) {
    reply(client.userId, { type: 'error', payload: { message: '文件名不能为空' } })
    return
  }
  broadcast(client.userId, {
    type: 'file',
    payload: {
      fromId: client.userId,
      fromName: client.userName,
      fileName,
      fileSize,
      fileType,
      timestamp: Date.now()
    }
  })
  console.log(`[file]  ${client.userName} 发送文件: ${fileName} (${fileSize ?? '?'} bytes)`)
}

function handleSignaling(client: Client, payload: SignalingPayload): void {
  const { signalType, targetId, data } = payload
  if (!signalType || !targetId || data === undefined) {
    reply(client.userId, { type: 'error', payload: { message: '信令参数不完整' } })
    return
  }
  const target = clients.get(targetId)
  if (!target) {
    reply(client.userId, { type: 'error', payload: { message: '目标用户不在线' } })
    return
  }
  sendTo(targetId, {
    type: 'signaling',
    payload: {
      signalType,
      fromId: client.userId,
      fromName: client.userName,
      data
    }
  })
  console.log(`[signal] ${client.userName} → ${target.userName}  ${signalType}`)
}

function handleMessage(client: Client, raw: string): void {
  let msg: ClientMessage
  try {
    msg = JSON.parse(raw) as ClientMessage
  } catch {
    reply(client.userId, { type: 'error', payload: { message: '消息格式错误，需要 JSON' } })
    return
  }

  switch (msg.type) {
    case 'auth':
      handleAuth(client, msg.payload)
      break
    case 'text':
      handleText(client, msg.payload)
      break
    case 'file':
      handleFile(client, msg.payload)
      break
    case 'signaling':
      handleSignaling(client, msg.payload)
      break
    default:
      reply(client.userId, {
        type: 'error',
        payload: { message: `未知消息类型: ${(msg as { type: string }).type}` }
      })
  }
}

// ==================== 启动服务 ====================

const wss = new WebSocketServer({ port: PORT })
console.log(`\n  🚀 信令+群聊服务启动`)
console.log(`  📡 端口: ws://0.0.0.0:${PORT}`)
console.log(`  👥 房间: 公共大厅\n`)

wss.on('connection', (ws: WebSocket) => {
  const userId = uuidv4()
  const client: Client = { ws, userId, userName: '' }
  clients.set(userId, client)

  console.log(`[conn]  新连接 ${userId}，当前 ${clients.size} 人`)

  ws.on('message', (raw) => handleMessage(client, raw.toString()))

  ws.on('close', () => {
    const wasAuthed = !!client.userName
    clients.delete(userId)
    if (wasAuthed) {
      broadcast(userId, {
        type: 'system',
        payload: {
          action: 'user-left',
          userId: client.userId,
          userName: client.userName
        }
      })
      console.log(`[left]  ${client.userName} 离开，剩余 ${clients.size} 人`)
    } else {
      console.log(`[disc]  ${userId} 断开（未认证），剩余 ${clients.size} 人`)
    }
  })

  ws.on('error', (err: Error) => {
    console.error(`[err]   ${userId}:`, err.message)
  })
})

// ==================== 优雅退出 ====================

process.on('SIGINT', () => {
  console.log('\n  🛑 正在关闭服务...')
  for (const [, client] of clients) {
    client.ws.close(1001, '服务器关闭')
  }
  wss.close(() => {
    console.log('  ✅ 服务已关闭\n')
    process.exit(0)
  })
})
