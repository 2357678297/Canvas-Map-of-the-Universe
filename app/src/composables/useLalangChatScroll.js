// Vue adaptation of DEEIX-Chat/components/ui/message-scroller.tsx (d472483).
// Copyright 2026 DEEIX. Apache-2.0; see docs/lalang-rebuild/DEEIX-STREAMING.md.
import { nextTick, onUnmounted, ref, watch } from 'vue'

export function useLalangChatScroll(viewportRef, contentRef) {
  const atBottom = ref(true)
  let cleanup = () => {}
  let disposed = false

  function pin() {
    const viewport = viewportRef.value
    if (!viewport || !atBottom.value || disposed) return
    viewport.scrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
  }
  function follow() { void nextTick(pin) }
  function toBottom() { atBottom.value = true; follow() }

  watch([viewportRef, contentRef], ([viewport, content]) => {
    cleanup()
    if (!viewport || !content) return
    const gap = () => viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
    const onScroll = () => { atBottom.value = gap() <= 48 }
    // Update before paint; ResizeObserver also catches image/font size changes.
    const mutations = new MutationObserver(pin)
    const resize = new ResizeObserver(pin)
    mutations.observe(content, { childList: true, characterData: true, subtree: true })
    resize.observe(content)
    viewport.addEventListener('scroll', onScroll, { passive: true })
    cleanup = () => {
      mutations.disconnect()
      resize.disconnect()
      viewport.removeEventListener('scroll', onScroll)
    }
    toBottom()
  }, { flush: 'post' })

  onUnmounted(() => { disposed = true; cleanup() })
  return { atBottom, follow, toBottom }
}
