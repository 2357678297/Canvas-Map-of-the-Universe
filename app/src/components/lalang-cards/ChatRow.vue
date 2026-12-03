<template>
  <div class="lc-row cmsg" :class="['cm--' + role, { 'cm--error': error, 'cm--boundary': boundary }]">
    <div class="lc-row-body cm-b">
      <slot />
    </div>
  </div>
</template>
<script>
export default {
  name: "LalangChatRow",
  props: {
    role: { type: String, default: "assistant" },
    boundary: { type: Boolean, default: false },
    error: { type: Boolean, default: false },
  },
};
</script>
<style scoped>
.lc-row{display:flex;position:relative;width:100%;max-width:100%}
.lc-row.cm--user{justify-content:flex-end}
.lc-row-body{min-width:0;max-width:100%}
.lc-row.cm--user .lc-row-body{max-width:min(100%,780px)}
</style>
