<script setup>
import { computed } from 'vue'
import { taskExecutionRows } from '../../utils/chat-workflow.js'
const props = defineProps({ message: { type: Object, required: true }, canLocate: Boolean })
defineEmits(['locate'])
const steps = computed(() => taskExecutionRows(props.message))
function toggleStep(event) {
  const detail = event.currentTarget.parentElement
  detail.open = !detail.open
}
const labels = { queued: '排队中', running: '进行中', confirmation_required: '待确认', completed: '完成', partial: '部分完成', failed: '失败', cancelled: '已取消', interrupted: '中断' }
</script>

<template>
  <section v-if="steps.length" class="execution-steps" aria-label="任务编排">
    <details v-for="step in steps" :key="step.id" class="execution-step">
      <summary @keydown.enter.stop.prevent="toggleStep" @keydown.space.stop.prevent="toggleStep">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4.5 4.5 0 0 0-5.8 5.8L4 17a2.1 2.1 0 0 0 3 3l4.9-4.9a4.5 4.5 0 0 0 5.8-5.8L15 12l-3-3 2.7-2.7Z"/></svg>
        <span class="step-title">{{ step.title }}</span>
        <span class="step-status" :data-step-status="step.status" role="status">
          <svg v-if="step.status === 'completed'" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>{{ labels[step.status] || step.status }}
        </span>
        <svg class="step-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </summary>
      <div class="step-detail">
        <span>{{ step.detail || labels[step.status] }}</span>
        <button v-if="(step.id === 'plan' || step.id.endsWith(':draft')) && canLocate" type="button" @click="$emit('locate')">查看画布节点</button>
      </div>
    </details>
  </section>
</template>

<style scoped>
.execution-steps{display:grid;gap:8px;margin-block:12px;min-width:0;width:100%;max-width:520px;color:var(--ui-text,currentColor)}
.execution-step{min-width:0;border:1px solid color-mix(in srgb,currentColor 13%,transparent);border-radius:var(--ui-radius-sm,8px);background:color-mix(in srgb,currentColor 3%,transparent)}
summary{display:flex;align-items:center;gap:8px;min-height:44px;box-sizing:border-box;padding:8px 12px;list-style:none;cursor:pointer;font-size:13px;line-height:1.45;touch-action:manipulation;border-radius:inherit}
summary::-webkit-details-marker{display:none}
summary:hover{background:color-mix(in srgb,currentColor 5%,transparent)}
summary:focus-visible,button:focus-visible{outline:2px solid var(--ui-action,#568df4);outline-offset:2px}
svg{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}
.step-title{min-width:0;overflow-wrap:anywhere;font-weight:600}
.step-status{display:inline-flex;align-items:center;gap:3px;flex:none;padding:2px 6px;border-radius:20px;background:color-mix(in srgb,currentColor 7%,transparent);font-size:11px;white-space:nowrap}
.step-status svg{width:12px;height:12px;color:var(--ui-success,currentColor)}
.step-chevron{width:13px;height:13px;margin-inline-start:auto}
[open] .step-chevron{transform:rotate(180deg)}
.step-detail{display:grid;justify-items:start;gap:8px;padding:0 12px 12px;font-size:12px;line-height:1.6;overflow-wrap:anywhere}
button{font:inherit;min-height:28px;padding:0 8px;color:inherit;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:6px;background:transparent;cursor:pointer}
button:hover{background:color-mix(in srgb,currentColor 7%,transparent)}
</style>
