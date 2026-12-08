/* A small SVG displacement map for the actual Chromium backdrop. The backdrop
   remains browser-owned; this code never reads DOM pixels or screenshots. Edge
   falloff follows the rounded-rect distance field of the Tideline reference. */
const SVG = 'http://www.w3.org/2000/svg'
const OPTIC = '[data-sg-optics]'
const SCALE = 32
const NEUTRAL = 128
let serial = 0

function distance(x, y, width, height, radius) {
  const qx = Math.abs(x - width / 2) - width / 2 + radius
  const qy = Math.abs(y - height / 2) - height / 2 + radius
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
}

export function lensVectors(width, height, radius, { bend = 9, edgeWidth = 12 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const px = x + .5, py = y + .5
      const s = distance(px, py, width, height, radius)
      let dx = 0, dy = 0
      if (s > -edgeWidth && s <= 1) {
        const nx = distance(px + .5, py, width, height, radius) - distance(px - .5, py, width, height, radius)
        const ny = distance(px, py + .5, width, height, radius) - distance(px, py - .5, width, height, radius)
        const t = Math.min(1, Math.max(0, -s / edgeWidth))
        const edge = 1 - t * t * (3 - 2 * t)
        const scale = -bend * edge * edge * 255 / (SCALE * Math.max(.001, Math.hypot(nx, ny)))
        dx = nx * scale
        dy = ny * scale
      }
      data[i] = NEUTRAL + dx
      data[i + 1] = NEUTRAL + dy
      data[i + 2] = NEUTRAL
      data[i + 3] = 255
    }
  }
  return data
}

export function mountGlassOptics(doc = document, { bend = true } = {}) {
  const win = doc.defaultView
  // SVG reference filters in backdrop-filter are verified on desktop Blink.
  if (!/\b(?:Chrome|Chromium)\//.test(win.navigator.userAgent)
    || win.navigator.userAgentData?.mobile
    || !win.CSS.supports('backdrop-filter', 'blur(1px) url(#soft-glass-check)')) return () => {}
  const svgNode = (tag, attributes) => {
    const el = doc.createElementNS(SVG, tag)
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value)
    return el
  }
  const svg = svgNode('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:fixed;pointer-events:none' })
  const defs = svgNode('defs', {})
  svg.append(defs)
  doc.body.prepend(svg)
  const reduced = ['(prefers-reduced-transparency: reduce)', '(forced-colors: active)'].map(value => win.matchMedia(value))
  const buffer = doc.createElement('canvas')
  const cx = buffer.getContext('2d')
  const surfaces = new Map()
  const disabled = () => !cx || doc.documentElement.hasAttribute('data-sg-solid') || reduced.some(query => query.matches)

  function reset(el) {
    const previous = surfaces.get(el)
    previous?.filter?.remove()
    surfaces.set(el, null)
    delete el.dataset.sgWarped
    el.style.removeProperty('--sg-warp')
  }

  function update(el) {
    if (disabled() || !el.isConnected || el.dataset.sgSurface === 'solid') return reset(el)
    const width = el.offsetWidth, height = el.offsetHeight
    const radius = Math.min(width / 2, height / 2, parseFloat(win.getComputedStyle(el).borderTopLeftRadius) || 0)
    if (width < 24 || height < 24 || width * height > 165_000) return reset(el)
    const clear = el.dataset.sgSurface === 'clear'
    const key = `${width}/${height}/${radius}/${Number(clear)}`
    if (surfaces.get(el)?.key === key) return
    reset(el)
    try {
      buffer.width = width
      buffer.height = height
      const bytes = lensVectors(width, height, radius, clear ? { bend: 15, edgeWidth: 17 } : { bend: 9, edgeWidth: 13 })
      cx.putImageData(new win.ImageData(bytes, width, height), 0, 0)
      const href = buffer.toDataURL('image/png')
      const id = `sg-refract-${++serial}`
      const box = { x: 0, y: 0, width, height }
      const filter = svgNode('filter', { id, ...box, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })
      filter.append(svgNode('feImage', { ...box, href, preserveAspectRatio: 'none', result: 'ridge' }))
      filter.append(svgNode('feDisplacementMap', { in: 'SourceGraphic', in2: 'ridge', scale: bend ? SCALE : 0, xChannelSelector: 'R', yChannelSelector: 'G' }))
      defs.append(filter)
      surfaces.set(el, { filter, key })
      el.style.setProperty('--sg-warp', `url("#${id}")`)
      el.dataset.sgWarped = ''
    } catch {
      // Retain the same geometry, tint and focus using the CSS path.
      reset(el)
    }
  }

  const sizes = new win.ResizeObserver(entries => { for (const { target } of entries) update(target) })
  const observe = el => {
    if (surfaces.has(el)) return
    surfaces.set(el, null)
    sizes.observe(el, { box: 'border-box' })
  }
  const refresh = () => { for (const el of surfaces.keys()) update(el) }
  const changes = new win.MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target === doc.documentElement) refresh()
        else if (surfaces.has(record.target)) update(record.target)
      } else {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || svg.contains(node)) continue
          if (node.matches(OPTIC)) observe(node)
          node.querySelectorAll(OPTIC).forEach(observe)
        }
      }
    }
    for (const el of surfaces.keys()) if (!el.isConnected) {
      sizes.unobserve(el)
      reset(el)
      surfaces.delete(el)
    }
  })
  doc.querySelectorAll(OPTIC).forEach(observe)
  changes.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-sg-surface'] })
  changes.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-sg-solid'] })
  for (const query of reduced) query.addEventListener('change', refresh)

  return () => {
    changes.disconnect()
    sizes.disconnect()
    for (const query of reduced) query.removeEventListener('change', refresh)
    for (const el of surfaces.keys()) reset(el)
    surfaces.clear()
    svg.remove()
  }
}
