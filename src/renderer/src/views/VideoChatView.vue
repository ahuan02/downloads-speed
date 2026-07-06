<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, nextTick, computed } from 'vue'
import { NTooltip } from 'naive-ui'

// ==================== 用户资料 ====================
interface UserProfile {
  userId: string
  avatar: string          // 头像路径：base64 data URL（本地临时）或 /uploads/avatars/xxx.png（服务端路径）
  nickname: string
  signature: string
}

const STORAGE_PROFILE = 'chat_user_profile'

function loadProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILE)
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return { userId: '', avatar: '', nickname: '', signature: '' }
}

function saveProfile(p: UserProfile): void {
  localStorage.setItem(STORAGE_PROFILE, JSON.stringify(p))
}

const profile = reactive<UserProfile>(loadProfile())

// 初始化 userId
if (!profile.userId) {
  profile.userId = crypto.randomUUID()
  saveProfile(profile)
}

const userId = computed(() => profile.userId)
const userNickname = computed({
  get: () => profile.nickname,
  set: (v: string) => { profile.nickname = v }
})
const userSignature = computed({
  get: () => profile.signature,
  set: (v: string) => { profile.signature = v }
})
const userAvatar = computed({
  get: () => profile.avatar,
  set: (v: string) => { profile.avatar = v }
})

// 显示名
const displayName = computed(() => profile.nickname || profile.userId.slice(0, 8))
const displayNameShort = computed(() => displayName.value.slice(0, 8))

// ==================== 个人信息弹窗 ====================
const showProfileModal = ref(false)
const editNickname = ref('')
const editSignature = ref('')
const editAvatar = ref('')

function openProfileModal(): void {
  editNickname.value = profile.nickname
  editSignature.value = profile.signature
  editAvatar.value = profile.avatar
  showProfileModal.value = true
}

function closeProfileModal(): void {
  showProfileModal.value = false
}

async function pickAvatar(): Promise<void> {
  if (!window.dialogApi) {
    console.warn('[Chat] dialogApi 不可用，请重启应用')
    return
  }
  const dataUrl = await window.dialogApi.openImage()
  if (dataUrl) {
    // 先本地预览 base64
    editAvatar.value = dataUrl
    // 上传到服务端获取持久化 URL
    if (serverConnected.value) {
      const url = await uploadAvatarToServer(dataUrl)
      if (url) {
        editAvatar.value = url
      }
    }
    // 立即保存到 profile 并通知服务端（不等点"完成"）
    onProfileFieldChange()
  }
}

let profileSaveTimer: ReturnType<typeof setTimeout> | null = null

function onProfileFieldChange(): void {
  profile.avatar = editAvatar.value
  profile.nickname = editNickname.value
  profile.signature = editSignature.value
  saveProfile(profile)

  // 防抖发送昵称更新到服务端
  if (profileSaveTimer) clearTimeout(profileSaveTimer)
  profileSaveTimer = setTimeout(() => {
    window.serverApi?.sendMessage({
      type: 'profile_update',
      payload: {
        userId: profile.userId,
        nickname: profile.nickname,
        signature: profile.signature,
        avatar: profile.avatar
      }
    })
  }, 500)
}

function closeAndSave(): void {
  // 关闭时立即同步一次（即使没在防抖窗口内也保证保存）
  if (profileSaveTimer) {
    clearTimeout(profileSaveTimer)
    profileSaveTimer = null
  }
  profile.avatar = editAvatar.value
  profile.nickname = editNickname.value
  profile.signature = editSignature.value
  saveProfile(profile)
  sendProfileUpdate()
  closeProfileModal()
}

// 读取头像首字母
const avatarLetter = computed(() => (profile.nickname || profile.userId)[0]?.toUpperCase() || '?')

// ==================== 消息 ====================
interface Message {
  id: string
  senderId: string
  senderName: string
  senderAvatar: string
  isMe: boolean
  content: string
  time: string
  image?: string          // 图片消息的 base64
}

interface OnlineUser {
  userId: string
  userName: string
  avatar: string
  signature: string
  entering?: boolean       // 入场动画状态
  leaving?: boolean        // 离场动画状态
}

const onlineUsers = ref<OnlineUser[]>([])
const showClientList = ref(true) // 默认展开
const clientCount = computed(() => onlineUsers.value.length)

function toggleClientList(): void {
  showClientList.value = !showClientList.value
}

const welcomeName = computed(() => profile.nickname || profile.userId.slice(0, 8) || '新朋友')

const messages = ref<Message[]>([])

function ensureWelcome(): void {
  if (messages.value.length === 0) {
    const now = new Date()
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    messages.value.push({
      id: 'sys_welcome',
      senderId: 'server',
      senderName: '系统',
      senderAvatar: '',
      isMe: false,
      content: `欢迎 ${welcomeName.value} 来到群聊！`,
      time
    })
  }
}

const inputText = ref('')
const messageListEl = ref<HTMLElement | null>(null)
const welcomeInserted = ref(false)

// ==================== 底部工具栏：表情面板 ====================
const showEmoji = ref(false)
const activeEmojiCat = ref(0)
const emojiPanelRef = ref<HTMLElement | null>(null)

