<template>
  <button
    class="ios-liquid-btn"
    :class="{ 'is-pressing': isPressed }"
    @mousedown="handlePressStart"
    @mouseup="handlePressEnd"
    @mouseleave="handlePressEnd"
  >
    <svg class="ios-btn-filter-svg" aria-hidden="true" focusable="false">
      <defs>
        <filter id="ios-btn-refraction">
          <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" :scale="distortionScale" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
    <div class="specular-line"></div>
    <span class="btn-text-content">
      <slot></slot>
    </span>
  </button>
</template>

<script setup>
import { ref } from 'vue'

const isPressed = ref(false)
const distortionScale = ref(15)

function handlePressStart() {
  isPressed.value = true
  distortionScale.value = 35
}

function handlePressEnd() {
  isPressed.value = false
  distortionScale.value = 15
}
</script>

<style scoped>
.ios-liquid-btn {
  position: relative;
  width: 100%;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.05);
  border: none;
  outline: none;
  cursor: pointer;
  backdrop-filter: url(#ios-btn-refraction);
  -webkit-backdrop-filter: url(#ios-btn-refraction);
  box-shadow:
    0 0 0 1.5px rgba(255, 255, 255, 0.5),
    inset 0 1px 1px rgba(255, 255, 255, 0.15),
    0 8px 24px rgba(0, 0, 0, 0.35);
  transition: transform 0.4s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.4s;
  transform: perspective(1000px) translateZ(0);
  flex-shrink: 0;
  margin: 0;
  box-sizing: border-box;
  padding: 0 14px;
}

/* Must collapse: project has no Tailwind, previous absolute/w-0 classes did nothing */
.ios-btn-filter-svg {
  position: absolute !important;
  width: 0 !important;
  height: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: hidden !important;
  pointer-events: none !important;
  visibility: hidden !important;
  border: 0 !important;
}

.specular-line {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  background: linear-gradient(135deg, rgba(255,255,255,0.12) 0%, transparent 50%, transparent 70%, rgba(255,255,255,0.02) 100%);
  z-index: 1;
}

.btn-text-content {
  position: relative;
  z-index: 5;
  color: var(--btc, #7dd3fc);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.is-pressing {
  transform: scale(0.96) perspective(1000px) translateZ(-8px) !important;
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.3),
    inset 0 1.5px 3px rgba(0, 0, 0, 0.4),
    0 4px 10px rgba(0, 0, 0, 0.2) !important;
}
</style>
