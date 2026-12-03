<template>
  <canvas ref="canvasRef" class="dot-matrix-loader"></canvas>
</template>

<script>
export default {
  name: 'DotMatrixLoader',
  props: {
    color: { type: String, default: '#ffffff' },
    cellSize: { type: Number, default: 12 },
    gap: { type: Number, default: 2 },
    dotSize: { type: Number, default: 3 },
    waveDuration: { type: Number, default: 1.5 }
  },
  data() {
    return {
      animId: null,
      resizeFrameId: null,
      resizeObserver: null,
      startTime: 0,
      lastWidth: 0,
      lastHeight: 0
    }
  },
  mounted() {
    const parent = this.$refs.canvasRef?.parentElement
    if (parent && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleDraw())
      this.resizeObserver.observe(parent)
    }
    this.draw()
  },
  beforeUnmount() {
    if (this.animId) cancelAnimationFrame(this.animId)
    if (this.resizeFrameId) cancelAnimationFrame(this.resizeFrameId)
    this.resizeObserver?.disconnect()
  },
  watch: {
    color() { this.scheduleDraw(true) },
    cellSize() { this.scheduleDraw(true) },
    gap() { this.scheduleDraw(true) },
    dotSize() { this.scheduleDraw(true) },
    waveDuration() { this.scheduleDraw(true) }
  },
  methods: {
    scheduleDraw(force = false) {
      if (this.resizeFrameId) cancelAnimationFrame(this.resizeFrameId)
      this.resizeFrameId = requestAnimationFrame(() => {
        this.resizeFrameId = null
        this.draw(force)
      })
    },
    draw(force = false) {
      const canvas = this.$refs.canvasRef
      if (!canvas) return
      const parent = canvas.parentElement
      if (!parent) return
      // clientWidth/clientHeight stay in node coordinates; getBoundingClientRect
      // includes the infinite-canvas zoom transform and produces the wrong size.
      const width = Math.max(1, Math.round(parent.clientWidth))
      const height = Math.max(1, Math.round(parent.clientHeight))
      if (!force && width === this.lastWidth && height === this.lastHeight && this.animId) return
      this.lastWidth = width
      this.lastHeight = height
      if (this.animId) cancelAnimationFrame(this.animId)
      this.animId = null
      this.startTime = 0
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const step = this.cellSize + this.gap
      const cols = Math.max(1, Math.floor(width / step))
      const rows = Math.max(1, Math.floor(height / step))
      const dotR = this.dotSize / 2
      const offX = (width - (cols - 1) * step) / 2
      const offY = (height - (rows - 1) * step) / 2
      const totalTime = this.waveDuration * 1000
      const color = this.color

      const dots = []
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          dots.push({ x: offX + c * step, y: offY + r * step, delay: (r * 0.08 + c * 0.08) * 1000 })
        }
      }

      const self = this
      function frame(t) {
        if (!self.startTime) self.startTime = t
        const elapsed = (t - self.startTime) % totalTime
        ctx.clearRect(0, 0, width, height)
        for (const d of dots) {
          const phase = ((elapsed + d.delay) % totalTime) / totalTime
          const p = phase < 0.5 ? phase * 2 : 2 - phase * 2
          ctx.globalAlpha = 0.15 + p * 0.85
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(d.x, d.y, dotR * (0.5 + p * 0.9), 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.globalAlpha = 1
        self.animId = requestAnimationFrame(frame)
      }
      this.animId = requestAnimationFrame(frame)
    }
  }
}
</script>

<style scoped>
.dot-matrix-loader {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
</style>
