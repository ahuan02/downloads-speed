<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, nextTick, computed, watch } from 'vue'
import { NTooltip } from 'naive-ui'

defineOptions({ name: 'VideoChatView' })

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
  // 避免将超大 base64 写入 localStorage 导致 QuotaExceededError
  const toSave = { ...p }
  if (toSave.avatar && toSave.avatar.startsWith('data:image/')) {
    // base64 过大时不写入 localStorage，只保留服务端 URL 或空字符串
    if (toSave.avatar.length > 50_000) {
      console.warn(`[Chat] 头像 base64 过大 (${toSave.avatar.length} bytes)，不写入 localStorage，待服务端返回 URL 后再写入`)
      return
    }
  }
  try {
    localStorage.setItem(STORAGE_PROFILE, JSON.stringify(toSave))
  } catch (err) {
    console.warn('[Chat] localStorage 写入失败（配额已满）:', err)
  }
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

/** 压缩头像图片：限制最大宽度 200px，输出 JPEG 质量 0.8，防止超大 base64 导致渲染阻塞 */
async function compressAvatarImage(dataUrl: string, maxWidth = 200): Promise<string> {
  return new Promise((resolve) => {
    // 5 秒超时兜底，防止图片解码卡死
    const timeout = setTimeout(() => {
      console.warn('[Chat] 头像压缩超时，使用原始数据（截断）')
      resolve(dataUrl.slice(0, 50_000))
    }, 5000)

    const img = new Image()
    img.onload = () => {
      clearTimeout(timeout)
      try {
        const canvas = document.createElement('canvas')
        let w = img.width
        let h = img.height
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w)
          w = maxWidth
        }
        if (w === 0 || h === 0) { resolve(dataUrl.slice(0, 50_000)); return }
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          // canvas 上下文获取失败（可能 GPU 资源耗尽），返回截断的原始数据兜底
          console.warn('[Chat] canvas 2d 上下文不可用，返回原始数据截断')
          resolve(dataUrl.slice(0, 50_000))
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.8))
      } catch (err) {
        console.warn('[Chat] 头像压缩异常:', err)
        resolve(dataUrl.slice(0, 50_000))
      }
    }
    img.onerror = () => {
      clearTimeout(timeout)
      console.warn('[Chat] 头像图片解码失败，无法压缩')
      resolve('')
    }
    img.src = dataUrl
  })
}

async function pickAvatar(): Promise<void> {
  if (!window.dialogApi) {
    console.warn('[Chat] dialogApi 不可用，请重启应用')
    return
  }
  const dataUrl = await window.dialogApi.openImage()
  if (dataUrl) {
    // 先压缩再显示，防止超大原图导致页面渲染阻塞（卡住无法点击）
    const compressed = await compressAvatarImage(dataUrl)
    editAvatar.value = compressed
    // 上传压缩后的头像到服务端获取持久化 URL
    if (serverConnected.value) {
      const url = await uploadAvatarToServer(compressed)
      if (url) {
        editAvatar.value = url
      }
    }
  }
}

function closeAndSave(): void {
  try {
    // 昵称为空则自动填充 UUID 前 8 位
    const nicknameToSave = editNickname.value.trim() || profile.userId.slice(0, 8)
    profile.avatar = editAvatar.value
    profile.nickname = nicknameToSave
    profile.signature = editSignature.value.trim()
    saveProfile(profile)
    sendProfileUpdate()
  } catch (err) {
    console.warn('[Chat] 保存资料失败:', err)
  } finally {
    closeProfileModal()
  }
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
  isSelf?: boolean         // 是否是自己
}

const onlineUsers = ref<OnlineUser[]>([])
const showClientList = ref(true) // 默认展开
// 包含自己在内的总在线数（包含我），未连接时显示 0
const clientCount = computed(() => serverConnected.value ? onlineUsers.value.length + 1 : 0)

function toggleClientList(): void {
  showClientList.value = !showClientList.value
}

// 服务端为本次连接生成的 userId（每连接独立，welcome 消息里带回）
// 用于在房间列表中识别"自己"的那个连接 — 不能用 profile.userId，
// 因为服务端的 userId 是按连接 uuidv4() 生成的，与 profile.userId 对不上
const myConnectionId = ref('')

// 判断某个 userId 是否代表自己（本连接的连接 ID）
function isSelfUserId(uid: string): boolean {
  if (!uid || !myConnectionId.value) return false
  return uid === myConnectionId.value
}

// 自己的在线信息（用于左侧列表显示"我"）
const selfOnlineUser = computed<OnlineUser>(() => ({
  userId: profile.userId,
  userName: displayName.value,
  avatar: profile.avatar,
  signature: profile.signature,
  isSelf: true,
  entering: false,
  leaving: false
}))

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
const inputEl = ref<HTMLTextAreaElement | null>(null)
const messageListEl = ref<HTMLElement | null>(null)
const welcomeInserted = ref(false)

