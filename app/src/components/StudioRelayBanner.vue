<script setup>
import { ref } from 'vue'
import flyer from '../assets/velapi-flyer.webp'
import blink from '../assets/velapi-blink.webp'

const emit = defineEmits(['failure'])
const opening = ref(false)
async function openRelay() {
  if (opening.value) return
  opening.value = true
  try {
    const result = await window.walangxDesktop.openVelapi()
    if (!result?.ok) throw new Error(result?.error)
  } catch {
    emit('failure', '浏览器打开失败，请手动访问 api.velapi.cc。')
  } finally { opening.value = false }
}
</script>

<template>
  <div class="relay-slot">
    <button class="relay-promo" type="button" title="在浏览器打开 api.velapi.cc" aria-label="推荐中转站 VelAPI，在浏览器打开 api.velapi.cc" :aria-busy="opening" @click="openRelay">
      <svg class="relay-sky" aria-hidden="true" viewBox="0 0 300 184" preserveAspectRatio="none">
        <defs>
          <linearGradient id="relay-wave" x2="1" y2=".2"><stop stop-color="#247aff"/><stop offset=".6" stop-color="#46deff"/><stop offset="1" stop-color="#997cff"/></linearGradient>
          <linearGradient id="relay-stream"><stop stop-color="#3848ff" stop-opacity="0"/><stop offset=".8" stop-color="#c6f9ff"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient>
          <path id="relay-star" d="M0-10 Q1-1 9 0Q1 1 0 10Q-1 1-9 0Q-1-1 0-10Z"/>
        </defs>
        <path d="M0 184 C83 134 223 183 302 53 V184Z" fill="url(#relay-wave)" opacity=".38"/>
        <path d="M-8 194 C68 140 201 200 306 64V194Z" fill="#043298" opacity=".61"/>
        <path d="M18 194 C113 143 223 171 320 45" stroke="url(#relay-wave)" stroke-width="2.4" fill="none"/>
        <path d="M94 213 Q216 182 325 79" stroke="#8bdfff" opacity=".64" stroke-width="1.2" fill="none"/>
        <path class="relay-trail" d="M25 192 C99 158 168 158 230 101" fill="none" stroke="url(#relay-stream)" stroke-width="4" stroke-linecap="round"/>
        <g fill="#c0efff"><circle cx="165" cy="32" r="2"/><circle cx="212" cy="19" r="1.5"/><circle cx="116" cy="129" r="2"/><circle cx="55" cy="157" r="1.6"/><circle cx="286" cy="135" r="2"/><circle cx="191" cy="55" r="1.1"/></g>
        <g fill="white" class="relay-twinkle"><use href="#relay-star" transform="translate(192 34) scale(.83)"/><use href="#relay-star" transform="translate(263 154) scale(.65)"/><use href="#relay-star" transform="translate(93 144) scale(.5)"/></g>
      </svg>
      <span class="relay-mascot" aria-hidden="true">
        <img :src="flyer" alt="" draggable="false" />
        <img :src="blink" alt="" draggable="false" class="relay-blink" />
      </span>
      <span class="relay-copy" aria-hidden="true"><strong>Vel<span>API</span></strong><span>推荐中转站</span></span>
      <svg class="relay-arrow" viewBox="0 0 32 18" fill="none" aria-hidden="true"><path d="M2 9h25m-7-7 7 7-7 7" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
  </div>
</template>

<style scoped>
.relay-slot{container-type:inline-size;flex:none;margin-top:auto;min-width:0}
.relay-slot button.relay-promo,.relay-slot button.relay-promo:hover:not(:disabled){position:relative;isolation:isolate;display:block;width:100%;aspect-ratio:1.67;overflow:hidden;padding:0;border:0;border-radius:13px;text-align:left;color:#fff;cursor:pointer;background:radial-gradient(ellipse 63% 70% at 83% 46%,#407bef 0%,#1145b74d 65%,transparent 100%),linear-gradient(125deg,#08173d 0%,#102677 46%,#1451c2 79%,#3046a8 100%);box-shadow:inset 0 0 0 1px #abcaff38}
.relay-sky,.relay-mascot,.relay-copy,.relay-arrow{position:absolute;pointer-events:none}
.relay-sky{inset:0;width:100%;height:100%}
.relay-mascot{width:52%;right:1.5%;top:36%;aspect-ratio:53/35;filter:drop-shadow(0 5px 5px #03124665);transform-origin:60% 50%}
.relay-mascot img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:contain}
.relay-blink{opacity:0}
.relay-copy{top:10%;left:6%;display:grid;gap:2px;text-shadow:0 1px 3px #07123790;line-height:1.25}
.relay-copy strong{font:italic 850 clamp(17px,14cqw,22px)/1.1 'Segoe UI',sans-serif;letter-spacing:-.055em}
.relay-copy strong span{color:#92f3ff}
.relay-copy>span{font-size:clamp(11px,8.2cqw,12px);font-weight:600;letter-spacing:.01em}
.relay-arrow{bottom:17%;left:8%;width:18%;height:13%;color:#9eeaff}
.relay-promo:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
@container(max-width:132px){.relay-slot button.relay-promo{aspect-ratio:1.43}.relay-copy{left:7%;top:9%}.relay-mascot{top:42%;width:55%;right:1%}}
@media(prefers-reduced-motion:no-preference){
  .relay-mascot{animation:velapi-drift 2.4s ease-in-out 2}
  .relay-blink{animation:velapi-smile 2.4s steps(1,end) 2}
  .relay-twinkle{animation:velapi-spark 1.6s ease-in-out 3}
  .relay-trail{stroke-dasharray:50 220;stroke-dashoffset:55;animation:velapi-comet 2.4s ease-out 2}
  .relay-arrow{transition:transform .24s ease}
  .relay-promo:is(:hover,:focus-visible) .relay-mascot{animation:velapi-swoop .85s ease-in-out both}
  .relay-promo:is(:hover,:focus-visible) .relay-blink{animation:velapi-wink .85s steps(1,end)}
  .relay-promo:is(:hover,:focus-visible) .relay-arrow{transform:translateX(23%)}
  .relay-promo:is(:hover,:focus-visible) .relay-trail{animation:velapi-comet .8s ease-out both}
}
@keyframes velapi-drift{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-6%) rotate(-4deg)}}
@keyframes velapi-swoop{0%{transform:translateY(0)}32%{transform:translate(-4%,6%) rotate(6deg)}68%{transform:translate(0,-10%) rotate(-6deg) scale(1.06)}100%{transform:translate(-1%,-4%) rotate(-2deg) scale(1.045)}}
@keyframes velapi-smile{0%,76%,100%{opacity:0}69%{opacity:1}}
@keyframes velapi-wink{0%,65%,100%{opacity:0}41%{opacity:1}}
@keyframes velapi-spark{0%,100%{opacity:.94}50%{opacity:.25}}
@keyframes velapi-comet{0%{stroke-dashoffset:55;opacity:0}16%{opacity:.92}72%,100%{stroke-dashoffset:-215;opacity:0}}
@media(max-width:870px){.relay-slot{width:112px;margin-top:0}.relay-slot button.relay-promo{aspect-ratio:1.43}}
@media(max-width:680px){.relay-slot{width:100px}.relay-slot button.relay-promo{aspect-ratio:1.35}.relay-copy strong{font-size:16px}.relay-mascot{top:46%;width:53%}.relay-arrow{bottom:14%}}
@media(forced-colors:active){.relay-promo{border:1px solid ButtonText!important}.relay-sky{display:none}.relay-copy{color:ButtonText;text-shadow:none}}
</style>