const emojiCategories = [
  {
    name: '笑脸',
    emojis: ['😀','😃','😄','😁','😅','😂','🤣','😊','😇','🙂','😉','😌','😍','🥰','😘','😗','😋','😜','🤪','🤗','🤭','😶','😏','😒','😔','😪','😴','🥱','😎','🤩','🥳']
  },
  {
    name: '手势',
    emojis: ['👋','🤚','✋','👍','👎','👏','🙌','🤝','💪','✌️','🤞','🤟','🤘','👌','🤏','👈','👉','👆','👇','☝️','✍️','🙏','💅']
  },
  {
    name: '动物',
    emojis: ['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐵','🐔','🐧','🐦','🦆','🦅','🦉','🦇','🐺','🦄','🐴']
  },
  {
    name: '食物',
    emojis: ['🍏','🍎','🍊','🍋','🍌','🍉','🍇','🍓','🍒','🍑','🥭','🍍','🥥','🥝','🍅','🥑','🍔','🍟','🍕','🌭','🥪','🍣','🍜','🥘','🍰','🍪','🍩','☕','🍺','🥤']
  },
  {
    name: '活动',
    emojis: ['⚽','🏀','🏈','⚾','🥎','🎾','🏐','🏉','🎱','🏓','🏸','🏒','🏏','🥊','🎮','🎲','🎯','🎨','🎤','🎧','🎵','🎬','🎭']
  },
  {
    name: '旅行',
    emojis: ['🚗','🚕','🚌','🚎','🏎️','🚓','🚑','🚒','✈️','🚀','🛸','🚁','⛵','🚢','🏠','🏡','🏢','🏰','🗽','🌍','🏖️','🏔️','🌋']
  },
  {
    name: '爱心',
    emojis: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❣️','💕','💞','💓','💗','💖','💘','💝','💟','💌','🫶']
  }
]

function toggleEmoji(): void {
  showEmoji.value = !showEmoji.value
}

function insertEmoji(emoji: string): void {
  inputText.value += emoji
}

function popEmojiCat(idx: number): void {
  activeEmojiCat.value = idx
}

function onDocumentClick(e: MouseEvent): void {
  if (!showEmoji.value) return
  const el = emojiPanelRef.value
  if (el && !el.contains(e.target as Node)) {
    showEmoji.value = false
  }
}

// ==================== 图片消息 ====================
async function pickChatImage(): Promise<void> {
  if (!window.dialogApi) {
    console.warn('[Chat] dialogApi 不可用，请重启应用')
    return
  }
  const dataUrl = await window.dialogApi.openImage()
  if (!dataUrl) return

  if (!welcomeInserted.value) {
    ensureWelcome()
    welcomeInserted.value = true
  }

  const now = new Date()
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  messages.value.push({
    id: `msg_${Date.now()}`,
    senderId: profile.userId,
    senderName: displayName.value,
    senderAvatar: profile.avatar,
    isMe: true,
    content: '',
    time,
    image: dataUrl
  })

  // 通知服务端发送了图片
  window.serverApi?.sendMessage({
    type: 'file',
    payload: { fileName: '📷 图片', fileSize: dataUrl.length, fileType: 'image' }
  })

  scrollToBottom()
}

function scrollToBottom(): void {
  nextTick(() => {
    if (messageListEl.value) {
      messageListEl.value.scrollTop = messageListEl.value.scrollHeight
    }
  })
}

function sendMessage(): void {
  const text = inputText.value.trim()
  if (!text) return

  if (!welcomeInserted.value) {
    ensureWelcome()
    welcomeInserted.value = true
  }

  const now = new Date()
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  // 先本地显示（乐观更新）
  messages.value.push({
    id: `msg_${Date.now()}`,
    senderId: profile.userId,
    senderName: displayName.value,
    senderAvatar: profile.avatar,
    isMe: true,
    content: text,
    time
  })

  // 通过 WebSocket 发送到服务端
  // 捎带最新资料，避免服务端还在用旧资料
  window.serverApi?.sendMessage({
    type: 'text',
    payload: {
      content: text,
      nickname: profile.nickname,
      avatar: profile.avatar,
      signature: profile.signature
    }
  })

  inputText.value = ''
  scrollToBottom()
}

// ==================== 消息 hover 迷你卡片 ====================
interface HoverCard {
  visible: boolean
  x: number
  y: number
  senderId: string
  senderName: string
  senderAvatar: string
}
const hoverCard = reactive<HoverCard>({
  visible: false,
  x: 0, y: 0,
  senderId: '',
  senderName: '',
  senderAvatar: ''
})
let hideTimer: ReturnType<typeof setTimeout> | null = null

function showHoverCard(e: MouseEvent, msg: Message): void {
  if (msg.senderId === 'server' || msg.isMe) return
  if (hideTimer) clearTimeout(hideTimer)
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  hoverCard.x = rect.left
  hoverCard.y = rect.top - 8
  hoverCard.senderId = msg.senderId
  hoverCard.senderName = msg.senderName
  hoverCard.senderAvatar = msg.senderAvatar
  hoverCard.visible = true
}

function hideHoverCard(): void {
  hideTimer = setTimeout(() => {
    hoverCard.visible = false
  }, 200)
}

function keepHoverCard(): void {
  if (hideTimer) clearTimeout(hideTimer)
}

// ==================== 生成颜色 ====================
function hashColor(str: string): string {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash)
  }
  const hue = ((hash % 360) + 360) % 360
  return `hsl(${hue}, 55%, 48%)`
}

const myAvatarColor = computed(() => hashColor(profile.userId))

// ==================== 其他用户资料缓存 ====================
// 后续可从服务端同步；目前先用生成颜色
function senderColor(senderId: string): string {
  return hashColor(senderId)
}

function senderLetter(name: string): string {
  return (name || '?')[0]?.toUpperCase() || '?'
}

// ==================== 服务端连接状态 ====================
const serverConnected = ref(false)
let unsubServerStatus: (() => void) | null = null
let unsubServerMessage: (() => void) | null = null

// 服务端地址，用于拼接头像 URL
const serverHost = ref('localhost')
const serverPort = ref(9527)
const serverBaseUrl = computed(() => `http://${serverHost.value}:${serverPort.value}`)

/** 解析头像 URL：如果是服务端相对路径则补全前缀，否则原样返回 */
function resolveAvatarUrl(avatar: string): string {
  if (!avatar) return ''
  // base64 data URL 直接返回
  if (avatar.startsWith('data:')) return avatar
  // 已经是完整 HTTP URL 直接返回
  if (avatar.startsWith('http://') || avatar.startsWith('https://')) return avatar
  // 服务端相对路径，补全
  if (avatar.startsWith('/uploads/')) return serverBaseUrl.value + avatar
  return avatar
}

