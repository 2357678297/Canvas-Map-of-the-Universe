<template>
  <Teleport to="body">
    <!-- 移动端入口：站点在 <1080px 会显示桌面锁定遮罩，这个悬浮球让手机用户仍能唤起浪浪 -->
    <button
      v-if="!open"
      class="ln-launcher"
      type="button"
      aria-label="打开浪浪助手"
      @click="$emit('update:open', true)"
    >
      <img src="/agent/lalang/expressions/happy.png?v=20260712-lalang" alt="" />
    </button>
    <Transition name="lalang-sheet">
      <div
        v-if="open"
        class="lalang-root"
        :data-theme="theme === 'dark' ? 'dark' : 'light'"
        :class="{ 'is-drag': dragOverRef }"
        @dragenter.prevent="onDragEnter"
        @dragover.prevent="onDragOver"
        @dragleave.prevent="onDragLeave"
        @drop.prevent="onDrop"
      >
        <!-- 移动端全屏抽屉；桌面为右下浮窗 -->
        <section class="ln-win" :class="{ 'is-busy': busy }" role="dialog" aria-modal="true" aria-label="浪浪智能体">
          <header class="ln-win__head">
            <img class="ln-win__avatar" src="/agent/lalang/expressions/happy.png?v=20260712-lalang" alt="" />
            <div class="ln-win__title">
              <strong>浪浪<span class="ln-dot" aria-hidden="true"></span></strong>
              <span class="ln-win__sub">{{ instanceTitle }}</span>
            </div>
            <div class="ln-win__actions">
              <button
                v-if="isAdmin && debugMode"
                class="ln-btn ln-btn--sm ln-btn--ghost"
                type="button"
                :class="{ 'is-on': showOps }"
                @click="showOps = !showOps"
              >实例</button>
              <button class="ln-btn ln-btn--sm ln-btn--ghost" type="button" title="清除聊天记录" @click="$emit('clear')">清除</button>
              <button class="ln-btn ln-btn--sm ln-btn--icon ln-btn--secondary" type="button" aria-label="关闭" @click="$emit('update:open', false)">✕</button>
            </div>
          </header>

          <!-- 消息流 -->
          <div ref="scrollEl" class="ln-win__scroll ln-scroll-fade">
            <div class="ln-thread">
              <div v-if="!messages.length" class="ln-card ln-card--empty">
                <img class="ln-empty__expr" src="/agent/lalang/expressions/happy.png?v=20260712-lalang" alt="浪浪" />
                <b>{{ instanceWelcome || '你好，我是浪浪' }}</b>
                <p>上传附件或从共享素材资产库附加素材，浪浪会在当前对话中处理；结果不会自动写入画布。</p>
                <div v-if="mergedQuickPrompts.length" class="ln-suggest">
                  <button v-for="q in mergedQuickPrompts" :key="q" class="ln-chip" type="button" @click="useQuickPrompt(q)">{{ q }}</button>
                </div>
              </div>
              <template v-for="(m, i) in messages" :key="i">
                <div class="ln-msg" :class="{ 'ln-msg--user': m.role === 'user' }">
                  <div class="ln-avatar" :class="m.role === 'user' ? 'ln-avatar--user' : 'ln-avatar--ai'">
                    <img v-if="m.role !== 'user'" :src="expressionUrl(m)" :alt="expressionLabel(m)" />
                    <span v-else>U</span>
                  </div>
                  <div class="ln-msg__col">
                    <span v-if="m.skill" class="ln-tag ln-tag--blue">{{ m.skill.label || m.skill.name }}</span>
                    <div class="ln-bubble" :class="m.role === 'user' ? 'ln-bubble--user' : 'ln-bubble--ai ln-md'">{{ visibleContent(m) }}</div>
                    <div v-if="m.role === 'assistant' && msgArtifacts(m).length" class="ln-artifact-row">
                    <template v-if="htmlCapability">
                      <button
                        v-for="(art, ai) in msgArtifacts(m)"
                        :key="art.id"
                        type="button"
                        class="ln-chip ln-chip--artifact"
                        :class="{ 'is-streaming': art.streaming }"
                        @click="openArtifact(i, ai)"
                      >
                        <svg class="ln-ico" aria-hidden="true"><use href="#i-play"></use></svg>
                        {{ art.title }}{{ art.streaming ? ' · 生成中' : '' }}
                      </button>
                    </template>
                    </div>
                  </div>
                </div>
              </template>
              <div v-if="busy" class="ln-msg">
                <div class="ln-avatar ln-avatar--ai"><img src="/agent/lalang/expressions/thinking.png?v=20260712-lalang" alt="思考" /></div>
                <div class="ln-bubble ln-bubble--ai"><span class="ln-typing"><i></i><i></i><i></i></span></div>
              </div>
            </div>
          </div>

          <!-- 实例运维抽屉（admin + 调试模式） -->
          <aside v-if="showOps" class="ln-ops">
            <div class="ln-ops__head">
              <strong>实例构建</strong>
              <label class="ln-switch">
                <input type="checkbox" role="switch" :checked="debugMode" @change="$emit('toggle-debug', $event.target.checked)" />
                <span>调试模式</span>
              </label>
            </div>
            <p v-if="opsError" class="ln-edge ln-edge--danger ln-ops__err">{{ opsError }}</p>
            <div class="ln-ops__list">
              <div v-for="inst in instances" :key="inst.id" class="ln-layer" :class="{ 'is-on': inst.status === 'active' }">
                <div class="ln-grow">
                  <strong>{{ inst.name }}</strong>
                  <p>{{ statusLabel(inst.status) }}{{ inst.description ? ' · ' + inst.description : '' }}</p>
                </div>
                <div class="ln-ops__btns">
                  <button v-if="inst.status !== 'active'" class="ln-btn ln-btn--sm ln-btn--primary" type="button" @click="$emit('activate-instance', inst.id)">启用</button>
                  <button class="ln-btn ln-btn--sm ln-btn--secondary" type="button" @click="$emit('duplicate-instance', inst.id)">复制为新构建</button>
                  <button class="ln-btn ln-btn--sm ln-btn--danger" type="button" :disabled="instances.length <= 1" @click="$emit('remove-instance', inst.id)">删除</button>
                </div>
              </div>
            </div>
            <div class="ln-ops__create">
              <input v-model="newInstanceName" class="ln-input" placeholder="新实例名称，如：详情页专精 v2" maxlength="40" />
              <button class="ln-btn ln-btn--sm ln-btn--primary" type="button" :disabled="!newInstanceName.trim()" @click="$emit('create-instance', newInstanceName.trim()); newInstanceName = ''">构建新实例</button>
            </div>
            <button v-if="debugMode" class="ln-btn ln-btn--sm ln-btn--secondary ln-ops__sim" type="button" @click="runSimulate">模拟运行最近一条消息</button>
            <pre v-if="simulateResult" class="ln-ops__result">{{ simulateResult }}</pre>
          </aside>

          <!-- 输入区 -->
          <footer class="ln-composer-dock">
            <div v-if="skills.length" class="ln-skillrow ln-scroll-fade-x">
              <button class="ln-chip" :class="{ 'is-on': !selectedSkillId }" type="button" @click="selectedSkillId = ''">自动</button>
              <button
                v-for="s in skills"
                :key="s.id || s.name"
                class="ln-chip"
                :class="{ 'is-on': selectedSkillId === (s.id || s.name) }"
                type="button"
                :title="s.summary || s.publicSummary || ''"
                @click="selectedSkillId = selectedSkillId === (s.id || s.name) ? '' : (s.id || s.name)"
              >{{ s.label || s.publicName || s.name }}</button>
            </div>
            <div v-if="attachments.length" class="ln-attachrow ln-scroll-fade-x">
              <div v-for="(f, i) in attachments" :key="i" class="ln-attachrow__item">
                <img v-if="f.preview" :src="f.preview" alt="" />
                <span v-else class="ln-file__icon">{{ fileBadge(f.file) }}</span>
                <button type="button" aria-label="移除附件" @click="removeAttachment(i)">×</button>
              </div>
            </div>
            <div class="ln-composer" :class="{ 'is-focus': composerFocus }">
              <div class="ln-composer__bar">
                <button class="ln-btn ln-btn--icon ln-btn--secondary" type="button" aria-label="添加附件" :disabled="busy" @click="fileInput?.click()">
                  <svg class="ln-ico" aria-hidden="true"><use href="#i-plus"></use></svg>
                </button>
                <textarea
                  ref="textareaEl"
                  v-model="draftValue"
                  rows="1"
                  placeholder="输入消息，Enter 发送…"
                  :disabled="busy"
                  @keydown.enter="onEnterKey"
                  @focus="composerFocus = true"
                  @blur="composerFocus = false"
                  @input="autoGrow"
                ></textarea>
                <button
                  v-if="voiceSupported && voiceEnabled"
                  class="ln-btn ln-btn--icon ln-btn--secondary"
                  :class="{ 'is-recording': listening }"
                  type="button"
                  :aria-label="listening ? '结束语音输入' : '语音输入'"
                  :disabled="busy"
                  @pointerdown.prevent="startVoice"
                  @pointerup.prevent="stopVoice"
                  @pointercancel.prevent="stopVoice"
                >
                  <svg class="ln-ico" aria-hidden="true"><use href="#i-mic"></use></svg>
                </button>
                <button class="ln-btn ln-btn--primary ln-btn--icon" type="button" aria-label="发送" :disabled="!canSend" @click="submit">
                  <svg v-if="!busy" class="ln-ico" aria-hidden="true"><use href="#i-send"></use></svg>
                  <span v-else class="ln-spin"></span>
                </button>
              </div>
            </div>
            <input ref="fileInput" type="file" accept="image/*,video/*,.pdf,.doc,.docx,.txt,.md" multiple hidden @change="onPickFiles" />
          </footer>
        </section>

        <!-- 拖拽提示 -->
        <div v-if="dragOverRef" class="ln-drop-tip">释放文件，浪浪会一起读取</div>

        <!-- HTML 能力基底：沙箱预览层 -->
        <Transition name="lalang-fade">
          <div v-if="activeArtifact" class="ln-artboard" role="dialog" aria-modal="true" aria-label="HTML 预览">
            <div class="ln-artboard__panel" :class="{ 'is-full': artFullscreen }">
              <header class="ln-artboard__bar">
                <select class="ln-input ln-artboard__pick" :value="activeIndex" @change="openArtifact(activeMsgIndex, Number($event.target.value))">
                  <option v-for="(art, idx) in activeMsgArtifacts" :key="art.id" :value="idx">{{ art.title }}{{ art.streaming ? '（生成中）' : '' }}</option>
                </select>
                <div class="ln-seg" role="tablist">
                  <button class="ln-seg__btn" :class="{ 'is-on': artTab === 'preview' }" type="button" role="tab" @click="artTab = 'preview'">预览</button>
                  <button class="ln-seg__btn" :class="{ 'is-on': artTab === 'source' }" type="button" role="tab" @click="artTab = 'source'">源码</button>
                </div>
                <div class="ln-artboard__tools">
                  <button class="ln-btn ln-btn--sm ln-btn--ghost" type="button" title="刷新" @click="reloadArtifact">刷新</button>
                  <button class="ln-btn ln-btn--sm ln-btn--ghost" type="button" title="复制源码" @click="copyArtifact">复制</button>
                  <button class="ln-btn ln-btn--sm ln-btn--ghost" type="button" title="下载" @click="downloadArtifact(activeArtifact)">下载</button>
                  <button class="ln-btn ln-btn--sm ln-btn--ghost" type="button" title="新窗口打开" @click="activeArtifact && openArtifactInNewWindow(activeArtifact)">新窗口</button>
                  <button class="ln-btn ln-btn--sm ln-btn--ghost" type="button" title="全屏" @click="artFullscreen = !artFullscreen">{{ artFullscreen ? '还原' : '全屏' }}</button>
                  <button class="ln-btn ln-btn--sm ln-btn--secondary ln-btn--icon" type="button" aria-label="关闭预览" @click="closeArtifact">✕</button>
                </div>
              </header>
              <div v-if="consoleLines.length" class="ln-console ln-scroll-fade">
                <button class="ln-console__head" type="button" @click="consoleOpen = !consoleOpen">
                  控制台 · {{ consoleLines.length }} 条
                  <span>{{ consoleOpen ? '收起' : '展开' }}</span>
                </button>
                <pre v-show="consoleOpen">{{ consoleLines.slice(-80).join('\n') }}</pre>
              </div>
              <div class="ln-artboard__stage">
                <iframe
                  v-if="artTab === 'preview'"
                  ref="frameEl"
                  class="ln-artboard__frame"
                  sandbox="allow-scripts"
                  referrerpolicy="no-referrer"
                  :srcdoc="frameDoc"
                  title="HTML 预览"
                ></iframe>
                <pre v-else class="ln-artboard__source ln-scroll-fade">{{ activeArtifact.code }}</pre>
              </div>
            </div>
          </div>
        </Transition>

        <!-- Lumina 图标 sprite -->
        <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden">
          <symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></symbol>
          <symbol id="i-send" viewBox="0 0 24 24"><path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>
          <symbol id="i-mic" viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 1 1-6 0V6a3 3 0 0 1 3-3z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M7 11a5 5 0 0 0 10 0M12 16v4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></symbol>
          <symbol id="i-play" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10.2 8.8v6.4L16 12z" fill="currentColor"/></symbol>
        </svg>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import '../../assets/lumina/tokens.css'
