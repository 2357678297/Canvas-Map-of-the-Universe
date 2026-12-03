<template>
  <div class="lc-asst">
    <p v-for="(line, i) in lines" :key="i">{{ line }}</p>
    <slot />
  </div>
</template>
<script>
export default {
  name: "LalangAssistantBody",
  props: { text: { type: String, default: "" } },
  computed: {
    lines() {
      return String(this.text || "").split(/\n+/).filter(Boolean);
    },
  },
};
</script>
<style scoped>
.lc-asst{
  color:var(--ui-text, #172033);
  font-size:var(--card-type, 14px);
  line-height:var(--card-leading, 1.65);
  word-break:break-word;
}
.lc-asst p{margin:0 0 10px}
.lc-asst p:last-child{margin-bottom:0}
</style>