/** 上传头像到服务端，返回 URL 路径 */
async function uploadAvatarToServer(dataUrl: string): Promise<string | null> {
  try {
    const resp = await fetch(`${serverBaseUrl.value}/api/upload-avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: profile.userId, dataUrl })
    })
    if (!resp.ok) {
      console.warn('[Chat] 头像上传失败:', resp.status)
      return null
    }
    const result = await resp.json()
    return result.url as string
  } catch (err) {
    console.warn('[Chat] 头像上传异常:', err)
    return null
  }
}

// 从在线列表查找用户资料
function findUser(userId: string): OnlineUser | undefined {
  return onlineUsers.value.find((u) => u.userId === userId)
}

function getUserName(userId: string, fallback: string): string {
  return findUser(userId)?.userName || fallback
}

function getUserAvatar(userId: string): string {
  return findUser(userId)?.avatar || ''
}

// ==================== 接收服务端消息 ====================
function handleServerMessage(msg: Record<string, unknown>): void {
  const type = msg.type as string
  const payload = msg.payload as Record<string, unknown>

  switch (type) {
    case 'system': {
      const action = payload.action as string
      if (action === 'welcome') {
        // 初始化在线用户列表
        const users = (payload.roomUsers as OnlineUser[]) || []
        // 移除自己
        const newList = users
          .filter((u) => u.userId !== profile.userId)
          .map((u) => ({ ...u, entering: false, leaving: false }))
        onlineUsers.value = newList
        // 对每个用户做进场动画
        onlineUsers.value.forEach((u, i) => {
          setTimeout(() => { u.entering = true }, i * 80)
        })
      } else if (action === 'user-joined') {
        const newUser = payload.user as OnlineUser
        if (!newUser || !newUser.userId) return
        if (newUser.userId === profile.userId) return
        // 检查是否已存在
        const existIdx = onlineUsers.value.findIndex((u) => u.userId === newUser.userId)
        if (existIdx !== -1) {
          onlineUsers.value[existIdx].userName = newUser.userName
          onlineUsers.value[existIdx].avatar = newUser.avatar
          onlineUsers.value[existIdx].signature = newUser.signature
          onlineUsers.value[existIdx].leaving = false
          return
        }
        const entry: OnlineUser = { ...newUser, entering: false, leaving: false }
        onlineUsers.value.push(entry)
        nextTick(() => {
          entry.entering = true
        })
        // 系统消息提示
        messages.value.push({
          id: `sys_${Date.now()}`,
          senderId: 'server',
          senderName: '系统',
          senderAvatar: '',
          isMe: false,
          content: `${newUser.userName || newUser.userId.slice(0, 8)} 加入了群聊`,
          time: formatTime()
        })
        scrollToBottom()
      } else if (action === 'user-left') {
        const leftId = payload.userId as string
        const leftName = (payload.userName as string) || leftId.slice(0, 8)
        const idx = onlineUsers.value.findIndex((u) => u.userId === leftId)
        if (idx !== -1) {
          // 先触发离场动画
          onlineUsers.value[idx].leaving = true
          setTimeout(() => {
            const cur = onlineUsers.value.findIndex((u) => u.userId === leftId)
            if (cur !== -1) onlineUsers.value.splice(cur, 1)
          }, 400) // 等动画播完再移除
        }
        messages.value.push({
          id: `sys_${Date.now()}`,
          senderId: 'server',
          senderName: '系统',
          senderAvatar: '',
          isMe: false,
          content: `${leftName} 离开了群聊`,
          time: formatTime()
        })
        scrollToBottom()
      } else if (action === 'room-users') {
        // 全量更新在线列表
        const users = (payload.roomUsers as OnlineUser[]) || []
        const incoming = users.filter((u) => u.userId !== profile.userId)
        // 合并：保留已有用户的 entering/leaving 状态，更新资料
        const next: OnlineUser[] = []
        for (const u of incoming) {
          const exist = onlineUsers.value.find((o) => o.userId === u.userId)
          if (exist) {
            exist.userName = u.userName
            exist.avatar = u.avatar
            exist.signature = u.signature
            // 取消离场动画
            exist.leaving = false
            next.push(exist)
          } else {
            next.push({ ...u, entering: true, leaving: false })
          }
        }
        onlineUsers.value = next
      }
      break
    }

    case 'text': {
      const fromId = payload.fromId as string
      const fromName = (payload.fromName as string) || fromId.slice(0, 8)
      // 优先用消息捎带的 fromAvatar，没收到就回退到 onlineUsers 缓存
      const fromAvatar = (payload.fromAvatar as string) || getUserAvatar(fromId)
      // 同步更新 onlineUsers 缓存
      const u = findUser(fromId)
      if (u) {
        u.userName = fromName
        if (fromAvatar) u.avatar = fromAvatar
      }
      const content = payload.content as string

      // 跳过自己发的（已经在本地添加了）
      if (fromId === profile.userId) return

      if (!welcomeInserted.value) {
        ensureWelcome()
        welcomeInserted.value = true
      }

      messages.value.push({
        id: `msg_${payload.timestamp || Date.now()}`,
        senderId: fromId,
        senderName: fromName,
        senderAvatar: fromAvatar,
        isMe: false,
        content: content,
        time: formatTime()
      })
      scrollToBottom()
      break
    }

    case 'file': {
      const fromId = payload.fromId as string
      const fromName = (payload.fromName as string) || fromId.slice(0, 8)
      const fromAvatar = (payload.fromAvatar as string) || getUserAvatar(fromId)
      const u = findUser(fromId)
      if (u) {
        u.userName = fromName
        if (fromAvatar) u.avatar = fromAvatar
      }
      const fileName = payload.fileName as string

      if (fromId === profile.userId) return

      if (!welcomeInserted.value) {
        ensureWelcome()
        welcomeInserted.value = true
      }

      messages.value.push({
        id: `msg_${payload.timestamp || Date.now()}`,
        senderId: fromId,
        senderName: fromName,
        senderAvatar: fromAvatar,
        isMe: false,
        content: `📎 发送了文件: ${fileName}`,
        time: formatTime()
      })
      scrollToBottom()
      break
    }

    case 'error':
      console.warn('[Chat] 服务端错误:', payload.message)
      break
  }
}

function formatTime(): string {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

/** 立即发送 profile_update 到服务端，同步完整资料 */
function sendProfileUpdate(): void {
  if (!window.serverApi || !serverConnected.value) return
  window.serverApi.sendMessage({
    type: 'profile_update',
    payload: {
      userId: profile.userId,
      nickname: profile.nickname,
      signature: profile.signature,
      avatar: profile.avatar
    }
  })
}

onMounted(async () => {
  document.addEventListener('click', onDocumentClick)

  // 监听服务端连接状态
  if (window.serverApi) {
    try {
      const info = await window.serverApi.getStatus()
      serverConnected.value = info.status === 'connected'
      if (info.host) serverHost.value = info.host
      if (info.port) serverPort.value = info.port
    } catch { /* ignore */ }

    unsubServerStatus = window.serverApi.onStatusChange((info) => {
      const wasConnected = serverConnected.value
      serverConnected.value = info.status === 'connected'
      if (info.host) serverHost.value = info.host as string
      if (info.port) serverPort.value = info.port as number

      // 连接成功后立即发送 profile_update 同步资料
      if (!wasConnected && info.status === 'connected') {
        sendProfileUpdate()
      }
    })

    // 监听服务端推送消息
    unsubServerMessage = window.serverApi.onMessage((msg) => {
      handleServerMessage(msg)
    })

    // 告诉 main 进程：renderer 已就绪，可以 flush 之前缓存的消息
    // 这必须放在订阅 onMessage 之后立刻调用，否则 welcome/room-users 等
    // 在订阅前到达的消息会被丢弃
    window.serverApi.ready()

    // 如果已经连接了，立即同步资料
    if (serverConnected.value) {
      sendProfileUpdate()
    }
  }
})

onUnmounted(() => {
  document.removeEventListener('click', onDocumentClick)
  if (hideTimer) clearTimeout(hideTimer)
  if (profileSaveTimer) clearTimeout(profileSaveTimer)
  unsubServerStatus?.()
  unsubServerMessage?.()
})
</script>

<template>
  <div class="chat-container">
    <!-- ==================== 在线客户端列表 ==================== -->
    <aside class="client-sidebar" :class="{ collapsed: !showClientList }">
      <div class="client-sidebar-header" @click="toggleClientList">
        <div class="client-sidebar-title">
          <span class="client-count-dot" :class="{ online: clientCount > 0 }"></span>
          <span class="client-count-text">在线 <strong>{{ clientCount }}</strong></span>
        </div>
        <svg
          class="client-toggle-arrow"
          :class="{ expanded: showClientList }"
          width="16" height="16" viewBox="0 0 24 24"
        >
          <path fill="currentColor" d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/>
        </svg>
      </div>

      <Transition name="sidebar-slide">
        <ul v-show="showClientList" class="client-list">
          <TransitionGroup name="client-item">
            <li
              v-for="user in onlineUsers"
              :key="user.userId"
              class="client-row"
              :class="{ entering: user.entering, leaving: user.leaving }"
            >
              <div class="client-avatar-wrap">
                <div
                  class="client-avatar"
                  :style="user.avatar ? { backgroundImage: `url(${resolveAvatarUrl(user.avatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: hashColor(user.userId) }"
                >
                  <template v-if="!user.avatar">{{ (user.userName || user.userId)[0]?.toUpperCase() || '?' }}</template>
                </div>
                <span class="client-online-dot"></span>
              </div>
              <div class="client-info">
                <span class="client-name">{{ user.userName || user.userId.slice(0, 8) }}</span>
                <span v-if="user.signature" class="client-signature">{{ user.signature.slice(0, 16) }}{{ user.signature.length > 16 ? '...' : '' }}</span>
                <span v-else class="client-signature muted">在线</span>
              </div>
            </li>
          </TransitionGroup>
          <li v-if="onlineUsers.length === 0" class="client-empty">
            <span>暂无其他在线用户</span>
          </li>
        </ul>
      </Transition>
    </aside>

    <section class="chat-main">
      <header class="chat-header">
        <div class="chat-header-left">
          <div class="avatar group-avatar">群</div>
          <div class="chat-header-info">
            <span class="chat-title">欢乐群聊</span>
            <span class="chat-subtitle">{{ serverConnected ? (clientCount > 0 ? `在线 ${clientCount} 人 · ${displayNameShort}` : displayNameShort) : '未连接' }}</span>
          </div>
        </div>

        <div class="chat-header-right">
          <!-- 用户徽章：点击打开资料卡 -->
          <NTooltip trigger="hover" :z-index="10001">
            <template #trigger>
              <div class="user-badge" @click="openProfileModal">
            <div
              class="avatar tiny user-avatar"
              :style="userAvatar ? { backgroundImage: `url(${resolveAvatarUrl(userAvatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: myAvatarColor }"
            >
              <template v-if="!userAvatar">{{ avatarLetter }}</template>
            </div>
            <span class="user-nickname">{{ displayNameShort }}</span>
            <svg class="edit-icon" width="12" height="12" viewBox="0 0 24 24">
              <path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>
            </svg>
            </div>
            </template>
            查看 / 编辑个人资料
          </NTooltip>
        </div>
      </header>

      <!-- 消息列表 -->
      <div ref="messageListEl" class="message-list">
        <div class="time-divider"><span>今天</span></div>

        <div v-if="messages.length === 0" class="welcome-placeholder">
          <span>{{ welcomeName }}，发送第一条消息开始群聊吧 ✨</span>
        </div>

        <template v-for="msg in messages" :key="msg.id">
          <div v-if="msg.senderId === 'server'" class="system-msg">
            <span class="system-msg-text">{{ msg.content }}</span>
          </div>
          <div
            v-else
            class="message-row"
            :class="msg.isMe ? 'sent' : 'received'"
          >
            <div
              v-if="!msg.isMe"
              class="avatar tiny msg-avatar"
              :style="msg.senderAvatar ? { backgroundImage: `url(${resolveAvatarUrl(msg.senderAvatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: senderColor(msg.senderId) }"
              @mouseenter="showHoverCard($event, msg)"
              @mouseleave="hideHoverCard"
            >
              <template v-if="!msg.senderAvatar">{{ senderLetter(msg.senderName) }}</template>
            </div>
            <div class="bubble" :class="msg.isMe ? 'bubble-sent' : 'bubble-received'">
              <div v-if="!msg.isMe" class="bubble-name">{{ msg.senderName }}</div>
              <img v-if="msg.image" :src="msg.image" class="bubble-image" alt="图片" />
              <template v-else>{{ msg.content }}</template>
            </div>
            <div
              v-if="msg.isMe"
              class="avatar tiny msg-avatar"
              :style="userAvatar ? { backgroundImage: `url(${resolveAvatarUrl(userAvatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: myAvatarColor }"
            >
              <template v-if="!userAvatar">{{ avatarLetter }}</template>
            </div>
          </div>
        </template>
      </div>

      <!-- 底部输入区域 -->
      <div class="chat-input-area">
        <!-- 工具栏 -->
        <div class="chat-toolbar">
          <!-- 表情 -->
          <div ref="emojiPanelRef" class="tool-item emoji-wrapper">
            <NTooltip trigger="hover">
              <template #trigger>
                <button class="tool-btn" :class="{ active: showEmoji, disabled: !serverConnected }" :disabled="!serverConnected" @click="toggleEmoji">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <path d="M8 14s1.5 2 4 2 4-2 4-2"/>
                <line x1="9" y1="9" x2="9.01" y2="9"/>
                <line x1="15" y1="9" x2="15.01" y2="9"/>
              </svg>
            </button>
              </template>
              表情
            </NTooltip>
            <div v-if="showEmoji" class="emoji-panel">
              <div class="emoji-cats">
                <NTooltip v-for="(cat, i) in emojiCategories" :key="cat.name" trigger="hover">
                  <template #trigger>
                    <button
                      class="emoji-cat-btn"
                      :class="{ active: activeEmojiCat === i }"
                      @click="popEmojiCat(i)"
                    >
                      {{ cat.emojis[0] }}
                    </button>
                  </template>
                  {{ cat.name }}
                </NTooltip>
              </div>
              <Transition name="emoji-fade" mode="out-in">
                <div class="emoji-grid" :key="activeEmojiCat">
                  <button
                    v-for="(em, j) in emojiCategories[activeEmojiCat].emojis"
                    :key="j"
                    class="emoji-item"
                    @click="insertEmoji(em)"
                  >{{ em }}</button>
                </div>
              </Transition>
            </div>
          </div>

          <!-- 图片 -->
          <NTooltip trigger="hover">
            <template #trigger>
              <button class="tool-btn" :class="{ disabled: !serverConnected }" :disabled="!serverConnected" @click="pickChatImage">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
              <circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
          </button>
              </template>
              发送图片
            </NTooltip>

          <!-- 语音 -->
          <NTooltip trigger="hover">
            <template #trigger>
              <button class="tool-btn" :class="{ disabled: !serverConnected }" :disabled="!serverConnected">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
              <line x1="12" y1="19" x2="12" y2="23"/>
              <line x1="8" y1="23" x2="16" y2="23"/>
            </svg>
          </button>
              </template>
              语音消息（即将开放）
            </NTooltip>

          <!-- 视频 -->
          <NTooltip trigger="hover">
            <template #trigger>
              <button class="tool-btn" :class="{ disabled: !serverConnected }" :disabled="!serverConnected">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="23 7 16 12 23 17 23 7"/>
              <rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
            </svg>
          </button>
              </template>
              视频通话（即将开放）
            </NTooltip>
        </div>

        <div class="input-row">
          <input
            v-model="inputText"
            type="text"
            class="chat-input"
            :class="{ disabled: !serverConnected }"
            :placeholder="serverConnected ? '输入消息...' : '未连接到服务器，无法发送消息'"
            :disabled="!serverConnected"
            @keyup.enter="serverConnected && sendMessage()"
          />
          <button
            class="send-btn"
            :class="{ disabled: !inputText.trim() || !serverConnected }"
            :disabled="!serverConnected"
            @click="sendMessage"
          >
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path fill="currentColor" d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
            </svg>
          </button>
        </div>
      </div>
    </section>

    <!-- ==================== 个人信息弹窗 ==================== -->
    <Teleport to="body">
      <Transition name="profile">
        <div v-if="showProfileModal" class="profile-overlay" @click.self="closeAndSave">
        <div class="profile-card">
          <button class="profile-close-btn" @click="closeAndSave">
            <svg width="18" height="18" viewBox="0 0 24 24">
              <line x1="18" y1="6" x2="6" y2="18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
              <line x1="6" y1="6" x2="18" y2="18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
            </svg>
          </button>

          <!-- 头像区域 -->
          <div class="profile-avatar-section">
            <div class="profile-avatar-wrapper" @click="pickAvatar">
              <div
                class="profile-avatar"
                :style="editAvatar ? { backgroundImage: `url(${resolveAvatarUrl(editAvatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: myAvatarColor }"
              >
                <template v-if="!editAvatar">{{ avatarLetter }}</template>
              </div>
              <div class="profile-avatar-overlay">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path d="M12 4C7.58 4 4 7.58 4 12s3.58 8 8 8 8-3.58 8-8-3.58-8-8-8z" stroke="white" stroke-width="2"/>
                  <path d="M12 8v8M8 12h8" stroke="white" stroke-width="2" stroke-linecap="round"/>
                </svg>
              </div>
            </div>
            <button class="profile-upload-btn" @click="pickAvatar">上传</button>
          </div>

          <!-- 昵称 -->
          <div class="profile-field">
            <label class="profile-label">昵称</label>
            <input
              v-model="editNickname"
              class="profile-input"
              placeholder="设定你的昵称"
              maxlength="16"
              @input="onProfileFieldChange"
            />
          </div>

          <!-- 个性签名 -->
          <div class="profile-field">
            <label class="profile-label">个性签名</label>
            <input
              v-model="editSignature"
              class="profile-input"
              placeholder="写一句介绍自己..."
              maxlength="40"
              @input="onProfileFieldChange"
            />
          </div>

          <!-- UUID 只读 -->
          <div class="profile-field">
            <label class="profile-label">用户 ID</label>
            <div class="profile-uuid">
              <code>{{ profile.userId }}</code>
              <NTooltip trigger="hover" :z-index="10001">
                <template #trigger>
                  <button class="uuid-copy-btn" @click="navigator.clipboard.writeText(profile.userId)">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                </svg>
              </button>
                </template>
                复制
              </NTooltip>
            </div>
          </div>

          <button class="profile-save-btn" @click="closeAndSave">
            完成
          </button>
        </div>
      </div>
      </Transition>
    </Teleport>

    <!-- ==================== 鼠标悬停迷你信息卡 ==================== -->
    <Teleport to="body">
      <div
        v-show="hoverCard.visible"
        class="hover-mini-card"
        :style="{ left: hoverCard.x + 'px', top: hoverCard.y + 'px' }"
        @mouseenter="keepHoverCard"
        @mouseleave="hideHoverCard"
      >
        <div
          class="mini-avatar"
          :style="hoverCard.senderAvatar ? { backgroundImage: `url(${resolveAvatarUrl(hoverCard.senderAvatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: senderColor(hoverCard.senderId) }"
        >
          <template v-if="!hoverCard.senderAvatar">{{ senderLetter(hoverCard.senderName) }}</template>
        </div>
        <div class="mini-info">
          <div class="mini-name">{{ hoverCard.senderName }}</div>
          <div class="mini-id">{{ hoverCard.senderId.slice(0, 8) }}</div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* ==================== 整体布局 ==================== */
.chat-container {
  display: flex;
  width: 100%;
  height: 100%;
  background: var(--bg-primary);
}

.chat-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* ==================== 在线客户端列表侧栏 ==================== */
.client-sidebar {
  width: 200px;
  min-width: 200px;
  border-right: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
  display: flex;
  flex-direction: column;
  transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  overflow: hidden;
}

.client-sidebar.collapsed {
  width: 40px;
  min-width: 40px;
}

.client-sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  cursor: pointer;
  user-select: none;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
  transition: background 0.15s;
}

.client-sidebar-header:hover {
  background: var(--bg-card);
}

.client-sidebar-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
}

.client-sidebar.collapsed .client-sidebar-title {
  opacity: 0;
}

.client-count-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #6b7280;
  flex-shrink: 0;
  transition: background 0.3s, box-shadow 0.3s;
}

.client-count-dot.online {
  background: #22c55e;
  box-shadow: 0 0 6px rgba(34, 197, 94, 0.5);
}

.client-count-text strong {
  color: var(--text-primary);
  font-weight: 700;
}

.client-toggle-arrow {
  color: var(--text-muted);
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  flex-shrink: 0;
}

.client-toggle-arrow.expanded {
  transform: rotate(180deg);
}

.client-sidebar.collapsed .client-toggle-arrow {
  opacity: 0;
}

/* 侧栏展开/收起过渡 */
.sidebar-slide-enter-active,
.sidebar-slide-leave-active {
  transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  overflow: hidden;
}

.sidebar-slide-enter-from,
.sidebar-slide-leave-to {
  opacity: 0;
  max-height: 0;
}

.sidebar-slide-enter-to,
.sidebar-slide-leave-from {
  opacity: 1;
  max-height: 600px;
}

/* 用户列表 */
.client-list {
  list-style: none;
  margin: 0;
  padding: 6px 8px;
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
}

.client-list::-webkit-scrollbar { width: 3px; }
.client-list::-webkit-scrollbar-track { background: transparent; }
.client-list::-webkit-scrollbar-thumb {
  background: var(--border-card);
  border-radius: 2px;
}

/* 单个用户条目 */
.client-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 8px;
  cursor: default;
  transition: background 0.15s;
}

.client-row:hover {
  background: var(--bg-card);
}

/* TransitionGroup 入场动画 */
.client-item-enter-active {
  transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.client-item-leave-active {
  transition: all 0.35s cubic-bezier(0.4, 0, 0.6, 1);
  position: absolute;
}

.client-item-enter-from {
  opacity: 0;
  transform: translateX(-30px) scale(0.9);
}

.client-item-leave-to {
  opacity: 0;
  transform: translateX(-30px) scale(0.85);
}

.client-item-move {
  transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* 用户入场完成态 */
.client-row.entering {
  animation: clientPopIn 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
}

@keyframes clientPopIn {
  0% { opacity: 0; transform: translateX(-20px) scale(0.85); }
  60% { transform: translateX(3px) scale(1.03); }
  100% { opacity: 1; transform: translateX(0) scale(1); }
}

/* 用户离场 */
.client-row.leaving {
  animation: clientFadeOut 0.35s cubic-bezier(0.4, 0, 0.6, 1) forwards;
  pointer-events: none;
}

@keyframes clientFadeOut {
  0% { opacity: 1; transform: translateX(0) scale(1); }
  100% { opacity: 0; transform: translateX(20px) scale(0.8); }
}

/* 头像 */
.client-avatar-wrap {
  position: relative;
  flex-shrink: 0;
}

.client-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.client-row:hover .client-avatar {
  transform: scale(1.1);
}

.client-online-dot {
  position: absolute;
  bottom: 0;
  right: -1px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #22c55e;
  border: 2px solid var(--bg-secondary);
  animation: onlinePulse 2s ease-in-out infinite;
}

@keyframes onlinePulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.6); }
  50% { box-shadow: 0 0 0 4px rgba(34, 197, 94, 0); }
}

