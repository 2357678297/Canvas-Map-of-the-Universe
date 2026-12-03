<template>
  <div class="video-page">
    <div class="container" style="max-width:900px">
      <h1 class="section-heading" style="text-align:left;animation:fadeUp .6s var(--ease-out-expo) forwards">种草视频</h1>
      <p class="section-sub" style="text-align:left;margin-top:8px;animation:fadeUp .6s var(--ease-out-expo) forwards;animation-delay:.08s">AI 一键生成产品种草短视频</p>

      <div style="margin-top:48px">
        <div class="card liquid-glass" style="padding:32px;text-align:center">
          <div style="font-size:64px;opacity:.15;margin-bottom:24px">🎬</div>
          <h3>功能开发中</h3>
          <p style="margin-top:8px;color:rgba(255,255,255,.5)">AI 视频生成功能即将上线，敬请期待</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
defineOptions({ name: 'ShortVideoView' })
</script>

<style scoped>
.video-page { min-height: 100vh; padding: calc(var(--nav-h) + 64px) 24px 48px }
</style>
