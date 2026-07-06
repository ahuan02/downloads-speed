/**
 * 信令 + 群聊服务端 (同端口 WebSocket + HTTP 文件服务)
 * 启动: npm start       生产
 *       npm run dev     开发（文件变动自动重启）
 *
 * 端口默认 9527，可通过环境变量 PORT 覆盖
 *
 * ==================== 消息协议 ====================
 *
 * 客户端 → 服务端:
 *   { type: "auth",     payload: { userId, userName, avatar, signature } }
 *   { type: "text",      payload: { content: string } }
 *   { type: "file",      payload: { fileName: string, fileSize: number, fileType: string } }
 *   { type: "signaling", payload: { signalType: "offer"|"answer"|"ice-candidate", targetId: string, data: unknown } }
 *   { type: "profile_update", payload: { userId, nickname?, signature?, avatar? } }
 *
 * 服务端 → 客户端:
 *   { type: "system",  payload: { action: "welcome", userId, roomUsers } }
 *   { type: "system",  payload: { action: "user-joined", user } }
 *   { type: "system",  payload: { action: "user-left", userId, userName } }
 *   { type: "text",    payload: { fromId, fromName, content, timestamp } }
 *   { type: "file",    payload: { fromId, fromName, fileName, fileSize, fileType, timestamp } }
 *   { type: "signaling", payload: { signalType, fromId, fromName, data } }
 *   { type: "error",   payload: { message: string } }
 *
 * HTTP API:
 *   POST /api/upload-avatar   { userId, dataUrl }  →  { url }
 *   GET  /uploads/avatars/*   静态文件服务
 */

import { createServer, IncomingMessage, ServerResponse } from 'http'
import { WebSocketServer, WebSocket } from 'ws'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs'
import { join, extname } from 'path'
import { v4 as uuidv4 } from 'uuid'

// ==================== 类型定义 ====================

type SignalType = 'offer' | 'answer' | 'ice-candidate'
type SystemAction = 'welcome' | 'user-joined' | 'user-left' | 'room-users'

interface RoomUser {
  userId: string
  userName: string
  avatar: string
  signature: string
}

interface Client {
  ws: WebSocket
  userId: string
  userName: string
  avatar: string
  signature: string
}

// -- 客户端 → 服务端 --
interface AuthPayload {
  userId?: string
  userName: string
  avatar?: string
  signature?: string
}
interface TextPayload {
  content: string
  nickname?: string
  avatar?: string
  signature?: string
}
interface FilePayload {
  fileName: string
  fileSize?: number
  fileType?: string
  nickname?: string
  avatar?: string
  signature?: string
}
interface SignalingPayload {
  signalType: SignalType
  targetId: string
  data: unknown
}
interface ProfileUpdatePayload {
  userId: string
  nickname?: string
  signature?: string
  avatar?: string
}

type ClientMessage =
  | { type: 'auth'; payload: AuthPayload }
  | { type: 'heartbeat'; payload: Record<string, never> }
  | { type: 'text'; payload: TextPayload }
  | { type: 'file'; payload: FilePayload }
  | { type: 'signaling'; payload: SignalingPayload }
  | { type: 'profile_update'; payload: ProfileUpdatePayload }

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
interface SystemRoomUsersPayload {
  action: 'room-users'
  roomUsers: RoomUser[]
}
type SystemPayload = SystemWelcomePayload | SystemUserJoinedPayload | SystemUserLeftPayload | SystemRoomUsersPayload

interface TextBroadcastPayload {
  fromId: string
  fromName: string
  fromAvatar?: string
  fromSignature?: string
  content: string
  timestamp: number
}
interface FileBroadcastPayload {
  fromId: string
  fromName: string
  fromAvatar?: string
  fromSignature?: string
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
const UPLOADS_DIR = join(__dirname, 'uploads', 'avatars')

// 确保上传目录存在
if (!existsSync(UPLOADS_DIR)) {
  mkdirSync(UPLOADS_DIR, { recursive: true })
}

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

/** 广播给所有人（含发送者） */
function broadcastAll(message: ServerMessage): void {
  const raw = JSON.stringify(message)
  for (const [, client] of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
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
    userName: c.userName,
    avatar: c.avatar || '',
    signature: c.signature || ''
  }))
}

