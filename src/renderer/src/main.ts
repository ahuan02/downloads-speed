import './assets/main.css'

import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import gsap from './gsap'

const app = createApp(App)

// 全局注册 GSAP，任意组件通过 inject('gsap') 或 $gsap 使用
app.provide('gsap', gsap)
app.config.globalProperties.$gsap = gsap

app.use(router)
app.mount('#app')
