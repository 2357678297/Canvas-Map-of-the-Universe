<template>
  <div 
    class="orb-component-stage" 
    :class="{ 'agent-mode': isAgent && layout !== 'slot', 'slot-mode': layout === 'slot', 'agent-mode-slot': isAgent && layout === 'slot' }"
    ref="containerRef"
  >
    <canvas ref="canvasRef" class="w-full h-full block"></canvas>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'

const props = defineProps({
  isAgent: { type: Boolean, default: false },
  theme: { type: String, default: 'dark' },
  /** slot: fill parent box without absolute center escape (smart-orb dock) */
  layout: { type: String, default: 'overlay' }, // overlay | slot
})

const containerRef = ref(null)
const canvasRef = ref(null)
let gl = null, program = null, animationFrameId = null, resizeObserver = null
let rl, tl, sl, bl, cl, brl

const vsSource = `attribute vec2 position;varying vec2 vUv;void main(){vUv=position*0.5+0.5;gl_Position=vec4(position,0.0,1.0);}`

const fsSource = `precision highp float;varying vec2 vUv;uniform vec2 uResolution;uniform float uTime;uniform float uScale;uniform float uBlur;uniform float uCyan;uniform float uBright;float wave(vec2 p,float t){float w=sin(p.x*2.5+t)*cos(p.y*1.8+t*0.8);w+=sin(p.y*3.8-t*1.1)*cos(p.x*3.0+t*0.5)*0.4;return w*0.4;}void main(){vec2 r=max(uResolution,vec2(10.0));vec2 p=(gl_FragCoord.xy*2.0-r.xy)/min(r.x,r.y);p*=uScale;float d=length(p);float t=uTime*1.0;float dist=wave(p,t);float a=atan(p.y,p.x);float orb=0.8+sin(a*2.0+t*0.5)*0.2+dist*0.5;float dt=abs(d-orb);float ni=exp(-dt*4.2);ni*=(sin(a-t*0.3)*0.25+0.75);vec3 neb=vec3(0.98,0.45,0.2)*ni*1.45;float uwg=exp(-d*uBlur)*uCyan;neb+=vec3(0.49,0.83,0.99)*uwg*(1.0+dist*0.2);float ba=exp(-d*0.8);vec3 fc=neb;float sr=0.52,eb=0.35,cm=smoothstep(sr+eb,sr-eb,d),dn=d/(sr+eb);if(cm>0.0){float ci=exp(-dn*2.4)*uBright;float sp=smoothstep(0.1,0.9,dist+0.4);vec3 ws=mix(vec3(0.49,0.83,0.99),vec3(0.12,0.54,0.95),sp*0.7);vec3 lc=ws*(ci+0.35);vec2 lo=p-vec2(-0.18,0.22);lc+=vec3(0.92,0.96,1.0)*exp(-length(lo)*8.5)*1.4;lc+=vec3(0.49,0.83,0.99)*smoothstep(0.4,0.9,1.0-dn)*0.4;fc=mix(fc,fc+lc,cm);ba=max(ba,cm*mix(0.55,0.12,dn));}gl_FragColor=vec4(fc,ba);}`

const updateThemeParameters = () => {
  if (!gl || !program) return
  const isDark = props.theme === 'dark'
  gl.uniform1f(sl, isDark ? 2.5 : 2.8)
  gl.uniform1f(bl, isDark ? 1.1 : 1.45)
  gl.uniform1f(cl, isDark ? 0.45 : 0.18)
  gl.uniform1f(brl, isDark ? 0.9 : 1.2)
}

const resizeViewport = () => {
  if (!canvasRef.value || !containerRef.value) return
  const rect = containerRef.value.getBoundingClientRect()
  canvasRef.value.width = rect.width || 300
  canvasRef.value.height = rect.height || 200
  gl.viewport(0, 0, canvasRef.value.width, canvasRef.value.height)
}

const renderLoop = (now) => {
  now *= 0.001
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.uniform2f(rl, canvasRef.value.width, canvasRef.value.height)
  gl.uniform1f(tl, now)
  gl.drawArrays(gl.TRIANGLES, 0, 6)
  animationFrameId = requestAnimationFrame(renderLoop)
}

onMounted(() => {
  const canvas = canvasRef.value
  gl = canvas.getContext('webgl', { alpha: true }) || canvas.getContext('experimental-webgl', { alpha: true })
  if (!gl) return
  const cs = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); return sh }
  const vs = cs(gl.VERTEX_SHADER, vsSource)
  const fs = cs(gl.FRAGMENT_SHADER, fsSource)
  program = gl.createProgram()
  gl.attachShader(program, vs); gl.attachShader(program, fs)
  gl.linkProgram(program); gl.useProgram(program)
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW)
  const pos = gl.getAttribLocation(program, 'position')
  gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)
  rl = gl.getUniformLocation(program, 'uResolution')
  tl = gl.getUniformLocation(program, 'uTime')
  sl = gl.getUniformLocation(program, 'uScale')
  bl = gl.getUniformLocation(program, 'uBlur')
  cl = gl.getUniformLocation(program, 'uCyan')
  brl = gl.getUniformLocation(program, 'uBright')
  window.addEventListener('resize', resizeViewport)
  resizeViewport()
  resizeObserver = new ResizeObserver(() => resizeViewport())
  resizeObserver.observe(containerRef.value)
  updateThemeParameters()
  renderLoop(0)
})

watch(() => props.theme, updateThemeParameters)
watch(() => props.isAgent, async () => {
  await nextTick()
  setTimeout(resizeViewport, 65)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', resizeViewport)
  if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null }
  cancelAnimationFrame(animationFrameId)
})
</script>

<style scoped>
.orb-component-stage {
  position: absolute;
  top: 0; left: 0; right: 0; bottom: 0;
  width: 100% !important;
  height: 100% !important;
  z-index: 5;
  pointer-events: none;
  transition: all 0.25s cubic-bezier(0.19, 1, 0.22, 1);
}
.orb-component-stage.agent-mode {
  position: absolute !important;
  left: 50% !important;
  top: 50% !important;
  right: auto !important;
  bottom: auto !important;
  width: 120px !important;
  height: 120px !important;
  transform: translate(-50%, -50%) !important;
  z-index: 30;
  pointer-events: auto;
  cursor: pointer;
}
/* 智能球侧栏坞：始终铺满父级 100×100，禁止 absolute 逃逸到页面角落 */
.orb-component-stage.slot-mode {
  position: relative !important;
  left: auto !important;
  top: auto !important;
  right: auto !important;
  bottom: auto !important;
  width: 100% !important;
  height: 100% !important;
  transform: none !important;
  z-index: 1;
  pointer-events: auto;
  cursor: pointer;
}
.orb-component-stage.agent-mode-slot {
  filter: drop-shadow(0 8px 20px rgba(255, 122, 0, 0.25));
}
</style>