/** MIME 类型映射 */
function getMime(ext: string): string {
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    svg: 'image/svg+xml'
  }
  return map[ext.toLowerCase()] || 'application/octet-stream'
}

/** 解析 JSON 请求体 */
function parseBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = ''
    req.on('data', (chunk: Buffer) => { body += chunk.toString() })
    req.on('end', () => resolve(body))
  })
}

// ==================== 消息处理 ====================

function handleAuth(client: Client, payload: AuthPayload): void {
  // 如果有 client 提供的持久 userId 且未冲突，替换 server 生成的临时 userId
  const providedId = payload.userId
  if (providedId && providedId !== client.userId && !clients.has(providedId)) {
    // 移除临时 id，改用客户端提供的持久 id
    clients.delete(client.userId)
    client.userId = providedId
    clients.set(client.userId, client)
  }

  client.userName = payload.userName || 'Anonymous'
  if (payload.avatar) client.avatar = payload.avatar
  if (payload.signature !== undefined) client.signature = payload.signature

  // 1. 先回复 welcome 给本人
  reply(client.userId, {
    type: 'system',
    payload: {
      action: 'welcome',
      userId: client.userId,
      roomUsers: getRoomUsers()
    }
  })

  // 2. 广播 user-joined
  broadcast(client.userId, {
    type: 'system',
    payload: {
      action: 'user-joined',
      user: {
        userId: client.userId,
        userName: client.userName,
        avatar: client.avatar,
        signature: client.signature
      }
    }
  })

  // 3. 给已在线的所有人补发一份 room-users，避免他们丢消息导致列表不准
  // 延迟 50ms 让广播 user-joined 先发出去
  setTimeout(() => {
    broadcastAll({
      type: 'system',
      payload: { action: 'room-users', roomUsers: getRoomUsers() }
    })
  }, 50)

  console.log(`[join]  ${client.userName} (${client.userId}) 加入，当前 ${clients.size} 人`)
}