// ==================== 输入区域可拖拽分割线（15vh ~ 30vh） ====================
const inputAreaHeight = ref(20) // vh
let isResizingInput = false

function onInputResizeStart(e: MouseEvent): void {
  isResizingInput = true
  document.addEventListener('mousemove', onInputResizeMove)
  document.addEventListener('mouseup', onInputResizeEnd)
  document.body.style.cursor = 'ns-resize'
  document.body.style.userSelect = 'none'
  e.preventDefault()
}

function onInputResizeMove(e: MouseEvent): void {
  if (!isResizingInput) return
  const vh = ((window.innerHeight - e.clientY) / window.innerHeight) * 100
  inputAreaHeight.value = Math.max(15, Math.min(30, vh))
}

function onInputResizeEnd(): void {
  isResizingInput = false
  document.removeEventListener('mousemove', onInputResizeMove)
  document.removeEventListener('mouseup', onInputResizeEnd)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

// ==================== 防抖「正在输入」状态 ====================
const typingUsers = ref<Map<string, string>>(new Map())  // userId → userName
let typingSendTimer: ReturnType<typeof setTimeout> | null = null
let typingClearTimer: ReturnType<typeof setTimeout> | null = null

function sendTypingStatus(): void {
  if (!window.serverApi || !serverConnected.value) return
  window.serverApi.sendMessage({ type: 'typing', payload: {} })
}

function onInputWithDebounce(): void {
  // 每 600ms 只发一次 typing 状态
  if (typingSendTimer) clearTimeout(typingSendTimer)
  typingSendTimer = setTimeout(sendTypingStatus, 600)

  // 4s 无输入后清除自己的 typing 状态（本质靠服务端不推送，客户端超时清理）
  if (typingClearTimer) clearTimeout(typingClearTimer)
  typingClearTimer = setTimeout(() => {
    // typing 状态自然过期，不主动发 stop
  }, 4000)
}

// ==================== 输入框自适应高度（RAF 批处理防抖） ====================
let inputResizeRaf: number | null = null
function onInputResize(): void {
  // 输入时触发防抖 typing
  if (inputText.value.trim()) {
    onInputWithDebounce()
  }
  // 用 requestAnimationFrame 批处理高度计算，避免每按键都触发 layout 重排
  if (inputResizeRaf) return
  inputResizeRaf = requestAnimationFrame(() => {
    const el = inputEl.value
    if (el) {
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, Math.floor(window.innerHeight * 0.2)) + 'px'
    }
    inputResizeRaf = null
  })
}

// Enter 发送，Shift+Enter 换行
function onEnterSend(e: KeyboardEvent): void {
  if (e.shiftKey) return
  e.preventDefault()
  if (serverConnected.value) sendMessage()
}

// ==================== 新消息提示（滚动不在底部时悬浮按钮） ====================
const newMessageCount = ref(0)
const isAtBottom = ref(true)

function checkAtBottom(): void {
  const el = messageListEl.value
  if (!el) return
  isAtBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80
}

function onMessageListScroll(): void {
  checkAtBottom()
  // 用户自己滚到底部时自动清除计数
  if (isAtBottom.value) {
    newMessageCount.value = 0
  }
}

// ==================== 正在输入指示 ====================
const typingText = computed(() => {
  const names = [...typingUsers.value.values()]
  if (names.length === 0) return ''
  if (names.length === 1) return `${names[0]} 正在输入...`
  if (names.length <= 3) return `${names.join('、')} 正在输入...`
  return `${names.length} 人正在输入...`
})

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

function insertEmoji(emoji: string): void {
  inputText.value += emoji
}

let emojiHideTimer: ReturnType<typeof setTimeout> | null = null

function openEmoji(): void {
  if (emojiHideTimer) { clearTimeout(emojiHideTimer); emojiHideTimer = null }
  showEmoji.value = true
}

function keepEmojiOpen(): void {
  if (emojiHideTimer) { clearTimeout(emojiHideTimer); emojiHideTimer = null }
}

function scheduleEmojiHide(): void {
  emojiHideTimer = setTimeout(() => {
    showEmoji.value = false
  }, 250)
}

function popEmojiCat(idx: number): void {
  activeEmojiCat.value = idx
}

// ==================== 图片消息 ====================
/** 上传图片到服务端，返回 URL 路径；失败则返回 null */
async function uploadImageToServer(dataUrl: string): Promise<string | null> {
  try {
    const uploadUrl = `${serverBaseUrl.value}/api/upload-image`
    console.log('[Chat] 上传图片到:', uploadUrl)
    const resp = await fetch(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl })
    })
    if (!resp.ok) {
      const errorText = await resp.text().catch(() => '')
      console.warn('[Chat] 图片上传失败:', resp.status, errorText)
      return null
    }
    const data = (await resp.json()) as { url?: string; error?: string }
    if (data.error) {
      console.warn('[Chat] 图片上传失败:', data.error)
      return null
    }
    return data.url || null
  } catch (err) {
    console.warn('[Chat] 图片上传异常:', err)
    return null
  }
}