import '../../assets/lumina/components.css'
import {
  buildArtifactDocument,
  captureLalangThemeSnapshot,
  downloadArtifact,
  extractArtifacts,
  openArtifactInNewWindow,
} from '../../utils/lumina-artifact.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  theme: { type: String, default: 'dark' },
  busy: { type: Boolean, default: false },
  messages: { type: Array, default: () => [] },
  draft: { type: String, default: '' },
  isAdmin: { type: Boolean, default: false },
  instances: { type: Array, default: () => [] },
  instance: { type: Object, default: null },
  debugMode: { type: Boolean, default: false },
  quickPrompts: { type: Array, default: () => [] },
})

const emit = defineEmits([
  'update:open', 'update:draft', 'send', 'clear',
  'toggle-debug',
  'activate-instance', 'duplicate-instance', 'remove-instance', 'create-instance',
])

// ── 基础状态 ──────────────────────────────────────────────
const scrollEl = ref(null)
const textareaEl = ref(null)
const fileInput = ref(null)
const composerFocus = ref(false)
const dragDepth = ref(0)
const dragOverRef = ref(false)
const selectedSkillId = ref('')
const skills = ref([])
const showOps = ref(false)
const opsError = ref('')
const newInstanceName = ref('')
const simulateResult = ref('')
const listening = ref(false)

