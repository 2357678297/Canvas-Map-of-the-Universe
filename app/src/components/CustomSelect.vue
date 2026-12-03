<template>
  <div
    ref="rootRef"
    class="cselect"
    :class="{ open, disabled, compact }"
    @pointerdown.stop
  >
    <button
      ref="triggerRef"
      type="button"
      class="cselect-trigger"
      :disabled="disabled"
      :aria-label="ariaLabel || placeholder"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="listboxId"
      @click="toggle"
      @keydown="onTriggerKeydown"
    >
      <span class="cselect-trigger-copy">
        <strong :title="selectedOption?.label || placeholder">{{ selectedOption?.label || placeholder }}</strong>
        <small v-if="selectedOption?.description">{{ selectedOption.description }}</small>
      </span>
      <span class="cselect-chevron" aria-hidden="true"></span>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        :id="listboxId"
        ref="panelRef"
        class="cselect-panel cselect-panel-portal open"
        :class="{ above: opensAbove, light: panelIsLight }"
        :style="panelStyle"
        role="listbox"
        :aria-label="ariaLabel || placeholder"
        @pointerdown.stop
        @click.stop
        @keydown="onPanelKeydown"
      >
        <button
          v-for="(option, index) in options"
          :key="option.value"
          type="button"
          class="cselect-option"
          :class="{ active: valuesEqual(option.value, modelValue) }"
          role="option"
          :aria-selected="valuesEqual(option.value, modelValue)"
          :tabindex="index === focusedIndex ? 0 : -1"
          @click="selectOption(option)"
          @focus="focusedIndex = index"
        >
          <span class="cselect-option-copy">
            <strong>{{ option.label }}</strong>
            <small v-if="option.description">{{ option.description }}</small>
          </span>
          <span v-if="valuesEqual(option.value, modelValue)" class="cselect-check" aria-hidden="true">✓</span>
        </button>
        <div v-if="!options.length" class="cselect-empty">暂无可选项</div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps({
  modelValue: { type: [String, Number, Boolean], default: '' },
  options: { type: Array, default: () => [] },
  placeholder: { type: String, default: '请选择' },
  ariaLabel: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
  menuWidth: { type: Number, default: 0 },
  maxMenuHeight: { type: Number, default: 280 },
})

const emit = defineEmits(['update:modelValue', 'change', 'open', 'close'])
const rootRef = ref(null)
const triggerRef = ref(null)
const panelRef = ref(null)
const open = ref(false)
const opensAbove = ref(false)
const panelIsLight = ref(false)
const focusedIndex = ref(0)
const panelStyle = ref({})
const listboxId = `cselect-${Math.random().toString(36).slice(2, 9)}`

function valuesEqual(left, right) {
  return String(left ?? '') === String(right ?? '')
}

const selectedOption = computed(() => (
  props.options.find((option) => valuesEqual(option.value, props.modelValue)) || null
))

function updatePlacement() {
  const trigger = triggerRef.value
  if (!trigger || !open.value) return
  const rect = trigger.getBoundingClientRect()
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const width = Math.min(Math.max(rect.width, props.menuWidth || 0), Math.max(180, viewportWidth - 16))
  const estimatedHeight = Math.min(Math.max(props.options.length, 1) * 48 + 10, props.maxMenuHeight)
  const below = viewportHeight - rect.bottom - 8
  const above = rect.top - 8
  opensAbove.value = below < Math.min(estimatedHeight, 180) && above > below
  const top = opensAbove.value
    ? Math.max(8, rect.top - estimatedHeight - 6)
    : Math.min(viewportHeight - estimatedHeight - 8, rect.bottom + 6)
  const left = Math.min(Math.max(8, rect.left), Math.max(8, viewportWidth - width - 8))
  panelStyle.value = {
    left: `${left}px`,
    top: `${Math.max(8, top)}px`,
    width: `${width}px`,
    maxHeight: `${props.maxMenuHeight}px`,
  }
}

function focusOption(index) {
  if (!props.options.length) return
  focusedIndex.value = (index + props.options.length) % props.options.length
  nextTick(() => {
    panelRef.value?.querySelectorAll?.('.cselect-option')?.[focusedIndex.value]?.focus?.()
  })
}

async function openDropdown({ focusSelected = false } = {}) {
  if (props.disabled || open.value) return
  const selectedIndex = props.options.findIndex((option) => valuesEqual(option.value, props.modelValue))
  focusedIndex.value = selectedIndex >= 0 ? selectedIndex : 0
  panelIsLight.value = !!rootRef.value?.closest?.('.light, [data-theme="light"]')
  open.value = true
  emit('open')
  await nextTick()
  updatePlacement()
  if (focusSelected) focusOption(focusedIndex.value)
}

function closeDropdown({ restoreFocus = false } = {}) {
  if (!open.value) return
  open.value = false
  emit('close')
  if (restoreFocus) nextTick(() => triggerRef.value?.focus?.())
}

function toggle() {
  if (open.value) closeDropdown()
  else openDropdown()
}

function selectOption(option) {
  emit('update:modelValue', option.value)
  emit('change', option.value)
  closeDropdown({ restoreFocus: true })
}

function onTriggerKeydown(event) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    openDropdown({ focusSelected: true })
  } else if (event.key === 'Escape') {
    closeDropdown()
  }
}

function onPanelKeydown(event) {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    focusOption(focusedIndex.value + 1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    focusOption(focusedIndex.value - 1)
  } else if (event.key === 'Home') {
    event.preventDefault()
    focusOption(0)
  } else if (event.key === 'End') {
    event.preventDefault()
    focusOption(props.options.length - 1)
  } else if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.preventDefault()
    closeDropdown({ restoreFocus: event.key === 'Escape' })
  }
}

function onDocumentPointerDown(event) {
  if (rootRef.value?.contains?.(event.target)) return
  if (event.target?.closest?.('.cselect-panel-portal')) return
  closeDropdown()
}

function onViewportChange() {
  if (open.value) updatePlacement()
}

watch(() => props.disabled, (disabled) => {
  if (disabled) closeDropdown()
})

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})

onUnmounted(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>
