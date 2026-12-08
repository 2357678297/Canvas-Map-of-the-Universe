<template>
  <Teleport to="body">
    <dialog ref="dialog" class="media-link-dialog" aria-labelledby="media-link-title" @cancel.prevent="dismiss">
      <form class="media-link-form" :aria-busy="busy" @submit.prevent="$emit('import', url)">
        <h2 id="media-link-title">从链接导入</h2>
        <label for="media-link-url">图片或视频链接</label>
        <input
          id="media-link-url"
          v-model.trim="url"
          type="url"
          required
          maxlength="8192"
          autofocus
          spellcheck="false"
          :readonly="busy"
          :aria-invalid="Boolean(error)"
          :aria-describedby="error ? 'media-link-hint media-link-error' : 'media-link-hint'"
          placeholder="https://…"
        />
        <p id="media-link-hint">填入可直接访问的 HTTPS 素材链接。导入后保存在本机资产库。</p>
        <p v-if="error" id="media-link-error" role="alert">{{ error }}</p>
        <div class="media-link-actions">
          <button type="button" :disabled="busy" @click="dismiss">取消</button>
          <button type="submit" class="primary" :disabled="busy || !url">{{ busy ? '正在导入…' : '导入画布' }}</button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>

<script setup>
import { onMounted, ref } from 'vue'

const props = defineProps({ busy: Boolean, error: String })
const emit = defineEmits(['close', 'import'])
const dialog = ref(null)
const url = ref('')

onMounted(() => dialog.value?.showModal())

function dismiss() {
  if (!props.busy) emit('close')
}
</script>

<style scoped>
.media-link-dialog {
  --media-link-text: #edf0f6;
  --media-link-muted: #aeb9c8;
  --media-link-field: #212632;
  --media-link-danger: #fda29b;
  --media-link-focus: #8ab4ff;
  color-scheme: dark;
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(460px, calc(100vw - 32px));
  padding: 24px;
  border: 1px solid var(--wb-float-border, var(--ui-border, #3c4654));
  border-radius: 16px;
  background: var(--wb-float-bg, #181c1e);
  color: var(--ui-text, var(--media-link-text));
  box-shadow: var(--wb-float-shadow, 0 24px 60px rgba(0, 0, 0, .42));
}
:global(html[data-theme="light"]) .media-link-dialog {
  --media-link-text: #172033;
  --media-link-muted: #536173;
  --media-link-field: #f2f4f7;
  --media-link-danger: #b42318;
  --media-link-focus: #1d4ed8;
  color-scheme: light;
}
.media-link-dialog::backdrop { background: var(--wb-scrim, rgba(0, 0, 0, .52)); }
.media-link-form { display: grid; gap: 10px; }
.media-link-form h2 { margin: 0 0 6px; font-size: 18px; }
.media-link-form label { font-size: 13px; font-weight: 600; }
.media-link-form input {
  width: 100%;
  min-height: 40px;
  padding: 8px 11px;
  border: 1px solid var(--ui-border, #3c4654);
  border-radius: 8px;
  background: var(--ui-surface, var(--media-link-field));
  color: inherit;
  font: inherit;
}
.media-link-form p { margin: 0; font-size: 12px; line-height: 1.65; color: var(--ui-muted, var(--media-link-muted)); }
.media-link-form [role='alert'] { color: var(--ui-danger, var(--media-link-danger)); overflow-wrap: anywhere; }
.media-link-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.media-link-actions button {
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid var(--ui-border, #3c4654);
  border-radius: 8px;
  background: var(--ui-surface-raised, var(--media-link-field));
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.media-link-actions .primary { background: var(--ui-action, #1d4ed8); color: var(--ui-on-action, #fff); border-color: transparent; }
.media-link-actions button:disabled { opacity: .55; cursor: default; }
.media-link-form :focus-visible { outline: 2px solid var(--ui-focus, var(--media-link-focus)); outline-offset: 2px; }
</style>