// ── 实例信息 ──────────────────────────────────────────────
const instanceTitle = computed(() => {
  if (!props.instance) return '新一代 agent 助手'
  return props.instance.name + (props.debugMode ? ' · 调试' : '')
})
const instanceWelcome = computed(() => props.instance?.config?.welcomeMessage || '')
const instanceChips = computed(() => props.instance?.config?.quickPrompts || [])
const mergedQuickPrompts = computed(() => {
  const seen = new Set()
  const out = []
  for (const item of [...(props.quickPrompts || []), ...instanceChips.value]) {
    const text = String(item || '').trim()
    if (text && !seen.has(text)) { seen.add(text); out.push(text) }
    if (out.length >= 6) break
  }
  return out
})

function useQuickPrompt(prompt) {
  emit('update:draft', prompt)
  submit()
}

function statusLabel(status) {
  return { active: '启用中', draft: '草稿', archived: '已归档' }[status] || status
}

// 实例能力开关：默认全开，与历史行为一致
const voiceEnabled = computed(() => props.instance?.config?.voiceEnabled !== false)
const htmlCapability = computed(() => props.instance?.config?.htmlCapabilityEnabled !== false)

// ── 草稿（v-model:draft 双向） ─────────────────────────────
const draftValue = computed({
  get: () => props.draft,
  set: (value) => emit('update:draft', value),
})