async function pickChatImage(): Promise<void> {
  if (!window.dialogApi) {
    console.warn('[Chat] dialogApi 不可用，请重启应用')
    return
  }
  const dataUrl = await window.dialogApi.openImage()
  if (!dataUrl) return

  if (!serverConnected.value) {
    console.warn('[Chat] 未连接服务端，无法发送图片')
    return
  }

  if (!welcomeInserted.value) {
    ensureWelcome()
    welcomeInserted.value = true
  }

  const now = new Date()
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  // 1. 上传图片到服务端拿 URL
  const imageUrl = await uploadImageToServer(dataUrl)
  if (!imageUrl) {
    messages.value.push({
      id: `sys_${Date.now()}`,
      senderId: 'server',
      senderName: '系统',
      senderAvatar: '',
      isMe: false,
      content: '图片上传失败',
      time
    })
    scrollToBottom()
    return
  }

  // 2. 本地立即显示（用完整 URL）
  const fullImageUrl = imageUrl.startsWith('http')
    ? imageUrl
    : serverBaseUrl.value + imageUrl

  messages.value.push({
    id: `msg_${Date.now()}`,
    senderId: profile.userId,
    senderName: displayName.value,
    senderAvatar: profile.avatar,
    isMe: true,
    content: '',
    time,
    image: fullImageUrl
  })

  // 3. 通知服务端广播图片 URL 给其他人
  window.serverApi?.sendMessage({
    type: 'file',
    payload: {
      fileName: '📷 图片',
      fileSize: dataUrl.length,
      fileType: 'image',
      imageUrl
    }
  })

  scrollToBottom()
}

// ==================== 图片预览 ====================
const previewImage = ref('')

function openImagePreview(src: string): void {
  previewImage.value = src
}

function closeImagePreview(): void {
  previewImage.value = ''
}

function scrollToBottom(smooth = false): void {
  nextTick(() => {
    if (messageListEl.value) {
      messageListEl.value.scrollTo({
        top: messageListEl.value.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto'
      })
      newMessageCount.value = 0
      isAtBottom.value = true
    }
  })
}