function handleText(client: Client, payload: TextPayload): void {
  const { content } = payload
  if (!content) {
    reply(client.userId, { type: 'error', payload: { message: '消息内容不能为空' } })
    return
  }
  // 如果客户端捎带了最新资料（昵称/头像/签名），优先用客户端的
  // 这样能保证客户端改了资料后立刻发的消息显示最新信息
  if (payload.nickname !== undefined && payload.nickname !== '') client.userName = payload.nickname
  if (payload.avatar !== undefined) client.avatar = payload.avatar
  if (payload.signature !== undefined) client.signature = payload.signature

  broadcast(client.userId, {
    type: 'text',
    payload: {
      fromId: client.userId,
      fromName: client.userName,
      fromAvatar: client.avatar,
      fromSignature: client.signature,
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
  // 同步资料
  if (payload.nickname !== undefined && payload.nickname !== '') client.userName = payload.nickname
  if (payload.avatar !== undefined) client.avatar = payload.avatar
  if (payload.signature !== undefined) client.signature = payload.signature

  broadcast(client.userId, {
    type: 'file',
    payload: {
      fromId: client.userId,
      fromName: client.userName,
      fromAvatar: client.avatar,
      fromSignature: client.signature,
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

function handleProfileUpdate(client: Client, payload: ProfileUpdatePayload): void {
  if (payload.nickname) client.userName = payload.nickname
  if (payload.signature !== undefined) client.signature = payload.signature
  if (payload.avatar !== undefined) client.avatar = payload.avatar

  const roomUsers = getRoomUsers()
  broadcastAll({
    type: 'system',
    payload: { action: 'room-users', roomUsers }
  })
  console.log(`[profile] ${client.userName} 更新了资料`)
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
    case 'profile_update':
      handleProfileUpdate(client, msg.payload)
      break
    default:
      reply(client.userId, {
        type: 'error',
        payload: { message: `未知消息类型: ${(msg as { type: string }).type}` }
      })
  }
}

/** 移除客户端 */
function removeClient(userId: string, wasAuthed: boolean, userName: string): void {
  clients.delete(userId)
  if (wasAuthed) {
    broadcast(userId, {
      type: 'system',
      payload: {
        action: 'user-left',
        userId,
        userName
      }
    })
    console.log(`[left]  ${userName} 离开，剩余 ${clients.size} 人`)
  } else {
    console.log(`[disc]  ${userId} 断开（未认证），剩余 ${clients.size} 人`)
  }
}

// ==================== HTTP 文件服务 ====================

function handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = req.url || '/'

  // POST /api/upload-avatar — 上传头像
  if (req.method === 'POST' && url === '/api/upload-avatar') {
    parseBody(req).then((body) => {
      try {
        const { userId: uid, dataUrl } = JSON.parse(body)
        if (!dataUrl) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: '缺少 dataUrl 字段' }))
          return
        }
        // 先删除该用户的旧头像（可选：节省空间）
        for (const f of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']) {
          const oldPath = join(UPLOADS_DIR, `${uid}.${f}`)
          try {
            const { unlinkSync } = require('fs')
            unlinkSync(oldPath)
          } catch { /* 不存在忽略 */ }
        }

        const matches = dataUrl.match(/^data:image\/(\w+);base64,(.+)$/)
        if (!matches) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: '无效的 data URL 格式' }))
          return
        }
        const ext = matches[1].replace('jpeg', 'jpg')
        const base64Data = matches[2]
        const fileName = `${uid}.${ext}`
        const filePath = join(UPLOADS_DIR, fileName)
        writeFileSync(filePath, Buffer.from(base64Data, 'base64'))

        const avatarUrl = `/uploads/avatars/${fileName}`

        // 如果用户在线，自动更新其 avatar 字段
        const client = clients.get(uid)
        if (client) {
          client.avatar = avatarUrl
          const roomUsers = getRoomUsers()
          broadcastAll({
            type: 'system',
            payload: { action: 'room-users', roomUsers }
          })
        }

        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ url: avatarUrl }))
        console.log(`[upload] 头像上传成功: ${avatarUrl}`)
      } catch (err) {
        console.error('[upload] 上传失败:', err)
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: '上传失败' }))
      }
    })
    return
  }

  // GET /uploads/* — 静态文件服务
  if (req.method === 'GET' && url.startsWith('/uploads/')) {
    // 安全检查：防止路径穿越
    const safePath = url.replace(/\.\./g, '')
    const filePath = join(__dirname, safePath)
    if (!existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('Not found')
      return
    }
    try {
      const data = readFileSync(filePath)
      const ext = extname(filePath).slice(1)
      res.writeHead(200, {
        'Content-Type': getMime(ext),
        'Cache-Control': 'public, max-age=86400' // 缓存 24h
      })
      res.end(data)
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('Server error')
    }
    return
  }

  // 默认：返回简单状态页
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>聊天服务</title></head><body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#1a1a2e;color:#eee"><div style="text-align:center"><h1>🚀 群聊服务运行中</h1><p>WebSocket: ws://0.0.0.0:${PORT}</p><p>HTTP 文件服务已启用</p></div></body></html>`)
}

// ==================== 启动服务（HTTP + WebSocket 同端口） ====================

const httpServer = createServer(handleHttpRequest)
const wss = new WebSocketServer({ server: httpServer })

console.log(`\n  🚀 信令+群聊服务启动`)
console.log(`  📡 WebSocket: ws://0.0.0.0:${PORT}`)
console.log(`  🖼️  HTTP 文件: http://0.0.0.0:${PORT}/uploads/avatars/`)
console.log(`  👥 房间: 公共大厅\n`)

wss.on('connection', (ws: WebSocket) => {
  const userId = uuidv4()
  const client: Client = { ws, userId, userName: '', avatar: '', signature: '' }
  clients.set(userId, client)

  console.log(`[conn]  新连接 ${userId}，当前 ${clients.size} 人`)

  ws.on('message', (raw) => handleMessage(client, raw.toString()))

  ws.on('close', () => {
    removeClient(client.userId, !!client.userName, client.userName)
  })

  ws.on('error', (err: Error) => {
    console.error(`[err]   ${client.userId}:`, err.message)
  })
})

httpServer.listen(PORT)

// ==================== 优雅退出 ====================

process.on('SIGINT', () => {
  console.log('\n  🛑 正在关闭服务...')
  for (const [, client] of clients) {
    client.ws.close(1001, '服务器关闭')
  }
  wss.close(() => {
    httpServer.close(() => {
      console.log('  ✅ 服务已关闭\n')
      process.exit(0)
    })
  })
})
