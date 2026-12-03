<template>
  <span class="resource-status" :class="`is-${tone}`"><span aria-hidden="true"></span>{{ label }}</span>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  status: { type: [String, Boolean], default: '' },
  label: { type: String, default: '' },
})

const tone = computed(() => {
  if (props.status === true || ['enabled', 'ready', 'healthy', 'ok', 'verified'].includes(props.status)) return 'success'
  if (['failed', 'error', 'unhealthy', 'offline'].includes(props.status)) return 'danger'
  if (['draft', 'warning', 'degraded', 'pending'].includes(props.status)) return 'warning'
  return 'neutral'
})
</script>