/* 用户信息 */
.client-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
}

.client-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.client-signature {
  font-size: 10px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.client-signature.muted {
  font-style: italic;
  opacity: 0.5;
}

/* 空状态 */
.client-empty {
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 24px 0;
}

.client-empty span {
  font-size: 11px;
  color: var(--text-muted);
  font-style: italic;
}

/* ==================== 标题栏 ==================== */
.chat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
}

.chat-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.chat-header-info {
  display: flex;
  flex-direction: column;
}

.chat-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.chat-subtitle {
  font-size: 11px;
  color: var(--text-muted);
}

.chat-header-right {
  display: flex;
  align-items: center;
}

/* ==================== 用户徽章 ==================== */
.user-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px 3px 4px;
  border-radius: 18px;
  background: var(--bg-card);
  cursor: pointer;
  transition: background var(--transition-fast);
}

.user-badge:hover {
  background: var(--bg-card-hover);
}

.user-avatar {
  width: 24px;
  height: 24px;
  font-size: 10px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-weight: 700;
  flex-shrink: 0;
}

.user-nickname {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-primary);
}

.edit-icon {
  color: var(--text-muted);
  flex-shrink: 0;
  opacity: 0;
  transition: opacity var(--transition-fast);
}

.user-badge:hover .edit-icon {
  opacity: 1;
}

