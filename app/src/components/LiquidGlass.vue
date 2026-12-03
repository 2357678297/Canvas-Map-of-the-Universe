<template>
  <div
    class="lens-capsule-container"
    :class="[size, { 'dark-mode': dark }]"
    :style="lensStyle"
    @mousemove="handleMouseMove"
    @mouseleave="handleMouseLeave"
  >
    <div class="lens-crystal-core">
      <slot>{{ text }}</slot>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'

const props = defineProps({
  text: { type: String, default: '' },
  size: { type: String, default: 'md' },
  dark: { type: Boolean, default: false }
})

const rotateX = ref(0)
const rotateY = ref(0)
const internalScale = ref(1.25)

const lensStyle = computed(() => ({
  transform: `perspective(1000px) rotateX(${rotateX.value}deg) rotateY(${rotateY.value}deg)`,
  '--internal-scale': internalScale.value
}))

const handleMouseMove = (e) => {
  const card = e.currentTarget
  const box = card.getBoundingClientRect()
  const x = e.clientX - box.left - box.width / 2
  const y = e.clientY - box.top - box.height / 2
  rotateX.value = -(y / (box.height / 2)) * 8
  rotateY.value = (x / (box.width / 2)) * 8
  internalScale.value = 1.30
}

const handleMouseLeave = () => {
  rotateX.value = 0
  rotateY.value = 0
  internalScale.value = 1.25
}
</script>

<style scoped>
.lens-capsule-container {
  position: relative;
  display: inline-flex;
  border-radius: 9999px;
  box-shadow: 0px 20px 45px rgba(95,115,150,0.18), 0px 3px 8px rgba(95,115,150,0.06);
  transition: transform 0.4s cubic-bezier(0.25,1,0.5,1), box-shadow 0.4s ease;
  cursor: pointer;
}
.lens-capsule-container.sm { height: 44px; }
.lens-capsule-container.md { height: 56px; }
.lens-capsule-container.lg { height: 68px; }

.lens-capsule-container::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: 9999px;
  background: linear-gradient(135deg, rgba(255,255,255,0.8) 0%, rgba(255,255,255,0) 40%, rgba(255,255,255,0) 60%, rgba(255,255,255,0.5) 100%);
  border: 1px solid rgba(255,255,255,0.5);
  z-index: 12;
  pointer-events: none;
}

.lens-capsule-container.dark-mode::after {
  background: linear-gradient(135deg, rgba(255,255,255,0.25) 0%, rgba(255,255,255,0) 40%, rgba(255,255,255,0) 60%, rgba(255,255,255,0.15) 100%);
  border-color: rgba(255,255,255,0.1);
}

.lens-crystal-core {
  width: 100%;
  height: 100%;
  border-radius: 9999px;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  overflow: hidden;
  padding: 0 28px;
  color: #4b566b;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.5px;
  user-select: none;
  gap: 8px;
  text-shadow: 0 1px 1px rgba(255,255,255,0.9), 0 2px 5px rgba(95,115,150,0.15);
  background: linear-gradient(135deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.1) 100%);
  backdrop-filter: blur(4px) saturate(1.2) scale(var(--internal-scale));
  -webkit-backdrop-filter: blur(4px) saturate(1.2) scale(var(--internal-scale));
  border: 1px solid rgba(255,255,255,0.6);
  box-shadow:
    inset 0px 3px 5px rgba(255,255,255,0.9),
    inset 2px 0px 4px rgba(255,255,255,0.45),
    inset 0px 0px 20px rgba(255,255,255,0.35),
    inset 0px -4px 10px rgba(12,38,75,0.05);
  z-index: 11;
  transition: backdrop-filter 0.4s ease;
}

.lens-capsule-container.dark-mode .lens-crystal-core {
  color: #e0e8f0;
  text-shadow: 0 1px 2px rgba(0,0,0,0.3);
  background: linear-gradient(135deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.04) 100%);
  border-color: rgba(255,255,255,0.12);
  box-shadow:
    inset 0px 3px 5px rgba(255,255,255,0.15),
    inset 2px 0px 4px rgba(255,255,255,0.08),
    inset 0px 0px 20px rgba(255,255,255,0.06),
    inset 0px -4px 10px rgba(0,0,0,0.1);
}

.lens-crystal-core::before {
  content: '';
  position: absolute;
  top: 0; left: -60%;
  width: 25%; height: 100%;
  background: linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.45) 50%, rgba(255,255,255,0) 100%);
  transform: skewX(-25deg);
  animation: lensGlint 6.5s infinite cubic-bezier(0.25,1,0.5,1);
  pointer-events: none;
}

@keyframes lensGlint {
  0% { left: -60%; }
  18%, 100% { left: 160%; }
}

.lens-capsule-container:active {
  transform: scale(0.97) translateY(1px) !important;
}
</style>
