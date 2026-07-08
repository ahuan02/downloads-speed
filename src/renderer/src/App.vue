<script setup lang="ts">
import { ref, provide, watchEffect, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { darkTheme, zhCN, dateZhCN, enUS, dateEnUS } from 'naive-ui'
import TitleBar from './components/TitleBar.vue'
import { useI18n } from './locales'
import { preloadRoute } from './router'

const route = useRoute()
const router = useRouter()
const { locale, t } = useI18n()

// ==================== 主题管理 ====================
const THEME_KEY = 'downloads-speed-theme'
const savedTheme = localStorage.getItem(THEME_KEY)
const isDark = ref(savedTheme !== 'light')

watchEffect(() => {
  document.documentElement.setAttribute('data-theme', isDark.value ? 'dark' : 'light')
  localStorage.setItem(THEME_KEY, isDark.value ? 'dark' : 'light')
})

function toggleTheme(): void {
  isDark.value = !isDark.value
}

// ==================== 语言管理 ====================
const LANG_KEY = 'downloads-speed-lang'
const savedLang = localStorage.getItem(LANG_KEY)
if (savedLang === 'zh' || savedLang === 'en') {
  locale.value = savedLang
}

watchEffect(() => {
  localStorage.setItem(LANG_KEY, locale.value)
})

const isZh = computed(() => locale.value === 'zh')

function toggleLang(): void {
  locale.value = locale.value === 'zh' ? 'en' : 'zh'
}

const naiveLocale = computed(() => (locale.value === 'zh' ? zhCN : enUS))
const naiveDateLocale = computed(() => (locale.value === 'zh' ? dateZhCN : dateEnUS))

provide('toggleTheme', toggleTheme)
provide('isDark', isDark)
provide('toggleLang', toggleLang)
provide('isZh', isZh)

// 导航悬停预加载路由组件，消除切换时的 chunk 加载延迟
function prefetchRoute(name: string): void {
  preloadRoute(name)
}

// 首屏渲染完成后立即预加载非当前路由组件，消除 chunk 加载延迟
onMounted(() => {
  const current = router.currentRoute.value.name as string
  if (current !== 'chat') preloadRoute('chat')
  if (current !== 'home') preloadRoute('home')
})

</script>

<template>
  <n-config-provider :theme="isDark ? darkTheme : null" :locale="naiveLocale" :date-locale="naiveDateLocale" :theme-overrides="{}">
    <n-dialog-provider>
      <n-notification-provider>
        <n-message-provider :container-style="{ top: '44px' }" :max="3">
          <n-loading-bar-provider>
            <TitleBar />
            <div class="app-layout">
              <!-- 左侧导航 -->
              <nav class="sidebar">
                <div class="nav-items">
                  <router-link to="/" class="nav-item" :class="{ active: route.path === '/' }" @mouseenter="prefetchRoute('home')">
                    <svg width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M12 15.575q-.2 0-.375-.062T11.3 15.3l-3.6-3.6q-.3-.3-.288-.7t.288-.7q.3-.3.713-.312t.712.287L11 12.15V5q0-.425.288-.712T12 4t.713.288T13 5v7.15l1.875-1.875q.3-.3.713-.288t.712.313q.275.3.288.7t-.288.7l-3.6 3.6q-.15.15-.325.213t-.375.062M6 20q-.825 0-1.412-.587T4 18v-2q0-.425.288-.712T5 15t.713.288T6 16v2h12v-2q0-.425.288-.712T19 15t.713.288T20 16v2q0 .825-.587 1.413T18 20z"/></svg>
                    <span>{{ t('nav.download') }}</span>
                  </router-link>
                  <router-link to="/chat" class="nav-item" :class="{ active: route.path === '/chat' }" @mouseenter="prefetchRoute('chat')">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    <span>{{ t('nav.chat') }}</span>
                  </router-link>
                </div>
              </nav>
              <!-- 右侧内容区 -->
              <main class="app-content">
                <router-view v-slot="{ Component, route: routeSlot }">
                  <Transition name="fade">
                    <KeepAlive :include="['VideoChatView']">
                      <component :is="Component" :key="routeSlot.path" />
                    </KeepAlive>
                  </Transition>
                </router-view>
              </main>
            </div>
          </n-loading-bar-provider>
        </n-message-provider>
      </n-notification-provider>
    </n-dialog-provider>
  </n-config-provider>
</template>

<style>
.app-layout {
  display: flex;
  width: 100%;
  height: calc(100vh - 36px);
  margin-top: 36px;
  overflow: hidden;
}

/* ====== 左侧导航 ====== */
.sidebar {
  width: 68px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 16px;
  border-right: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
  transition: background 0.4s, border-color 0.4s;
}

.nav-items {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 0 8px;
}

.nav-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 10px 4px 8px;
  border-radius: 10px;
  text-decoration: none;
  color: var(--text-muted);
  transition: all 0.2s;
  cursor: pointer;
}

.nav-item span {
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.3px;
}

.nav-item:hover {
  background: var(--bg-card-hover);
  color: var(--text-secondary);
}

.nav-item.active {
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  color: var(--accent);
}

/* ====== 右侧内容区 ====== */
.app-content {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  position: relative;
}

/* ====== 页面切换动画 ====== */
/* mode="default"：进出同时播放，无空白等待期 */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.fade-enter-active {
  position: absolute;
  inset: 0;
}

.fade-leave-active {
  position: absolute;
  inset: 0;
}

.fade-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