/* ==================== 头像通用 ==================== */
.avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  font-weight: 600;
  flex-shrink: 0;
}

.group-avatar {
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
}

.avatar.tiny {
  width: 28px;
  height: 28px;
  font-size: 11px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-weight: 600;
  color: #fff;
}

.msg-avatar {
  cursor: pointer;
  transition: transform 0.2s;
}

.msg-avatar:hover {
  transform: scale(1.1);
}

/* ==================== 消息列表 ==================== */
.message-list {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.time-divider {
  display: flex;
  justify-content: center;
  margin: 10px 0 14px;
}

.time-divider span {
  font-size: 11px;
  color: var(--text-muted);
  padding: 2px 10px;
  border-radius: 10px;
  background: var(--bg-card);
}

.welcome-placeholder {
  display: flex;
  justify-content: center;
  padding: 40px 0;
}

.welcome-placeholder span {
  font-size: 13px;
  color: var(--text-muted);
  padding: 6px 16px;
  border-radius: 12px;
  background: var(--bg-card);
}

.system-msg {
  display: flex;
  justify-content: center;
  padding: 2px 0;
}

.system-msg-text {
  font-size: 11px;
  color: var(--text-muted);
  padding: 3px 12px;
  border-radius: 10px;
  background: var(--bg-card);
}

.message-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  animation: msgIn 0.3s ease-out;
}

