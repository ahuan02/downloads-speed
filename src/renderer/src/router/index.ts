import { createRouter, createWebHashHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

// 懒加载函数，暴露出去供预加载
const HomeView = () => import('../views/HomeView.vue')
const VideoChatView = () => import('../views/VideoChatView.vue')

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: HomeView
  },
  {
    path: '/chat',
    name: 'chat',
    component: VideoChatView
  }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes
})

/** 预加载指定路由的组件 chunk */
export function preloadRoute(name: string): void {
  if (name === 'chat') VideoChatView()
}

export default router
