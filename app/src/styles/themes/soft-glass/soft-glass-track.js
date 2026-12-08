// Only one rim is active. No viewport overlay and no idle readback or polling.
export function trackGlassRim(doc = document) {
  const view = doc.defaultView
  const reduced = [
    '(prefers-reduced-motion: reduce)',
    '(prefers-reduced-transparency: reduce)',
    '(forced-colors: active)',
  ].map(query => view.matchMedia(query))
  const controller = new AbortController()
  const listen = { signal: controller.signal, passive: true }
  let host = null
  let bounds = null
  let frame = 0
  let time = 0
  let x = 0, y = 0, targetX = 0, targetY = 0

  function clear() {
    if (frame) view.cancelAnimationFrame(frame)
    frame = 0
    if (host) {
      delete host.dataset.sgLit
      host.style.removeProperty('--sg-glint-x')
      host.style.removeProperty('--sg-glint-y')
    }
    host = bounds = null
  }

  function draw() {
    host.style.setProperty('--sg-glint-x', `${x.toFixed(1)}px`)
    host.style.setProperty('--sg-glint-y', `${y.toFixed(1)}px`)
  }

  function tick(now) {
    frame = 0
    if (!host?.isConnected || doc.hidden) return clear()
    const glide = 1 - Math.exp(-Math.min(50, Math.max(1, now - time)) / 36)
    time = now
    x += (targetX - x) * glide
    y += (targetY - y) * glide
    if (Math.hypot(targetX - x, targetY - y) > .5) frame = view.requestAnimationFrame(tick)
    else { x = targetX; y = targetY }
    draw()
  }

  function aim(event) {
    if (reduced.some(query => query.matches) || doc.documentElement.dataset.sgSolid !== undefined) return clear()
    if (event.pointerType === 'touch' && event.type === 'pointermove' && event.buttons === 0) return
    const next = event.target?.closest?.('[data-sg-track]')
    if (!next || event.target.closest('[data-sg-no-track]')) return clear()
    const entered = next !== host
    if (entered) clear()
    host = next
    bounds ||= host.getBoundingClientRect()
    targetX = Math.min(bounds.width, Math.max(0, event.clientX - bounds.left))
    targetY = Math.min(bounds.height, Math.max(0, event.clientY - bounds.top))
    if (entered || event.type === 'pointerdown') {
      x = targetX
      y = targetY
      draw()
      host.dataset.sgLit = ''
    } else if (!frame) {
      time = view.performance.now()
      frame = view.requestAnimationFrame(tick)
    }
  }

  doc.addEventListener('pointermove', aim, listen)
  doc.addEventListener('pointerdown', aim, listen)
  doc.addEventListener('pointerup', event => { if (event.pointerType === 'touch') clear() }, listen)
  doc.addEventListener('pointercancel', clear, listen)
  doc.addEventListener('pointerout', event => {
    if (host && !host.contains(event.relatedTarget)) clear()
  }, listen)
  doc.addEventListener('keydown', event => {
    if (event.key === 'Tab' || event.key === 'Escape') clear()
  }, listen)
  doc.addEventListener('visibilitychange', clear, listen)
  view.addEventListener('resize', clear, listen)
  view.addEventListener('blur', clear, listen)
  for (const query of reduced) query.addEventListener('change', clear, listen)

  return () => { controller.abort(); clear() }
}