const canSend = computed(() => !props.busy && (Boolean(draftValue.value.trim()) || attachments.value.length > 0))

function autoGrow() {
  const el = textareaEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 120) + 'px'
}

// IME 安全回车：中文组词确认不会误发送
function onEnterKey(event) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.shiftKey) return // Shift+Enter 换行
  event.preventDefault()
  submit()
}

function submit() {
  if (!canSend.value) return
  const images = []
  const textExtras = []
  const textExts = ['.txt', '.csv', '.json', '.xml', '.html', '.css', '.js', '.py', '.md', '.yml', '.yaml']
  for (const item of attachments.value) {
    if (!item.file) continue
    const isText = item.file.type?.startsWith('text/') || textExts.some(ext => item.file.name.toLowerCase().endsWith(ext))
    if (isText) textExtras.push(item)
    else images.push(item.dataUrl || '')
  }
  emit('send', {
    text: draftValue.value.trim(),
    skillId: selectedSkillId.value,
    images: images.filter(Boolean),
    textFiles: textExtras.map(item => ({ name: item.file.name, file: item.file })),
    attachments: attachments.value,
  })
  attachments.value = []
  draftValue.value = ''
  nextTick(autoGrow)
}

// ── 附件 ──────────────────────────────────────────────────
const attachments = ref([])

function fileBadge(file) {
  const ext = String(file?.name || '').split('.').pop()?.slice(0, 4).toUpperCase() || '文件'
  return ext
}

async function pushFiles(files) {
  for (const file of Array.from(files || [])) {
    if (attachments.value.length >= 10) break
    const entry = { file, name: file.name, preview: '', dataUrl: '' }
    if (file.type?.startsWith('image/')) {
      entry.preview = URL.createObjectURL(file)
      try {
        entry.dataUrl = await readAsDataUrl(file)
      } catch {}
    }
    attachments.value.push(entry)
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function removeAttachment(index) {
  const item = attachments.value[index]
  if (item?.preview?.startsWith('blob:')) URL.revokeObjectURL(item.preview)
  attachments.value.splice(index, 1)
}

function onPickFiles(event) {
  pushFiles(event.target?.files)
  event.target.value = ''
}
function onDragEnter() { dragDepth.value += 1; dragOverRef.value = true }
function onDragOver() { dragOverRef.value = true }
function onDragLeave() { dragDepth.value = Math.max(0, dragDepth.value - 1); if (!dragDepth.value) dragOverRef.value = false }
function onDrop(event) {
  dragDepth.value = 0
  dragOverRef.value = false
  pushFiles(event.dataTransfer?.files)
}

// ── 语音输入（webkitSpeechRecognition；与 Orb 长按同款能力） ────
let speechRec = null
let voiceDraft = ''
const voiceSupported = typeof window !== 'undefined'
  && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)

function startVoice() {
  if (listening.value) return
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!SR) return
  try {
    speechRec = new SR()
    speechRec.lang = 'zh-CN'
    speechRec.interimResults = true
    speechRec.continuous = true
    voiceDraft = ''
    listening.value = true
    speechRec.onresult = (event) => {
      let finalText = ''
      let interim = ''
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i]
        if (result.isFinal) finalText += result[0]?.transcript || ''
        else interim += result[0]?.transcript || ''
      }
      voiceDraft = (finalText || interim).trim()
      draftValue.value = draftValue.value // 保持
      emit('update:draft', voiceDraft)
    }
    speechRec.onerror = () => {}
    speechRec.onend = () => { listening.value = false; speechRec = null }
    speechRec.start()
  } catch {
    listening.value = false
    speechRec = null
  }
}

function stopVoice() {
  const rec = speechRec
  if (rec) {
    try { rec.onresult = null; rec.onend = null; rec.stop() } catch {}
  }
  speechRec = null
  listening.value = false
}

// ── 表情 ──────────────────────────────────────────────────
const EXPRESSION_VERSION = '20260712-lalang'