@keyframes msgIn {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
}

.message-row.sent { justify-content: flex-end; }
.message-row.received { justify-content: flex-start; }

.bubble {
  max-width: 65%;
  padding: 8px 14px 10px;
  border-radius: 16px;
  font-size: 13px;
  line-height: 1.5;
  word-break: break-word;
}

.bubble-name {
  font-size: 11px;
  font-weight: 600;
  margin-bottom: 2px;
}

.bubble-sent {
  background: var(--accent);
  color: #fff;
  border-bottom-right-radius: 6px;
}

.bubble-sent .bubble-name { color: rgba(255,255,255,0.7); }

.bubble-received {
  background: var(--bg-card);
  color: var(--text-primary);
  border-bottom-left-radius: 6px;
}

.bubble-received .bubble-name { color: var(--accent); }

.bubble-image {
  max-width: 220px;
  max-height: 180px;
  border-radius: 8px;
  display: block;
  cursor: pointer;
}

/* ==================== 输入区域 ==================== */
.chat-input-area {
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
  padding: 10px 16px 12px;
}

.input-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.chat-input {
  flex: 1;
  height: 38px;
  padding: 0 14px;
  border: 1px solid var(--border-subtle);
  border-radius: 19px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
  transition: all var(--transition-fast);
}

.chat-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}

