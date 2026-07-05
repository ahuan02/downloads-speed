import './assets/main.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import gsap from './gsap'
import naive from 'naive-ui'
import { i18nPlugin } from './locales'

const app = createApp(App)

// 全局注册 GSAP，任意组件通过 inject('gsap') 或 $gsap 使用
app.provide('gsap', gsap)
app.config.globalProperties.$gsap = gsap

app.use(createPinia())
app.use(i18nPlugin)
app.use(router)
app.use(naive)
app.mount('#app')