function pickExpressionKey(text = '') {
  const t = String(text).toLowerCase()
  if (/出错|失败|异常|过期|错误|不支持|error|fail|timeout/.test(t)) return 'worry'
  if (/为什么|怎么|如何|是否|吗|\?|？|原因|检查|排查/.test(t)) return 'question'
  if (/正在|稍等|分析|读取|处理中|生成中|思考/.test(t)) return 'thinking'
  if (/完成|可以了|成功|已|好了|ok|done|通过/.test(t)) return 'affirm'
  if (/不行|不对|不合理|别|不要|撤回/.test(t)) return 'disdain'
  if (/继续|执行|开始|推进|部署|修复/.test(t)) return 'determined'
  if (/开心|太好了|漂亮|喜欢|欢迎/.test(t)) return 'excited'
  return 'happy'
}

function expressionUrl(msg) {
  const key = msg?.expr || pickExpressionKey(msg?.c)
  return `/agent/lalang/expressions/${key}.png?v=${EXPRESSION_VERSION}`
}

function expressionLabel(msg) {
  return msg?.expr || pickExpressionKey(msg?.c)
}

// ── 内容展示（隐藏机器分配块与已识别 artifact 围栏；父级 parse 仍用原始 m.c） ───────
function visibleContent(msg) {
  if (msg.role === 'user') return msg.c
  // 有可渲染 artifact 时：正文用去掉围栏后的剩余文本（extractArtifacts 的 plainText）
  const c = String(msg.c || '')
  if (c.includes('```') || /^\s*<(?:!doctype|html|svg|div)/i.test(c)) {
    const { artifacts, plainText } = extractArtifacts(c)
    if (artifacts.length) {
      const s = plainText.replace(/\n{3,}/g, '\n\n').trim()
      return s || '已生成可视化内容，请点击下方预览卡片查看。'
    }
  }
  let s = c
  s = s.replace(/```walangx-prompts\s*[\s\S]*?```/gi, '')
  s = s.replace(/```walangx-prompts\s*[\s\S]*$/gi, '')
  s = s.replace(/(?:^|\n)\s*\{\s*"count"\s*:\s*\d+[\s\S]*?"prompts"\s*:\s*\[[\s\S]*$/g, '')
  s = s.replace(/(?:^|\n)\s*\{\s*"prompts"\s*:\s*\[[\s\S]*$/g, '')
  s = s.replace(/\n{3,}/g, '\n\n').trim()
  return s || '已准备好当前对话内容。'
}


// ── Artifact（HTML 能力基底） ────────────────────────────────
const activeMsgIndex = ref(-1)
const activeIndex = ref(0)
const artTab = ref('preview')
const artFullscreen = ref(false)
const consoleLines = ref([])
const consoleOpen = ref(false)
const frameEl = ref(null)
const frameDoc = ref('')
const artifactCache = new Map()

function msgArtifacts(msg) {
  if (!msg || msg.role === 'user') return []
  const key = String(msg.c || '')
  const hit = artifactCache.get(key.length + ':' + key.slice(-64))
  return hit || extractArtifacts(key).artifacts
}

// 缓存键随流式内容变化，节流由 Vue 的 computed 批处理天然提供
watch(
  () => props.messages.map(m => String(m.c || '').length).join(','),
  () => {
    if (artifactCache.size > 200) artifactCache.clear()
    for (const m of props.messages) {
      const c = String(m.c || '')
      artifactCache.set(c.length + ':' + c.slice(-64), extractArtifacts(c).artifacts)
    }
  },
  { immediate: true },
)

const activeMsgArtifacts = computed(() => {
  const msg = props.messages[activeMsgIndex.value]
  return msg ? msgArtifacts(msg) : []
})
const activeArtifact = computed(() => activeMsgArtifacts.value[activeIndex.value] || null)

function openArtifact(messageIndex, artifactIndex) {
  activeMsgIndex.value = messageIndex
  activeIndex.value = artifactIndex
  artTab.value = 'preview'
  consoleLines.value = []
  rebuildFrame()
}

function closeArtifact() {
  activeMsgIndex.value = -1
  activeIndex.value = 0
  artFullscreen.value = false
  frameDoc.value = ''
}

function buildDoc(artifact) {
  return buildArtifactDocument(artifact, captureLalangThemeSnapshot())
}

function rebuildFrame() {
  if (!activeArtifact.value) return
  frameDoc.value = buildDoc(activeArtifact.value)
}

function reloadArtifact() {
  const current = frameDoc.value
  frameDoc.value = ''
  setTimeout(() => { frameDoc.value = current || buildDoc(activeArtifact.value) }, 30)
}

async function copyArtifact() {
  if (!activeArtifact.value) return
  try {
    await navigator.clipboard.writeText(activeArtifact.value.code)
    flashCopied.value = true
    setTimeout(() => { flashCopied.value = false }, 1200)
  } catch {}
}

const flashCopied = ref(false)

function onConsoleMessage(event) {
  const data = event?.data
  if (data?.source !== 'lalang-artifact-console') return
  const prefix = data.level === 'error' ? '[错误] ' : data.level === 'warn' ? '[警告] ' : ''
  consoleLines.value.push(prefix + String(data.message || '').slice(0, 500))
  if (consoleLines.value.length > 300) consoleLines.value.splice(0, consoleLines.value.length - 300)
  if (data.level === 'error') consoleOpen.value = true
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', onConsoleMessage)
  onBeforeUnmount(() => window.removeEventListener('message', onConsoleMessage))
}

// ── 技能列表（GET /api/chat/skills 首次打开拉取） ─────────────
async function loadSkills(fetcher) {
  if (skills.value.length || typeof fetcher !== 'function') return
  try {
    const res = await fetcher('/api/chat/skills')
    if (res.ok) {
      const data = await res.json().catch(() => ({}))
      skills.value = Array.isArray(data.skills) ? data.skills.filter(s => s && (s.enabledForUsers !== false)).slice(0, 12) : []
    }
  } catch {}
}

// ── 调试模拟运行 ──────────────────────────────────────────
async function runSimulate(fetcher) {
  const lastUser = [...props.messages].reverse().find(m => m.role === 'user')
  if (!lastUser) { simulateResult.value = '没有可模拟的用户消息'; return }
  try {
    const res = await fetcher('/api/lalang/debug/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: String(lastUser.c || '').slice(0, 2000) }] }),
    })
    const data = await res.json().catch(() => ({}))
    simulateResult.value = JSON.stringify(data.simulation || data, null, 2).slice(0, 2500)
  } catch (error) {
    simulateResult.value = '模拟失败: ' + error.message
  }
}

// ── 自动滚动 & 打开聚焦 ────────────────────────────────────
watch(() => props.messages.length, scheduleScrollBottom)
watch(() => props.messages[props.messages.length - 1]?.c?.length, scheduleScrollBottom)
watch(() => props.open, async (opened) => {
  if (!opened) return
  await nextTick()
  scrollBottom(true)
  textareaEl.value?.focus()
})

let scrollRaf = 0
function scheduleScrollBottom() { requestAnimationFrame(() => scrollBottom(false)) }
function scrollBottom(instant) {
  const el = scrollEl.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: instant ? 'auto' : 'smooth' })
}

defineExpose({
  focusInput: () => textareaEl.value?.focus(),
  scrollBottom,
  loadSkills,
  runSimulate,
  openWithDraft(text) {
    emit('update:open', true)
    emit('update:draft', String(text || ''))
    nextTick(() => {
      textareaEl.value?.focus()
      const el = textareaEl.value
      if (el) { const len = el.value.length; el.setSelectionRange(len, len) }
    })
  },
})
</script>

<style>
/* 浪浪窗口布局样式：全部挂在 .lalang-root 命名空间下；
   组件视觉 token 来自 src/assets/lumina/{tokens,components}.css。 */
.lalang-root { position: fixed; inset: 0; z-index: 10000; pointer-events: none; font-family: var(--ln-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif); }
.lalang-root.is-drag .ln-win { border-color: var(--ln-blue); box-shadow: var(--ln-shadow-lg), 0 0 0 1px var(--ln-blue-mist); }

/* 移动端启动球：仅在锁定遮罩断点内出现（PC 有侧栏 Orb 与 dock 入口）。
   它在 .lalang-root 之外独立渲染，自带定位与层级。 */
.ln-launcher { display: none; position: fixed; right: 18px; bottom: calc(20px + env(safe-area-inset-bottom, 0px)); width: 62px; height: 62px; border-radius: 50%; border: none; padding: 0; background: var(--ln-bar-bg); box-shadow: var(--ln-shadow-phone); cursor: pointer; overflow: hidden; z-index: 10000; pointer-events: auto; }
.ln-launcher img { width: 100%; height: 100%; object-fit: cover; display: block; }
@media (max-width: 1079px) {
  .ln-launcher { display: block; animation: lalang-launcher-in var(--ln-duration-slow) var(--ln-ease-out); }
}
@keyframes lalang-launcher-in { from { transform: scale(.6); opacity: 0 } }

/* 窗口壳：桌面右下浮窗 */
.lalang-root .ln-win {
  pointer-events: auto;
  position: fixed;
  right: clamp(16px, 4vw, 88px);
  bottom: clamp(76px, 10vh, 96px);
  width: min(480px, calc(100vw - 32px));
  height: min(74vh, 720px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--ln-glass-bg);
  -webkit-backdrop-filter: blur(38px) saturate(135%);
  backdrop-filter: blur(38px) saturate(135%);
  border: 1px solid var(--ln-glass-border, rgba(255,255,255,.5));
  border-radius: var(--ln-radius-xl);
  box-shadow: var(--ln-shadow-xl);
}

.lalang-root .ln-win__head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--ln-hairline); flex-shrink: 0; }
.lalang-root .ln-win__avatar { width: 34px; height: 34px; border-radius: 50%; background: var(--ln-fill); object-fit: cover; }
.lalang-root .ln-win__title { min-width: 0; flex: 1; }
.lalang-root .ln-win__title strong { display: flex; align-items: center; gap: 6px; font-size: 15px; color: var(--ln-ink); }
.lalang-root .ln-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ln-green); box-shadow: 0 0 0 3px var(--ln-blue-mist); }
.lalang-root .ln-win__sub { display: block; margin-top: 1px; font-size: 11px; color: var(--ln-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lalang-root .ln-win__actions { display: flex; gap: 6px; }
.lalang-root .ln-btn.is-on { outline: 2px solid var(--ln-focus-color); outline-offset: 1px; }

.lalang-root .ln-win__scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 14px 6px; contain: layout style; }
.lalang-root .ln-card--empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 28px 18px; }
.lalang-root .ln-empty__expr { width: 64px; height: 64px; border-radius: 50%; background: var(--ln-fill); object-fit: cover; }
.lalang-root .ln-card--empty p { margin: 0; font-size: 13px; color: var(--ln-muted); max-width: 300px; }

.lalang-root .ln-msg__col { min-width: 0; max-width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.lalang-root .ln-msg--user .ln-msg__col { align-items: flex-end; }
.lalang-root .ln-bubble { white-space: pre-wrap; overflow-wrap: anywhere; }
.lalang-root .ln-md { font-size: 14px; line-height: 1.55; }

.lalang-root .ln-assign {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 7px 14px; border-radius: var(--ln-radius-pill);
  border: 1px solid var(--ln-blue); background: var(--ln-blue-soft);
  color: var(--ln-blue); font-size: 13px; font-weight: 600; cursor: pointer;
  transition: transform var(--ln-duration-fast) var(--ln-ease), background var(--ln-duration-fast) var(--ln-ease);
}
.lalang-root .ln-assign:hover { background: var(--ln-blue-mist); transform: translateY(-1px); }
.lalang-root .ln-assign__hint { font-weight: 400; opacity: .72; font-size: 11px; }

.lalang-root .ln-artifact-row { display: flex; flex-wrap: wrap; gap: 6px; }
.lalang-root .ln-chip--artifact { cursor: pointer; }
.lalang-root .ln-chip--artifact.is-streaming { opacity: .75; border-style: dashed; }

/* 输入区 dock */
.lalang-root .ln-composer-dock { flex-shrink: 0; padding: 8px 12px calc(10px + env(safe-area-inset-bottom, 0px)); border-top: 1px solid var(--ln-hairline); background: var(--ln-bar-bg); display: flex; flex-direction: column; gap: 8px; }
.lalang-root .ln-skillrow { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
.lalang-root .ln-chip { flex: none; cursor: pointer; }
.lalang-root .ln-chip.is-on { background: var(--ln-inverse-bg); color: var(--ln-inverse-fg); border-color: transparent; }
.lalang-root .ln-attachrow { display: flex; gap: 8px; overflow-x: auto; }
.lalang-root .ln-attachrow__item { position: relative; width: 52px; height: 52px; border-radius: var(--ln-radius-sm); overflow: hidden; background: var(--ln-fill); display: flex; align-items: center; justify-content: center; flex: none; }
.lalang-root .ln-attachrow__item img { width: 100%; height: 100%; object-fit: cover; }
.lalang-root .ln-attachrow__item button { position: absolute; top: 2px; right: 2px; width: 16px; height: 16px; border-radius: 50%; border: none; background: rgba(0,0,0,.55); color: #fff; font-size: 11px; line-height: 1; cursor: pointer; }
.lalang-root .ln-composer textarea { resize: none; max-height: 120px; }
.lalang-root .ln-spin { width: 14px; height: 14px; border: 2px solid var(--ln-fill-2); border-top-color: var(--ln-blue); border-radius: 50%; animation: lalang-spin .6s linear infinite; display: inline-block; }
@keyframes lalang-spin { to { transform: rotate(360deg) } }
.lalang-root .ln-btn--icon.is-recording { color: #fff; background: var(--ln-red, #e0483e); animation: lalang-pulse 1.2s ease-in-out infinite; }
@keyframes lalang-pulse { 50% { box-shadow: 0 0 0 6px rgba(224,72,62,.18) } }

/* 拖拽提示 */
.lalang-root .ln-drop-tip { pointer-events: none; position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 5; padding: 9px 16px; border-radius: var(--ln-radius-pill); background: var(--ln-bar-bg); border: 1px solid var(--ln-blue); color: var(--ln-ink); font-size: 12px; box-shadow: var(--ln-shadow-md); }

/* 实例运维抽屉 */
.lalang-root .ln-ops { pointer-events: auto; position: absolute; top: 54px; right: 10px; z-index: 6; width: min(360px, calc(100% - 20px)); max-height: min(70%, 520px); overflow-y: auto; padding: 12px; border-radius: var(--ln-radius-lg); background: var(--ln-white); border: 1px solid var(--ln-hairline); box-shadow: var(--ln-shadow-lg); }
.lalang-root .ln-ops__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.lalang-root .ln-switch { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ln-muted); cursor: pointer; }
.lalang-root .ln-ops__list { display: flex; flex-direction: column; gap: 6px; }
.lalang-root .ln-ops__btns { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.lalang-root .ln-ops__create { display: flex; gap: 6px; margin-top: 10px; }
.lalang-root .ln-ops__create .ln-input { flex: 1; min-width: 0; }
.lalang-root .ln-ops__sim { width: 100%; margin-top: 8px; }
.lalang-root .ln-ops__result { margin: 8px 0 0; padding: 8px; border-radius: var(--ln-radius-sm); background: var(--ln-code-bg); color: var(--ln-code-fg); font-size: 11px; line-height: 1.5; overflow: auto; max-height: 180px; }
.lalang-root .ln-ops__err { margin: 0 0 8px; padding: 8px 10px; }

/* HTML 预览层 */
.lalang-root .ln-artboard { pointer-events: auto; position: fixed; inset: 0; z-index: 90; background: var(--ln-scrim); display: flex; align-items: center; justify-content: center; padding: clamp(0px, 2vw, 24px); overscroll-behavior: contain; }
.lalang-root .ln-artboard__panel { display: flex; flex-direction: column; width: min(960px, 100%); height: min(86vh, 900px); background: var(--ln-white); border-radius: var(--ln-radius-lg); overflow: hidden; box-shadow: var(--ln-shadow-xl); }
.lalang-root .ln-artboard__panel.is-full { width: 100%; height: 100%; border-radius: 0; }
.lalang-root .ln-artboard__bar { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--ln-hairline); flex-wrap: wrap; }
.lalang-root .ln-artboard__pick { max-width: 180px; padding: 6px 8px; }
.lalang-root .ln-seg { display: inline-flex; background: var(--ln-fill); border-radius: var(--ln-radius-pill); padding: 2px; }
.lalang-root .ln-seg__btn { border: none; background: transparent; padding: 5px 14px; border-radius: var(--ln-radius-pill); font-size: 12px; color: var(--ln-muted); cursor: pointer; }
.lalang-root .ln-seg__btn.is-on { background: var(--ln-white); color: var(--ln-ink); box-shadow: var(--ln-shadow-xs); }
.lalang-root .ln-artboard__tools { display: flex; gap: 4px; margin-left: auto; flex-wrap: wrap; }
.lalang-root .ln-artboard__stage { flex: 1; min-height: 0; position: relative; background: var(--ln-canvas); }
.lalang-root .ln-artboard__frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
.lalang-root .ln-artboard__source { position: absolute; inset: 0; margin: 0; padding: 14px; overflow: auto; background: var(--ln-code-bg); color: var(--ln-code-fg); font-family: var(--ln-mono); font-size: 12px; line-height: 1.55; }
.lalang-root .ln-console { border-bottom: 1px solid var(--ln-hairline); background: var(--ln-think-bg); }
.lalang-root .ln-console__head { width: 100%; display: flex; justify-content: space-between; border: none; background: transparent; padding: 6px 12px; font-size: 12px; color: var(--ln-muted); cursor: pointer; }
.lalang-root .ln-console pre { margin: 0; padding: 0 12px 8px; font-size: 11px; color: var(--ln-code-fg); background: var(--ln-code-bg); max-height: 140px; overflow: auto; }

/* 进出场动效（尊重系统减弱动态设置，tokens.css 已兜底） */
.lalang-sheet-enter-active, .lalang-sheet-leave-active { transition: opacity var(--ln-duration) var(--ln-ease); }
.lalang-sheet-enter-active .ln-win, .lalang-sheet-leave-active .ln-win { transition: transform var(--ln-duration-slow) var(--ln-ease-out); }
.lalang-sheet-enter-from, .lalang-sheet-leave-to { opacity: 0; }
.lalang-sheet-enter-from .ln-win, .lalang-sheet-leave-to .ln-win { transform: translateY(24px) scale(.98); }
.lalang-fade-enter-active, .lalang-fade-leave-active { transition: opacity var(--ln-duration-fast) var(--ln-ease); }
.lalang-fade-enter-from, .lalang-fade-leave-to { opacity: 0; }

/* 移动端：全屏抽屉 + 安全区 */
@media (max-width: 900px) {
  .lalang-root .ln-win {
    inset: 0;
    right: 0; bottom: 0;
    width: 100%;
    height: 100%;
    height: 100dvh;
    border-radius: 0;
    border: none;
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .lalang-root .ln-ops { top: 58px; left: 10px; right: 10px; width: auto; }
  .lalang-root .ln-artboard { padding: 0; }
  .lalang-root .ln-artboard__bar { padding: 8px; gap: 6px; }
  .lalang-root .ln-artboard__tools .ln-btn { padding: 5px 9px; }
  .lalang-root .ln-composer-dock { padding-left: max(10px, env(safe-area-inset-left, 0px)); padding-right: max(10px, env(safe-area-inset-right, 0px)); }
}

/* 中屏微调 */
@media (min-width: 901px) and (max-width: 1280px) {
  .lalang-root .ln-win { right: 24px; width: min(440px, calc(100vw - 48px)); }
}

/* 深浅色跟随宿主主题：data-theme 由 tokens.css 的 [data-theme=…] 规则接管，
   这里只处理玻璃面板在浅色下的对比度。 */
.lalang-root[data-theme='light'] .ln-win { background: rgba(255, 255, 255, .86); }
</style>