.chat-input::placeholder { color: var(--text-muted); }

.chat-input.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.send-btn {
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all var(--transition-fast);
}

.send-btn:hover {
  filter: brightness(1.1);
  transform: scale(1.05);
}

.send-btn.disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.send-btn.disabled:hover {
  filter: none;
  transform: none;
}

/* ==================== 底部工具栏 ==================== */
.chat-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 0 8px 2px;
}

.tool-item {
  position: relative;
}

.tool-btn {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s;
}

.tool-btn:hover {
  background: var(--bg-card);
  color: var(--text-primary);
}

.tool-btn.active {
  background: var(--accent);
  color: #fff;
}

.tool-btn.disabled {
  opacity: 0.35;
  cursor: not-allowed;
  pointer-events: none;
}

.tool-btn.disabled:hover {
  background: transparent;
  color: var(--text-muted);
}

/* ==================== 表情面板 ==================== */
.emoji-panel {
  position: absolute;
  bottom: 40px;
  left: 0;
  width: 340px;
  min-height: 240px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.25);
  z-index: 100;
  overflow: hidden;
  animation: emojiUp 0.2s ease;
}

@keyframes emojiUp {
  from { opacity: 0; transform: translateY(10px) scale(0.96); }
  to   { opacity: 1; transform: translateY(0) scale(1); }
}