// 点击悬浮按钮：滚动到底部并丝滑过渡
function scrollToBottomSmooth(): void {
  scrollToBottom(true)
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
  // 停止 typing 状态
  if (typingSendTimer) { clearTimeout(typingSendTimer); typingSendTimer = null }
  if (typingClearTimer) { clearTimeout(typingClearTimer); typingClearTimer = null }
  // 重置输入框高度
  nextTick(() => {
    if (inputEl.value) {
      inputEl.value.style.height = 'auto'
    }
  })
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
  hoverCard.senderName = getMsgName(msg)
  hoverCard.senderAvatar = getMsgAvatar(msg)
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

// ==================== 头像大图预览 ====================
const avatarPreviewVisible = ref(false)
const avatarPreviewData = reactive({
  avatar: '',
  name: '',
  letter: '',
  color: ''
})
function openAvatarPreview(): void {
  if (!hoverCard.senderAvatar) return
  avatarPreviewData.avatar = resolveAvatarUrl(hoverCard.senderAvatar)
  avatarPreviewData.name = hoverCard.senderName
  avatarPreviewData.letter = senderLetter(hoverCard.senderName)
  avatarPreviewData.color = senderColor(hoverCard.senderId)
  avatarPreviewVisible.value = true
  // 预览打开后隐藏 hover 卡片
  hoverCard.visible = false
}
function closeAvatarPreview(): void {
  avatarPreviewVisible.value = false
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

// 响应式获取某条消息最终应该显示的头像 URL
// 自己发的 → profile.avatar（最新）
// 别人发的 → onlineUsers 缓存中的最新
function getMsgAvatar(msg: Message): string {
  if (msg.isMe) return profile.avatar
  return findUser(msg.senderId)?.avatar || msg.senderAvatar
}

function getMsgName(msg: Message): string {
  if (msg.isMe) return displayName.value
  return findUser(msg.senderId)?.userName || msg.senderName
}

// ==================== 接收服务端消息 ====================
function handleServerMessage(msg: Record<string, unknown>): void {
  const type = msg.type as string
  const payload = msg.payload as Record<string, unknown>

  // 调试日志：收到每条消息的类型
  if (type === 'system') {
    console.log(`[VideoChat] 收到 system 消息: action=${payload.action}, userId=${payload.userId}, myConnId=${myConnectionId.value || '(空)'}`)
  } else {
    console.log(`[VideoChat] 收到消息: type=${type}`)
  }

  switch (type) {
    case 'system': {
      const action = payload.action as string
      if (action === 'welcome') {
        // 记录服务端给本次连接分配的 userId，用于从房间列表中识别"自己"
        const myId = payload.userId as string
        if (myId) myConnectionId.value = myId

        // 初始化在线用户列表
        const users = (payload.roomUsers as OnlineUser[]) || []
        console.log(`[VideoChat] welcome: myId=${myConnectionId.value}, 收到 ${users.length} 个用户:`,
          users.map(u => `${u.userName}(${u.userId.slice(0, 8)})`).join(', '))
        // 移除自己（本连接的服务端 userId）
        const newList = users
          .filter((u) => !isSelfUserId(u.userId))
          .map((u) => ({ ...u, entering: false, leaving: false }))
        onlineUsers.value = newList
        // 对每个用户做进场动画
        onlineUsers.value.forEach((u, i) => {
          setTimeout(() => { u.entering = true }, i * 80)
        })
      } else if (action === 'user-joined') {
        const newUser = payload.user as OnlineUser
        if (!newUser || !newUser.userId) return
        if (isSelfUserId(newUser.userId)) return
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
      } else if (action === 'room-users') {
        // 记录服务端给本次连接分配的 userId（welcome 之外的兜底来源）
        const myId = payload.userId as string
        if (myId) myConnectionId.value = myId

        // 全量更新在线列表
        const users = (payload.roomUsers as OnlineUser[]) || []
        console.log(`[VideoChat] room-users: myId=${myConnectionId.value}, 收到 ${users.length} 个用户:`,
          users.map(u => `${u.userName}(${u.userId.slice(0, 8)})`).join(', '))
        const incoming = users.filter((u) => !isSelfUserId(u.userId))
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
      } else if (action === 'typing') {
        const typingId = payload.userId as string
        const typingName = (payload.userName as string) || ''
        if (isSelfUserId(typingId) || !typingId || !typingName) return
        typingUsers.value.set(typingId, typingName)
        // 2s 后自动清除（如果没收到新 typing 就消失）
        setTimeout(() => {
          typingUsers.value.delete(typingId)
        }, 2000)
      } else if (action === 'server-shutdown') {
        // 服务端主动关闭，停止重连并更新状态
        serverConnected.value = false
        onlineUsers.value = []
        window.serverApi?.markShutdown()
        // 显示系统消息
        messages.value.push({
          id: `sys_${Date.now()}`,
          senderId: 'server',
          senderName: '系统',
          senderAvatar: '',
          isMe: false,
          content: (payload.message as string) || '服务器已关闭，请重新连接',
          time: formatTime()
        })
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
      if (isSelfUserId(fromId)) return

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
      const imageUrl = payload.imageUrl as string | undefined

      if (isSelfUserId(fromId)) return

      if (!welcomeInserted.value) {
        ensureWelcome()
        welcomeInserted.value = true
      }

      // 如果是图片且有 URL，渲染图片消息
      if (imageUrl) {
        const fullImageUrl = imageUrl.startsWith('http')
          ? imageUrl
          : serverBaseUrl.value + imageUrl
        messages.value.push({
          id: `msg_${payload.timestamp || Date.now()}`,
          senderId: fromId,
          senderName: fromName,
          senderAvatar: fromAvatar,
          isMe: false,
          content: '',
          time: formatTime(),
          image: fullImageUrl
        })
      } else {
        // 普通文件消息
        messages.value.push({
          id: `msg_${payload.timestamp || Date.now()}`,
          senderId: fromId,
          senderName: fromName,
          senderAvatar: fromAvatar,
          isMe: false,
          content: `📎 发送了文件: ${fileName}`,
          time: formatTime()
        })
      }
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

/** 发送 auth 消息（连接成功后用最新 profile 注册） */
function sendAuth(): void {
  if (!window.serverApi || !serverConnected.value) return
  const fallbackName = profile.userId ? profile.userId.slice(0, 8) : 'Anonymous'
  const userName = profile.nickname || fallbackName
  console.log('[VideoChat] 发 auth: userId=' + profile.userId.slice(0, 8) + ', userName=' + userName)
  window.serverApi.sendMessage({
    type: 'auth',
    payload: {
      userId: profile.userId,
      userName,
      avatar: profile.avatar || '',
      signature: profile.signature || ''
    }
  })
}

// ==================== CSS 消息入场动画 + 未读计数 ====================

// 监听消息列表变化，对新消息添加 CSS 入场动画
// 如果用户查看历史消息（不在底部），则不自动滚动，改用悬浮按钮提示
watch(
  () => messages.value.length,
  async (newLen, oldLen) => {
    if (oldLen === undefined || newLen <= oldLen) return
    await nextTick()

    // 检查是否在底部
    checkAtBottom()
    const shouldScroll = isAtBottom.value

    // 在底部 → 自动跟随滚动（接收消息时）；不在底部 → 累加计数提示
    if (shouldScroll) {
      scrollToBottom()
    } else {
      newMessageCount.value += (newLen - oldLen)
    }

    const rows = messageListEl.value?.querySelectorAll('.message-row')
    if (!rows || rows.length === 0) return
    const lastRow = rows[rows.length - 1] as HTMLElement
    if (!lastRow) return
    const isSent = lastRow.classList.contains('sent')
    lastRow.style.setProperty('--msg-x-from', isSent ? '80px' : '-80px')
    lastRow.classList.add('message-enter')
    lastRow.addEventListener('animationend', () => {
      lastRow.classList.remove('message-enter')
    }, { once: true })
  }
)

onMounted(async () => {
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

      // 连接成功后立即发 auth 消息（用最新 profile 注册到服务端）
      if (!wasConnected && info.status === 'connected') {
        sendAuth()
        // 同时主动拉一次房间成员列表（防止 Welcome 等被漏掉）
        window.serverApi.sendMessage({ type: 'get_room_users', payload: {} })
      }
      // 断开时清除 typing 状态
      if (info.status === 'disconnected') {
        typingUsers.value.clear()
      }
    })

    // 监听服务端推送消息
    unsubServerMessage = window.serverApi.onMessage((msg) => {
      handleServerMessage(msg)
    })

    // 告诉 main 进程：renderer 已就绪，可以 flush 之前缓存的消息
    // 必须在注册 onMessage 之后立刻调用！
    console.log('[VideoChat] onMessage 已注册，调用 serverApi.ready() flush 缓冲区')
    window.serverApi.ready()

    // 主动拉一次房间成员列表（关键修复）：
    // TitleBar 阶段会先连接并发送 auth，但那时 VideoChatView 还没注册 onMessage
    // 会导致 welcome/room-users 等消息走缓冲。现在 buffer 机制已修复，
    // ready() 已经 flush 了欢迎消息，这里再拉一次确保万无一失。
    if (serverConnected.value) {
      console.log('[VideoChat] 服务已连接，主动拉取 get_room_users')
      window.serverApi.sendMessage({ type: 'get_room_users', payload: {} })
    }

    // 如果已经连接了，立即用最新 profile 重新 auth
    if (serverConnected.value) {
      sendAuth()
    }
  }

  // 监听滚动位置，判断是否在底部
  await nextTick()
  if (messageListEl.value) {
    messageListEl.value.addEventListener('scroll', onMessageListScroll, { passive: true })
  }
})

onUnmounted(() => {
  if (hideTimer) clearTimeout(hideTimer)
  if (emojiHideTimer) clearTimeout(emojiHideTimer)
  if (typingSendTimer) clearTimeout(typingSendTimer)
  if (typingClearTimer) clearTimeout(typingClearTimer)
  if (inputResizeRaf) cancelAnimationFrame(inputResizeRaf)
  if (isResizingInput) {
    document.removeEventListener('mousemove', onInputResizeMove)
    document.removeEventListener('mouseup', onInputResizeEnd)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }
  unsubServerStatus?.()
  unsubServerMessage?.()
  messageListEl.value?.removeEventListener('scroll', onMessageListScroll)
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
          <!-- 未连接时显示提示 -->
          <li v-if="!serverConnected" class="client-empty">
            <span>点击上方输入服务器地址并连接</span>
          </li>
          <template v-else>
          <TransitionGroup name="client-item">
            <li
              :key="selfOnlineUser.userId"
              class="client-row self"
            >
              <div class="client-avatar-wrap">
                <div
                  class="client-avatar"
                  :style="selfOnlineUser.avatar ? { backgroundImage: `url(${resolveAvatarUrl(selfOnlineUser.avatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: myAvatarColor }"
                >
                  <template v-if="!selfOnlineUser.avatar">{{ avatarLetter }}</template>
                </div>
                <span class="client-online-dot"></span>
              </div>
              <div class="client-info">
                <span class="client-name">{{ selfOnlineUser.userName }} <span class="self-tag">(我)</span></span>
                <span v-if="selfOnlineUser.signature" class="client-signature">{{ selfOnlineUser.signature.slice(0, 16) }}{{ selfOnlineUser.signature.length > 16 ? '...' : '' }}</span>
                <span v-else class="client-signature muted">在线</span>
              </div>
            </li>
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
            <span>等待其他人加入...</span>
          </li>
          </template>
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
              :style="getMsgAvatar(msg) ? { backgroundImage: `url(${resolveAvatarUrl(getMsgAvatar(msg))})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: senderColor(msg.senderId) }"
              @mouseenter="showHoverCard($event, msg)"
              @mouseleave="hideHoverCard"
            >
              <template v-if="!getMsgAvatar(msg)">{{ senderLetter(getMsgName(msg)) }}</template>
            </div>
            <div class="bubble" :class="msg.isMe ? 'bubble-sent' : 'bubble-received'">
              <div v-if="!msg.isMe" class="bubble-name">{{ getMsgName(msg) }}</div>
              <img v-if="msg.image" :src="msg.image" class="bubble-image" alt="图片" @click="openImagePreview(msg.image!)" />
              <template v-else>{{ msg.content }}</template>
            </div>
            <div
              v-if="msg.isMe"
              class="avatar tiny msg-avatar"
              :style="getMsgAvatar(msg) ? { backgroundImage: `url(${resolveAvatarUrl(getMsgAvatar(msg))})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: myAvatarColor }"
            >
              <template v-if="!getMsgAvatar(msg)">{{ avatarLetter }}</template>
            </div>
          </div>
        </template>

        <!-- 新消息悬浮按钮：滚动不底部时提示 --> 
        <Transition name="new-msg-btn">
          <button
            v-if="newMessageCount > 0 && !isAtBottom"
            class="new-msg-float-btn"
            @click="scrollToBottomSmooth"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="6 9 12 15 18 9"/>
            </svg>
            <span>{{ newMessageCount }} 条新消息</span>
          </button>
        </Transition>
      </div>

      <!-- 正在输入指示 -->
      <Transition name="typing-fade">
        <div v-if="typingText" class="typing-indicator">
          <span class="typing-dots">
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
          </span>
          <span class="typing-label">{{ typingText }}</span>
        </div>
      </Transition>

      <!-- 可拖拽分割线 -->
      <div class="input-resize-handle" @mousedown="onInputResizeStart">
        <div class="resize-grip"></div>
      </div>

      <!-- 底部输入区域 -->
      <div class="chat-input-area" :style="{ height: inputAreaHeight + 'vh' }">
        <!-- 工具栏 -->
        <div class="chat-toolbar">
          <!-- 表情 -->
          <div ref="emojiPanelRef" class="tool-item emoji-wrapper" @mouseenter="openEmoji" @mouseleave="scheduleEmojiHide">
            <button class="tool-btn" :class="{ active: showEmoji, disabled: !serverConnected }" :disabled="!serverConnected" @mouseenter="keepEmojiOpen">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <path d="M8 14s1.5 2 4 2 4-2 4-2"/>
                <line x1="9" y1="9" x2="9.01" y2="9"/>
                <line x1="15" y1="9" x2="15.01" y2="9"/>
              </svg>
            </button>
            <Transition name="emoji-slide">
              <div v-if="showEmoji" class="emoji-panel" @mouseenter="keepEmojiOpen" @mouseleave="scheduleEmojiHide">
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
            </Transition>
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
          <textarea
            ref="inputEl"
            v-model="inputText"
            class="chat-input"
            :class="{ disabled: !serverConnected }"
            :placeholder="serverConnected ? '输入消息...' : '未连接到服务器，无法发送消息'"
            :disabled="!serverConnected"
            rows="1"
            @input="onInputResize"
            @keydown.enter.exact="onEnterSend"
          ></textarea>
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
          <button class="profile-close-btn" @click="closeProfileModal">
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
        class="hover-mini-card"
        :class="{ 'card-show': hoverCard.visible }"
        :style="{ left: hoverCard.x + 'px', top: hoverCard.y + 'px' }"
        @mouseenter="keepHoverCard"
        @mouseleave="hideHoverCard"
      >
        <div
          class="mini-avatar"
          :class="{ clickable: !!hoverCard.senderAvatar }"
          :style="hoverCard.senderAvatar ? { backgroundImage: `url(${resolveAvatarUrl(hoverCard.senderAvatar)})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: senderColor(hoverCard.senderId) }"
          @click.stop="hoverCard.senderAvatar && openAvatarPreview()"
        >
          <template v-if="!hoverCard.senderAvatar">{{ senderLetter(hoverCard.senderName) }}</template>
        </div>
        <div class="mini-info">
          <div class="mini-name">{{ hoverCard.senderName }}</div>
          <div class="mini-id">{{ hoverCard.senderId.slice(0, 8) }}</div>
        </div>
      </div>
    </Teleport>

    <!-- ==================== 头像大图预览弹窗 ==================== -->
    <Teleport to="body">
      <Transition name="avatar-preview-fade">
        <div v-if="avatarPreviewVisible" class="avatar-preview-overlay" @click.self="closeAvatarPreview">
          <button class="avatar-preview-close" @click="closeAvatarPreview">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
          <div class="avatar-preview-body">
            <img
              :src="avatarPreviewData.avatar"
              class="avatar-preview-image"
              alt="头像预览"
            />
            <div class="avatar-preview-name">{{ avatarPreviewData.name }}</div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- ==================== 图片大屏预览 ==================== -->
    <Teleport to="body">
      <Transition name="img-preview-fade">
        <div v-if="previewImage" class="img-preview-overlay" @click="closeImagePreview">
          <img :src="previewImage" class="img-preview-content" alt="预览" />
          <button class="img-preview-close" @click="closeImagePreview">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </Transition>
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

/* TransitionGroup move 动画（列表位置变动平滑过渡） */
.client-item-move {
  transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* 用户入场：从左侧弹入 */
.client-row.entering {
  animation: clientSlideIn 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
}

@keyframes clientSlideIn {
  0% { opacity: 0; transform: translateX(-40px) scale(0.85); }
  60% { transform: translateX(3px) scale(1.02); }
  100% { opacity: 1; transform: translateX(0) scale(1); }
}

/* 用户离场：丝滑向左侧抽出 */
.client-row.leaving {
  animation: clientSlideOut 0.35s cubic-bezier(0.4, 0, 0.6, 1) forwards;
  pointer-events: none;
}

@keyframes clientSlideOut {
  0% { opacity: 1; transform: translateX(0) scale(1); }
  100% { opacity: 0; transform: translateX(-40px) scale(0.85); }
}

.client-row.self {
  background: rgba(102, 126, 234, 0.08);
  border-left: 2px solid #667eea;
}
.client-row.self .client-name {
  color: #667eea;
  font-weight: 600;
}
.self-tag {
  font-size: 10px;
  background: #667eea;
  color: #fff;
  padding: 0 5px;
  border-radius: 8px;
  margin-left: 4px;
  font-weight: 500;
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
  overflow-x: hidden;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  position: relative; /* 为悬浮按钮提供定位上下文 */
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
}

.message-row.sent { justify-content: flex-end; }
.message-row.received { justify-content: flex-start; }

.message-row.message-enter {
  animation: msg-spring 0.55s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

@keyframes msg-spring {
  0% {
    transform: translateX(var(--msg-x-from, -80px)) scale(0.85);
    opacity: 0;
  }
  60% {
    transform: translateX(calc(var(--msg-x-from, -80px) * -0.08)) scale(1.01);
    opacity: 1;
  }
  80% {
    transform: translateX(calc(var(--msg-x-from, -80px) * 0.03)) scale(0.995);
    opacity: 1;
  }
  100% {
    transform: translateX(0) scale(1);
    opacity: 1;
  }
}

/* ==================== 新消息悬浮提示按钮 ==================== */
.new-msg-float-btn {
  position: absolute;
  bottom: 16px;
  right: 20px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  background: var(--accent);
  color: #fff;
  border: none;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 4px 16px color-mix(in srgb, var(--accent) 35%, transparent);
  white-space: nowrap;
  transition: box-shadow 0.2s, transform 0.2s;
}

.new-msg-float-btn:hover {
  box-shadow: 0 6px 22px color-mix(in srgb, var(--accent) 50%, transparent);
  transform: translateY(-1px);
}

.new-msg-float-btn:active {
  transform: scale(0.96);
}

.new-msg-float-btn svg {
  flex-shrink: 0;
  animation: float-arrow-bounce 1.5s ease-in-out infinite;
}

@keyframes float-arrow-bounce {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(3px); }
}

/* Transition 入场/离场动画 */
.new-msg-btn-enter-active {
  transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.new-msg-btn-leave-active {
  transition: all 0.2s ease-in;
}

.new-msg-btn-enter-from {
  opacity: 0;
  transform: translateY(12px) scale(0.85);
}

.new-msg-btn-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.9);
}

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
  width: 100%;
  height: auto;
  min-width: 160px;
  max-height: 320px;
  object-fit: cover;
  border-radius: 8px;
  display: block;
  cursor: pointer;
  transition: opacity 0.15s;
}
.bubble-image:hover {
  opacity: 0.9;
}

/* ==================== 正在输入指示 ==================== */
.typing-indicator {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 20px 0;
  font-size: 12px;
  color: var(--text-muted);
  min-height: 22px;
}

.typing-dots {
  display: flex;
  align-items: center;
  gap: 3px;
}

.typing-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent);
  animation: typing-bounce 1.2s ease-in-out infinite;
}

.typing-dot:nth-child(1) { animation-delay: 0s; }
.typing-dot:nth-child(2) { animation-delay: 0.15s; }
.typing-dot:nth-child(3) { animation-delay: 0.3s; }

@keyframes typing-bounce {
  0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
  30% { transform: translateY(-4px); opacity: 1; }
}

.typing-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 300px;
}

.typing-fade-enter-active { transition: all 0.25s ease; }
.typing-fade-leave-active { transition: all 0.3s ease; }
.typing-fade-enter-from,
.typing-fade-leave-to { opacity: 0; transform: translateY(-4px); }

/* ==================== 可拖拽输入区域分割线 ==================== */
.input-resize-handle {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 6px;
  cursor: ns-resize;
  background: transparent;
  flex-shrink: 0;
  transition: background 0.15s;
  position: relative;
  z-index: 5;
}

.input-resize-handle:hover {
  background: rgba(102, 126, 234, 0.12);
}

.resize-grip {
  width: 32px;
  height: 3px;
  border-radius: 2px;
  background: var(--border-subtle);
  transition: background 0.15s, width 0.15s;
}

.input-resize-handle:hover .resize-grip {
  background: var(--accent);
  width: 48px;
}

/* ==================== 输入区域 ==================== */
.chat-input-area {
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
  padding: 10px 16px 12px;
}

.input-row {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.chat-input {
  flex: 1;
  min-height: 38px;
  max-height: 20vh;
  padding: 9px 14px;
  border: 1px solid var(--border-subtle);
  border-radius: 3px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 13px;
  font-family: inherit;
  line-height: 1.45;
  outline: none;
  resize: none;
  overflow-y: auto;
  word-wrap: break-word;
  white-space: pre-wrap;
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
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

.chat-input::-webkit-scrollbar { width: 3px; }
.chat-input::-webkit-scrollbar-track { background: transparent; }
.chat-input::-webkit-scrollbar-thumb {
  background: var(--border-card);
  border-radius: 2px;
}

.send-btn {
  flex-shrink: 0;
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
  pointer-events: auto;
}

/* emoji 面板整体进出过渡 */
.emoji-slide-enter-active {
  transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.emoji-slide-leave-active {
  transition: all 0.18s ease;
}
.emoji-slide-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.95);
}
.emoji-slide-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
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
  pointer-events: none;
  opacity: 0;
  transition:
    opacity 0.2s ease,
    transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.hover-mini-card.card-show {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(-100%) scale(1);
}

/* card-show 入场时用 animation 做弹性，退出时靠 transition 渐变消失 */
.hover-mini-card.card-show {
  animation: miniPopIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@keyframes miniPopIn {
  from { opacity: 0; transform: translateY(-90%) scale(0.92); }
  to   { opacity: 1; transform: translateY(-100%) scale(1); }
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

.mini-avatar.clickable {
  cursor: pointer;
  transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.2s;
}
.mini-avatar.clickable:hover {
  transform: scale(1.15);
  box-shadow: 0 0 0 3px rgba(102, 126, 234, 0.35);
}

.mini-id {
  font-size: 10px;
  color: var(--text-muted);
  font-family: monospace;
}

/* ==================== 头像大图预览弹窗 ==================== */
.avatar-preview-overlay {
  position: fixed;
  inset: 0;
  z-index: 10001;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(10px);
}

.avatar-preview-close {
  position: absolute;
  top: 22px;
  right: 22px;
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.7);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
  z-index: 1;
}
.avatar-preview-close:hover {
  background: rgba(255, 255, 255, 0.2);
  color: #fff;
}

.avatar-preview-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  animation: avatarPreviewIn 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.avatar-preview-image {
  width: 200px;
  height: 200px;
  border-radius: 50%;
  object-fit: cover;
  border: 4px solid rgba(255, 255, 255, 0.2);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4);
  background: var(--bg-card, #2d2d3a);
}

.avatar-preview-name {
  font-size: 18px;
  font-weight: 600;
  color: #fff;
  letter-spacing: 0.5px;
}

@keyframes avatarPreviewIn {
  from { opacity: 0; transform: scale(0.7) translateY(20px); }
  to   { opacity: 1; transform: scale(1) translateY(0); }
}

/* 预览弹窗进出过渡 */
.avatar-preview-fade-enter-active {
  transition: opacity 0.25s ease;
}
.avatar-preview-fade-leave-active {
  transition: opacity 0.18s ease;
}
.avatar-preview-fade-enter-from,
.avatar-preview-fade-leave-to {
  opacity: 0;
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

/* ==================== 图片大屏预览遮罩 ==================== */
.img-preview-overlay {
  position: fixed;
  top: 36px;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 8000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.85);
  backdrop-filter: blur(12px);
  cursor: zoom-out;
}

.img-preview-content {
  max-width: 90vw;
  max-height: 90vh;
  object-fit: contain;
  border-radius: 8px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
  cursor: default;
}

.img-preview-close {
  position: absolute;
  top: 20px;
  right: 20px;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s;
}
.img-preview-close:hover {
  background: rgba(255, 255, 255, 0.25);
}

/* 预览进入/退出动画 */
.img-preview-fade-enter-active {
  transition: opacity 0.25s ease;
}
.img-preview-fade-leave-active {
  transition: opacity 0.18s ease;
}
.img-preview-fade-enter-from,
.img-preview-fade-leave-to {
  opacity: 0;
}
</style>
