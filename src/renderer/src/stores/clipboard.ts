import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useClipboardStore = defineStore('clipboard', () => {
  /** 已提示过的剪贴板内容集合（存 trimmed URL），避免同一链接反复弹 */
  const shownUrls = ref<Set<string>>(new Set())

  /** 检查某个 URL 是否已经提示过 */
  function hasShown(url: string): boolean {
    return shownUrls.value.has(url)
  }

  /** 标记某个 URL 已提示过，后续不再弹出 */
  function markShown(url: string): void {
    const trimmed = url.trim()
    if (trimmed) {
      // 触发响应式更新：替换整个 Set
      shownUrls.value = new Set([...shownUrls.value, trimmed])
    }
  }

  return { shownUrls, hasShown, markShown }
})