.emoji-cats {
  display: flex;
  gap: 2px;
  padding: 8px 8px 0;
  border-bottom: 1px solid var(--border-subtle);
}

.emoji-cat-btn {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-size: 16px;
  cursor: pointer;
  transition: all 0.15s;
  display: flex;
  align-items: center;
  justify-content: center;
}

.emoji-cat-btn:hover {
  background: var(--bg-card);
}

.emoji-cat-btn.active {
  background: var(--accent-glow, rgba(99, 102, 241, 0.15));
}

.emoji-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
  padding: 8px;
  max-height: 200px;
  overflow-y: auto;
}

.emoji-item {
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-size: 20px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.12s;
}

.emoji-item:hover {
  background: var(--bg-card);
  transform: scale(1.25);
}

.emoji-grid::-webkit-scrollbar { width: 3px; }
.emoji-grid::-webkit-scrollbar-track { background: transparent; }
.emoji-grid::-webkit-scrollbar-thumb {
  background: var(--border-card);
  border-radius: 2px;
}

/* emoji 面板 tab 切换过渡 */
.emoji-fade-enter-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.emoji-fade-leave-active {
  transition: opacity 0.1s ease, transform 0.1s ease;
}
.emoji-fade-enter-from {
  opacity: 0;
  transform: translateX(16px);
}
.emoji-fade-leave-to {
  opacity: 0;
  transform: translateX(-12px);
}

/* ==================== 个人信息弹窗 ==================== */
.profile-overlay {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(6px);
}

.profile-enter-active {
  transition: opacity 0.25s ease;
}
.profile-leave-active {
  transition: opacity 0.2s ease;
}
.profile-enter-from,
.profile-leave-to {
  opacity: 0;
}

.profile-card {
  position: relative;
  width: 340px;
  background: var(--bg-secondary);
  border-radius: 20px;
  padding: 32px 28px 24px;
  box-shadow: 0 25px 60px rgba(0, 0, 0, 0.3);
  opacity: 1;
}

.profile-enter-active .profile-card {
  animation: cardUp 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.profile-leave-active .profile-card {
  animation: cardDown 0.2s cubic-bezier(0.4, 0, 0.6, 1);
}

@keyframes cardUp {
  from { transform: translateY(30px) scale(0.95); }
  to   { transform: translateY(0) scale(1); }
}
@keyframes cardDown {
  from { transform: translateY(0) scale(1); }
  to   { transform: translateY(20px) scale(0.96); }
}

.profile-close-btn {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: var(--bg-card);
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
}

.profile-close-btn:hover {
  background: var(--bg-card-hover);
  color: var(--text-primary);
}

/* 头像区域 */
.profile-avatar-section {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: 24px;
}

.profile-avatar-wrapper {
  position: relative;
  cursor: pointer;
  width: 80px;
  height: 80px;
}

.profile-avatar {
  width: 80px;
  height: 80px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32px;
  font-weight: 700;
  color: #fff;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
  transition: filter 0.2s;
}

.profile-avatar-wrapper:hover .profile-avatar {
  filter: brightness(0.7);
}

.profile-avatar-overlay {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  opacity: 0;
  transition: opacity 0.2s;
  pointer-events: none;
}

.profile-avatar-wrapper:hover .profile-avatar-overlay {
  opacity: 1;
}

.profile-upload-btn {
  display: block;
  margin: 10px auto 0;
  padding: 4px 18px;
  font-size: 12px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
  border-radius: 12px;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.profile-upload-btn:hover {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}

/* 资料字段 */
.profile-field {
  margin-bottom: 16px;
}

.profile-label {
  display: block;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 6px;
}

.profile-input {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
  transition: border-color 0.2s;
  box-sizing: border-box;
}

.profile-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}

.profile-input::placeholder {
  color: var(--text-muted);
}

/* UUID */
.profile-uuid {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--bg-card);
  border-radius: 10px;
  font-size: 11px;
  color: var(--text-muted);
}

.profile-uuid code {
  font-family: 'SF Mono', 'Fira Code', monospace;
  font-size: 11px;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.uuid-copy-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all 0.2s;
}

.uuid-copy-btn:hover {
  background: var(--bg-card-hover);
  color: var(--accent);
}

/* 保存按钮 */
.profile-save-btn {
  width: 100%;
  height: 40px;
  margin-top: 8px;
  border: none;
  border-radius: 12px;
  background: var(--accent);
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
}

.profile-save-btn:hover {
  filter: brightness(1.1);
}

/* ==================== hover 迷你信息卡 ==================== */
.hover-mini-card {
  position: fixed;
  z-index: 9998;
  transform: translateY(-100%);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  background: var(--bg-secondary);
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.3);
  border: 1px solid var(--border-subtle);
  pointer-events: auto;
  animation: miniIn 0.15s ease;
}

@keyframes miniIn {
  from { opacity: 0; transform: translateY(-90%); }
  to   { opacity: 1; transform: translateY(-100%); }
}

.mini-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 600;
  color: #fff;
  flex-shrink: 0;
}

.mini-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.mini-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
}

.mini-id {
  font-size: 10px;
  color: var(--text-muted);
  font-family: monospace;
}

/* ==================== 滚动条 ==================== */
.message-list::-webkit-scrollbar { width: 4px; }
.message-list::-webkit-scrollbar-track { background: transparent; }
.message-list::-webkit-scrollbar-thumb {
  background: var(--border-card);
  border-radius: 2px;
}
.message-list::-webkit-scrollbar-thumb:hover {
  background: var(--border-hover);
}
</style>
