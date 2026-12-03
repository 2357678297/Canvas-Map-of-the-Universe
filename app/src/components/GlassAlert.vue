<template>
  <div v-if="show" class="glass-alert-overlay show" @click.self="cancel">
    <div class="glass-alert-box liquid-glass-strong">
      <h3 style="color:#fff;font-family:var(--font-heading);font-style:italic;font-size:22px;margin-bottom:16px">{{ title }}</h3>
      <p style="color:rgba(255,255,255,.6);font-size:14px;line-height:1.7;margin-bottom:24px">{{ message }}</p>
      <div style="display:flex;gap:12px;justify-content:flex-end">
        <button v-if="showCancel" class="btn-primary-lg" style="background:rgba(255,255,255,.08)" @click="cancel">取消</button>
        <button class="btn-primary-lg" style="background:var(--accent)" @click="confirm">确定</button>
      </div>
    </div>
  </div>
</template>

<script setup>
const props = defineProps({ show: Boolean, title: String, message: String, showCancel: { type: Boolean, default: true } })
const emit = defineEmits(['confirm', 'cancel'])
const confirm = () => emit('confirm')
const cancel = () => emit('cancel')
</script>