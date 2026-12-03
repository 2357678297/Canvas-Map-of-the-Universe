<template>
  <section class="adm-card adm-card--hero ui-theme-console">
    <div class="adm-card-header">
      <span class="adm-card-icon">◐</span>
      <h2 class="adm-card-title">主题系统</h2>
      <div class="adm-card-badge">{{ dirty ? '草稿未发布' : '已与线上一致' }}</div>
    </div>
    <p class="ui-theme-banner" role="note">仅预览，用户看不见。正文/状态文字需满足 4.5:1 对比；保存失败时不会发布。点发布后全站才换色。</p>
    <div class="ui-theme-layout">
      <aside class="ui-theme-editor" :class="{ 'is-collapsed': editorCollapsed }">
        <header class="ui-theme-editor-head">
          <div class="ui-theme-editor-title">
            <strong>操控栏</strong>
            <span v-if="selectedPreviewPartLabel && selectedPreviewControl">{{ selectedPreviewPartLabel }}</span>
          </div>
          <button type="button" class="ui-theme-editor-toggle" :aria-expanded="!editorCollapsed" :aria-label="editorCollapsed ? '展开操控栏' : '收起操控栏'" :title="editorCollapsed ? '展开操控栏' : '收起操控栏'" @click="editorCollapsed = !editorCollapsed">
            <span aria-hidden="true">{{ editorCollapsed ? '⌄' : '⌃' }}</span>
          </button>
        </header>
        <div v-show="!editorCollapsed" class="ui-theme-editor-content">
        <div class="ui-theme-density" role="tablist" aria-label="主题包">
          <button type="button" :class="{ on: mode === 'light' }" @click="mode = 'light'">浅色包</button>
          <button type="button" :class="{ on: mode === 'dark' }" @click="mode = 'dark'">深色包</button>
        </div>
        <div class="ui-theme-density" role="tablist" aria-label="页面表面">
          <button type="button" :class="{ on: surface === 'studio' }" @click="surface = 'studio'">画布</button>
          <button type="button" :class="{ on: surface === 'landing' }" @click="surface = 'landing'">首页</button>
          <button type="button" :class="{ on: surface === 'admin' }" @click="surface = 'admin'">后台</button>
        </div>
        <div v-for="group in tokenGroups" :key="group.title" class="ui-theme-token-group">
          <strong>{{ group.title }}</strong>
          <label v-for="key in group.keys" :key="key" class="adm-field">
            <span class="adm-label">{{ tokenLabels[key] }}</span>
            <small v-if="fieldErrors[key] || fieldErrors['tokens.' + key]" class="ui-theme-field-error">{{ fieldErrors[key] || fieldErrors['tokens.' + key] }}</small>
            <div class="ui-theme-color">
              <input type="color" :value="toColorInput(activePack[key])" :aria-invalid="Boolean((fieldErrors[key] || fieldErrors['tokens.' + key]))" @input="setToken(key, $event.target.value)" />
              <input class="adm-input" :class="{ 'is-invalid': (fieldErrors[key] || fieldErrors['tokens.' + key]) }" :value="activePack[key]" :aria-invalid="Boolean((fieldErrors[key] || fieldErrors['tokens.' + key]))" @change="setToken(key, $event.target.value)" />
            </div>
          </label>
        </div>
        <p v-if="Object.keys(fieldErrors).length" class="ui-theme-field-error" role="alert">{{ Object.values(fieldErrors).join('；') }}</p>
         <p class="ui-theme-contrast" :class="contrastPreview.pass ? 'is-pass' : 'is-low'" role="status">
          正文/状态 {{ contrastPreview.textRatio.toFixed(2) }}:1 · 操作元素 ≥3:1（当前 {{ contrastPreview.actionRatio.toFixed(2) }}:1）· 按钮文字 {{ contrastPreview.onActionRatio.toFixed(2) }}:1 · {{ contrastPreview.pass ? '达标' : '未达可读标准，保存会被拦截' }}
        </p>
        <section v-if="selectedPreviewControl === 'composer'" class="ui-theme-inspector" aria-labelledby="ui-theme-inspector-title">
          <div class="ui-theme-inspector-head">
            <strong id="ui-theme-inspector-title">输入栏控件 · {{ selectedPreviewPartLabel }}</strong>
            <button type="button" class="ui-theme-inspector-close" aria-label="关闭控件调节" @click="selectedPreviewControl = ''">×</button>
          </div>
          <label class="adm-field"><span class="adm-label">附件与发送位置</span><select class="adm-input" :value="draft.composer.actionsSide" @change="setComposer('actionsSide', $event.target.value)"><option value="left">左侧</option><option value="right">右侧</option></select></label>
          <label class="adm-field"><span class="adm-label">控件间距 {{ draft.composer.controlGap }}px</span><input type="range" min="0" max="16" step="1" :value="draft.composer.controlGap" @input="setComposer('controlGap', Number($event.target.value))" /></label>
          <label class="adm-field"><span class="adm-label">加号按钮形状</span><select class="adm-input" :value="draft.composer.attachShape" @change="setComposer('attachShape', $event.target.value)"><option value="circle">圆形</option><option value="rounded">圆角</option></select></label>
        </section>
        <label class="adm-field">
          <span class="adm-label">气泡圆角 md</span>
          <input class="adm-input" type="number" min="0" max="32" :value="activePack.radiusMd" @change="setToken('radiusMd', Number($event.target.value))" />
        </label>
        <section class="ui-font-controls" aria-labelledby="ui-font-controls-title">
          <strong id="ui-font-controls-title">全局字体控制</strong>
          <label class="adm-field"><span class="adm-label">字体颜色</span><input type="color" :value="toColorInput(typography.color)" @input="setTypography('color', $event.target.value)" /></label>
          <label class="adm-field"><span class="adm-label">字体族</span><select class="adm-input" :value="typography.family" @change="setTypography('family', $event.target.value)"><option v-for="font in fontOptions" :key="font" :value="font">{{ font }}</option></select></label>
          <label class="adm-field"><span class="adm-label">基础正文大小</span><input class="adm-input" type="number" min="14" max="32" :value="typography.size" @change="setTypography('size', Number($event.target.value))" /></label>
          <div class="ui-font-grid">
            <label v-for="item in fontLevels" :key="item.key" class="adm-field"><span class="adm-label">{{ item.label }}</span><input class="adm-input" type="number" :min="item.min" :max="item.max" :step="item.step || 1" :value="typography[item.key]" @change="setTypography(item.key, Number($event.target.value))" /></label>
          </div>
        </section>
        <div class="ui-theme-density" role="tablist">
          <button type="button" :class="{ on: density === 'compact' }" @click="density = 'compact'">窗口 compact</button>
          <button type="button" :class="{ on: density === 'roomy' }" @click="density = 'roomy'">全屏 roomy</button>
        </div>
        <div class="ui-theme-scenes" role="tablist">
          <button v-for="item in scenes" :key="item.id" type="button" :class="{ on: scene === item.id }" @click="scene = item.id">{{ item.label }}</button>
        </div>
        <p v-if="msg" :class="msg.ok ? 'is-ok' : 'is-error'">{{ msg.text }}</p>
        <div class="ui-theme-actions">
          <button type="button" class="adm-btn-outline" :disabled="busy" @click="resetDraft">重置草稿</button>
          <button type="button" class="adm-btn-ghost" :disabled="busy" @click="saveDraft">保存草稿</button>
          <button type="button" class="adm-btn-primary-sm" :disabled="busy" @click="publish">发布</button>
          <button type="button" class="adm-btn-xs" :disabled="busy" @click="rollback">回滚</button>
          <a class="adm-btn-xs" href="/arch-preview?uiDraft=1" target="_blank" rel="noopener">在画布预览</a>
        </div>
        </div>
      </aside>
      <div class="ui-theme-stage" :class="['is-' + density, 'is-' + mode, { 'is-live': scene === 'live' }]" :style="stageStyle">
        <p v-if="scene === 'live'" class="ui-theme-stage-hint">点击画布内输入栏的附件、能力、品牌信息或发送控件，可在左侧调节。</p>
        <div v-if="scene === 'live'" ref="previewViewport" class="ui-theme-preview-viewport">
          <iframe ref="previewFrame" class="ui-theme-iframe" :src="liveSrc" :style="previewFrameStyle" title="主题预览" @load="onPreviewLoad"></iframe>
        </div>
        <template v-else-if="scene === 'chat'">
          <LalangChatRow role="user">
            <LalangUserBubble text="帮我给这款海盐香水做一组电商主图。" />
          </LalangChatRow>
          <LalangChatRow role="assistant" boundary>
            <LalangThinkingCard text="先拆卖点：海盐调、通透瓶身。规划白底主图和冷调场景图。" />
            <LalangAssistantBody text="收到。白底质感一张，冷调场景一张。确认后开始生成。" />
          </LalangChatRow>
        </template>
        <template v-else-if="scene === 'task'">
          <LalangTaskCard title="参考图生成任务" status="confirmation_required" instruction="把背景换成纯白影棚，保留瓶身。" billing="预计消耗 4 积分" :local-edit-count="2" :inputs="demoInputs" />
          <LalangTaskCard title="参考图生成任务" status="submitted" instruction="已提交，结果会覆盖原媒体卡。" :inputs="demoInputs.slice(0,1)" />
          <LalangTaskCard title="参考图生成任务" status="cancelled" instruction="已取消，未产生消耗。" :inputs="demoInputs.slice(0,1)" />
        </template>
        <template v-else-if="scene === 'gen'">
          <LalangGenResultCard status="running" />
          <LalangGenResultCard status="completed" :thumbs="demoThumbs" />
          <LalangGenResultCard status="failed" error="上游超时，积分未消耗" />
        </template>
        <template v-else-if="scene === 'video'">
          <LalangVideoAnalysisCard status="running" stage="分析中" :progress="62" range-text="原视频 00:15 · 已选 00:00-00:15" />
          <LalangVideoAnalysisCard status="failed" stage="分析中" :progress="40" range-text="原视频 00:32 · 已选 00:10-00:32" error="模型响应超时" />
          <LalangVideoAnalysisCard status="completed" stage="已完成" :progress="100" range-text="原视频 00:45 · 分析 00:45" />
          <LalangVideoScriptCard title="海盐香水 · 15 秒主推脚本" theme="清新冷调 · 水雾质感" duration="00:15" :shots="demoShots" />
        </template>
        <template v-else-if="scene === 'composer'">
          <LalangComposerShell>
            <div style="min-height:48px;color:var(--ui-muted);font-size:13px">描述要生成的画面...</div>
            <div class="lc-composer-row" :class="'actions-' + draft.composer.actionsSide" :style="{ '--composer-control-gap': draft.composer.controlGap + 'px', '--composer-attach-radius': draft.composer.attachShape === 'circle' ? '50%' : '8px' }">
              <div class="lc-composer-footer">
                <button type="button" class="lc-chip" data-theme-control="composer" data-theme-part="能力" @click="selectPreviewControl('composer', '能力')">能力</button>
                <button type="button" class="lc-chip" data-theme-control="composer" data-theme-part="品牌信息" @click="selectPreviewControl('composer', '品牌信息')">品牌信息</button>
              </div>
              <div class="lc-composer-actions">
                <button type="button" class="lc-attach" data-theme-control="composer" data-theme-part="附件" aria-label="附件" @click="selectPreviewControl('composer', '附件')">+</button>
                <button type="button" class="lc-send" data-theme-control="composer" data-theme-part="发送" aria-label="发送" @click="selectPreviewControl('composer', '发送')">↑</button>
              </div>
            </div>
          </LalangComposerShell>
        </template>
        <template v-else>
          <div class="ui-theme-viewer-demo">
            <LalangViewerChrome chat-source show-select-info region-text="上 28% · 左 28% · 宽 34%" prompt="换成白影棚" :zoom="100" />
          </div>
        </template>
      </div>
    </div>
  </section>
</template>
<script>
import { inject, onMounted, onUnmounted, ref, computed, watch } from 'vue'
import LalangChatRow from '../../lalang-cards/ChatRow.vue'
import LalangUserBubble from '../../lalang-cards/UserBubble.vue'
import LalangAssistantBody from '../../lalang-cards/AssistantBody.vue'
import LalangTaskCard from '../../lalang-cards/TaskCard.vue'
import LalangGenResultCard from '../../lalang-cards/GenResultCard.vue'
import LalangVideoAnalysisCard from '../../lalang-cards/VideoAnalysisCard.vue'
import LalangThinkingCard from '../../lalang-cards/ThinkingCard.vue'
import LalangViewerChrome from '../../lalang-cards/ViewerChrome.vue'
import LalangVideoScriptCard from '../../lalang-cards/VideoScriptCard.vue'
import LalangComposerShell from '../../lalang-cards/ComposerShell.vue'
import { loadDraftUiTheme, loadPublishedUiTheme } from '../../../utils/uiThemeClient.js'

const DEMO_SVG = (label, from, to) =>
  'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="54%" text-anchor="middle" font-family="system-ui" font-size="14" fill="#fff">${label}</text></svg>`
  )

function contrastRatio(foreground, background) {
  const luminance = value => {
    const hex = String(value || '').replace('#', '')
    if (!/^[\da-f]{6}$/i.test(hex)) return 0
    const channels = [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
  }
  const first = luminance(foreground), second = luminance(background)
  return (Math.max(first, second) + .05) / (Math.min(first, second) + .05)
}

function foregroundForColor(fill) {
  if (!/^#[0-9a-f]{6}$/i.test(String(fill || ''))) return '#FFFFFF'
  return contrastRatio('#FFFFFF', fill) >= contrastRatio('#111827', fill) ? '#FFFFFF' : '#111827'
}

const TOKEN_KEYS = ['brand', 'action', 'link', 'background', 'surface', 'surfaceRaised', 'surfaceSunken', 'text', 'muted', 'subtle', 'border', 'borderStrong', 'focus', 'danger', 'success', 'warning', 'info']
const TOKEN_LABELS = {
  brand: '品牌识别色（装饰）', action: '操作色', link: '链接色',
  background: '页面背景', surface: '内容表面', surfaceRaised: '浮层表面', surfaceSunken: '凹面/输入背景',
  text: '正文文字', muted: '次要文字', subtle: '辅助文字', border: '边界线', borderStrong: '强调边界/图标', focus: '键盘焦点',
  danger: '错误/危险', success: '成功', warning: '警告', info: '信息',
}
const TOKEN_GROUPS = [
  { title: '品牌与交互', keys: ['brand', 'action', 'link', 'focus'] },
  { title: '表面、文字与边界', keys: ['background', 'surface', 'surfaceRaised', 'surfaceSunken', 'text', 'muted', 'subtle', 'border', 'borderStrong'] },
  { title: '状态颜色', keys: ['danger', 'success', 'warning', 'info'] },
]
const FONT_OPTIONS = ['Barlow, system-ui, sans-serif', 'system-ui, sans-serif', 'Inter, system-ui, sans-serif', 'Arial, sans-serif', 'Georgia, serif']
const FONT_LEVELS = [
  { key: 'label', label: '标签/表单名', min: 12, max: 24 },
  { key: 'title', label: '小标题', min: 16, max: 48 },
  { key: 'small', label: '辅助说明', min: 11, max: 20 },
  { key: 'note', label: '备注/元信息', min: 11, max: 24 },
  { key: 'notice', label: '状态/提醒', min: 12, max: 28 },
  { key: 'micro', label: '微标签（仅短状态）', min: 10, max: 16 },
  { key: 'lineBody', label: '正文行高', min: 1.35, max: 2.2, step: 0.05 },
  { key: 'lineCompact', label: '紧凑行高', min: 1.2, max: 1.8, step: 0.05 },
]

const DEFAULT_DENSITY = {
  compact: { typeSize: 14, leading: 1.65, pad: '10px 12px', media: 48, actionThumb: 76 },
  roomy: { typeSize: 15, leading: 1.7, pad: '12px 16px', media: 96, actionThumb: 132 },
}
const DEFAULT_COMPOSER = { actionsSide: 'right', controlGap: 4, attachShape: 'circle' }

function normalizeThemePackage(value, fallback = {}) {
  const source = value && typeof value === 'object' ? value : {}
  const light = { ...(fallback.light || fallback.tokens || {}), ...(source.light || source.tokens || {}) }
  const dark = { ...(fallback.dark || {}), ...(source.dark || {}) }
  const density = source.density || {}
  return {
    ...fallback,
    ...source,
    light,
    dark,
    tokens: light,
    density: {
      compact: { ...DEFAULT_DENSITY.compact, ...fallback.density?.compact, ...density.compact },
      roomy: { ...DEFAULT_DENSITY.roomy, ...fallback.density?.roomy, ...density.roomy },
    },
    composer: { ...DEFAULT_COMPOSER, ...fallback.composer, ...source.composer },
  }
}

export default {
  name: 'AdminUiThemeGroup',
  components: { LalangChatRow, LalangUserBubble, LalangAssistantBody, LalangTaskCard, LalangGenResultCard, LalangVideoAnalysisCard, LalangThinkingCard, LalangViewerChrome, LalangVideoScriptCard, LalangComposerShell },
  setup() {
    const shared = inject('admin-business-dependencies')
    const api = shared.api
    const draft = ref({ tokens: {}, density: { compact: {}, roomy: {} }, composer: { actionsSide: 'right', controlGap: 4, attachShape: 'circle' } })
    const published = ref({ tokens: {}, version: 1, composer: { actionsSide: 'right', controlGap: 4, attachShape: 'circle' } })
    const density = ref('compact')
    const mode = ref('light')
    const surface = ref('studio')
    const scene = ref('live')
    const editorCollapsed = ref(true)
    const selectedPreviewControl = ref('')
    const selectedPreviewPart = ref('')
    const previewFrame = ref(null)
    const previewViewport = ref(null)
    const previewScale = ref(1)
    const previewViewportHeight = ref(760)
    const previewFrameStyle = computed(() => ({
      width: '1080px',
      height: `${Math.ceil(previewViewportHeight.value / previewScale.value)}px`,
      transform: `scale(${previewScale.value})`,
      transformOrigin: 'top left',
    }))
    let previewObserver = null
    const selectedPreviewPartLabel = computed(() => selectedPreviewPart.value || '操作组')

    const scenes = [
      { id: 'live', label: '真页面' },
      { id: 'chat', label: '对话' },
      { id: 'task', label: '任务确认' },
      { id: 'gen', label: '生成结果' },
      { id: 'video', label: '视频分析' },
      { id: 'composer', label: '输入壳' },
      { id: 'viewer', label: '查看器框选' },
    ]
    const demoInputs = [
      { label: '图一', role: '主体', previewUrl: DEMO_SVG('图一', '#e8d6f0', '#9a6fc0') },
      { label: '图二', role: '背景参考', previewUrl: DEMO_SVG('图二', '#c9dcee', '#5b7fa6') },
    ]
    const demoThumbs = [DEMO_SVG('A', '#d8c7f4', '#8a6fd1'), DEMO_SVG('B', '#c7e6d8', '#5fae86')]
    const demoShots = [
      { shotId: 's1', order: 1, range: '00:00 - 00:08', visual: '香水瓶从水雾中浮现', dialogue: '一抹海盐，唤醒清晨。' },
      { shotId: 's2', order: 2, range: '00:08 - 00:15', visual: '瓶身特写旋转，定格 logo', dialogue: '把海风，装进瓶子里。' },
    ]
    const busy = ref(false)
    const msg = ref(null)
    const fieldErrors = ref({})
    const revision = ref(1)

    const liveSrc = computed(() => {
      const theme = mode.value === 'dark' ? 'dark' : 'light'
      if (surface.value === 'landing') return `/?uiDraft=1&theme=${theme}`
      if (surface.value === 'admin') return `/admin?uiDraft=1&theme=${theme}`
      return `/arch-preview?uiDraft=1&theme=${theme}`
    })
    const activePack = computed(() => (mode.value === 'dark' ? draft.value.dark : draft.value.light) || draft.value.tokens || {})
    const typography = computed(() => activePack.value.typography || {})
    const contrastPreview = computed(() => {
      const pack = activePack.value || {}
      const backgrounds = [pack.background, pack.surface, pack.surfaceRaised, pack.surfaceSunken].filter(Boolean)
      const foregrounds = [pack.text, pack.muted, pack.subtle, typography.value.color, pack.link, pack.danger, pack.success, pack.warning, pack.info].filter(Boolean)
      const ratios = foregrounds.flatMap(foreground => backgrounds.map(background => contrastRatio(foreground, background)))
      const textRatio = ratios.length ? Math.min(...ratios) : 0
      const actionRatio = backgrounds.length ? Math.min(...backgrounds.map(background => contrastRatio(pack.action, background))) : 0
      const onActionRatio = contrastRatio(foregroundForColor(pack.action), pack.action)
      return { textRatio, actionRatio, onActionRatio, pass: textRatio >= 4.5 && actionRatio >= 3 && onActionRatio >= 4.5 }
    })
    const dirty = computed(() => JSON.stringify({ light: draft.value.light, dark: draft.value.dark, density: draft.value.density, composer: draft.value.composer }) !== JSON.stringify({ light: published.value.light, dark: published.value.dark, density: published.value.density, composer: published.value.composer }))
    const stageStyle = computed(() => {
      const t = activePack.value || {}
      const band = draft.value.density?.[density.value] || {}
      return {
        '--ui-brand': t.brand,
        '--ui-action': t.action,
        '--ui-on-action': foregroundForColor(t.action),
        '--ui-link': t.link,
        '--ui-background': t.background,
        '--ui-surface': t.surface,
        '--ui-surface-raised': t.surfaceRaised,
        '--ui-surface-sunken': t.surfaceSunken,
        '--ui-text': t.text,
        '--ui-muted': t.muted,
        '--ui-subtle': t.subtle,
        '--ui-border': t.border,
        '--ui-border-strong': t.borderStrong,
        '--ui-focus': t.focus,
        '--ui-danger': t.danger,
        '--ui-on-danger': t.onDanger,
        '--ui-success': t.success,
        '--ui-on-success': t.onSuccess,
        '--ui-warning': t.warning,
        '--ui-on-warning': t.onWarning,
        '--ui-info': t.info,
        '--ui-on-info': t.onInfo,
        '--accent': t.action,
        '--accent2': t.link,
        '--admin-blue': t.action,
        '--ui-radius-sm': (t.radiusSm || 8) + 'px',
        '--ui-radius-md': (t.radiusMd || 12) + 'px',
        '--ui-radius-lg': (t.radiusLg || 20) + 'px',
        '--ui-font-family': typography.value.family,
        '--ui-font-color': typography.value.color,
        '--ui-font-size': (typography.value.size || 15) + 'px',
        '--ui-font-body': (typography.value.size || 15) + 'px',
        '--ui-font-label': (typography.value.label || 13) + 'px',
        '--ui-font-title': (typography.value.title || 20) + 'px',
        '--ui-font-small': (typography.value.small || 12) + 'px',
        '--ui-font-note': (typography.value.note || 12) + 'px',
        '--ui-font-notice': (typography.value.notice || 13) + 'px',
        '--ui-font-micro': (typography.value.micro || 11) + 'px',
        '--ui-line-body': typography.value.lineBody || 1.55,
        '--ui-line-compact': typography.value.lineCompact || 1.4,
        '--accent': t.action,
        '--accent2': t.link,
        '--accent-glow': `color-mix(in srgb, ${t.action} 24%, transparent)`,
        '--bg': t.background,
        '--shell': t.background,
        '--surface': t.surface,
        '--surface-elevated': t.surfaceRaised,
        '--text': t.text,
        '--text-dim': t.muted,
        '--text-muted': t.subtle,
        '--text-secondary': t.muted,
        '--text-description': t.subtle,
        '--text-faint': t.subtle,
        '--border': t.border,
        '--border-light': `color-mix(in srgb, ${t.border} 65%, transparent)`,
        '--tx': t.text,
        '--td': t.muted,
        '--se': t.border,
        '--be': t.border,
        '--ac': t.link,
        '--btc': t.onAction,
        '--canvas-ui-bg': t.background,
        '--canvas-ui-surface': t.surface,
        '--canvas-ui-surface-raised': t.surfaceRaised,
        '--canvas-ui-surface-soft': t.surfaceSunken,
        '--canvas-ui-border': t.border,
        '--canvas-ui-border-strong': t.borderStrong,
        '--canvas-ui-text': t.text,
        '--canvas-ui-text-soft': t.muted,
        '--canvas-ui-muted': t.subtle,
        '--canvas-ui-accent': t.action,
        '--canvas-ui-warning': t.warning,
        '--canvas-ui-danger': t.danger,
        '--canvas-float-bg': t.surfaceRaised,
        '--canvas-float-border': t.border,
        '--canvas-float-text': t.text,
        '--canvas-float-muted': t.muted,
        '--admin-blue': t.action,
        '--admin-blue-hover': `color-mix(in srgb, ${t.action} 84%, ${t.text})`,
        '--admin-blue-soft': `color-mix(in srgb, ${t.action} 10%, ${t.surface})`,
        '--admin-ink': t.text,
        '--admin-muted': t.muted,
        '--admin-faint': t.subtle,
        '--admin-line': t.border,
        '--admin-line-soft': `color-mix(in srgb, ${t.border} 64%, ${t.surface})`,
        '--admin-surface': t.surface,
        '--admin-canvas': t.background,
        '--admin-orange': t.warning,
        '--admin-danger': t.danger,
        '--admin-success': t.success,
        '--font-size-base': (typography.value.size || 15) + 'px',
        '--font-size-label': (typography.value.label || 13) + 'px',
        '--font-size-title': (typography.value.title || 20) + 'px',
        '--font-size-small': (typography.value.small || 12) + 'px',
        '--font-size-note': (typography.value.note || 12) + 'px',
        '--font-size-notice': (typography.value.notice || 13) + 'px',
        '--card-pad': band.pad,
        '--card-type': (band.typeSize || 14) + 'px',
        '--card-leading': band.leading || 1.65,
        '--card-thumb': (band.actionThumb || 76) + 'px',
        '--composer-actions-side': draft.value.composer.actionsSide,
        '--composer-tools-order': draft.value.composer.actionsSide === 'left' ? 1 : 2,
        '--composer-footer-order': draft.value.composer.actionsSide === 'left' ? 2 : 1,
        '--composer-tools-margin': draft.value.composer.actionsSide === 'left' ? '0' : '0 0 0 auto',
        '--composer-control-gap': draft.value.composer.controlGap + 'px',
        '--composer-attach-radius': draft.value.composer.attachShape === 'circle' ? '50%' : '8px',
      }
    })

    function toColorInput(hex) {
      const v = String(hex || '#000000')
      return v.length === 7 ? v : '#2563EB'
    }
    function setToken(key, value) {
      const packKey = mode.value === 'dark' ? 'dark' : 'light'
      const nextPack = { ...(draft.value[packKey] || {}), [key]: value }
      draft.value = { ...draft.value, [packKey]: nextPack, tokens: packKey === 'light' ? nextPack : draft.value.tokens }
      const nextErrors = { ...fieldErrors.value }
      delete nextErrors[key]
      delete nextErrors[`tokens.${key}`]
      fieldErrors.value = nextErrors
    }
    function setTypography(key, value) {
      const packKey = mode.value === 'dark' ? 'dark' : 'light'
      const pack = draft.value[packKey] || {}
      const typographyNext = { ...(pack.typography || {}), [key]: value }
      const nextPack = { ...pack, typography: typographyNext }
      draft.value = { ...draft.value, [packKey]: nextPack, tokens: packKey === 'light' ? nextPack : draft.value.tokens }
      const nextErrors = { ...fieldErrors.value }
      delete nextErrors[key]
      delete nextErrors[`typography.${key}`]
      fieldErrors.value = nextErrors
    }
    function setComposer(key, value) {
      draft.value = { ...draft.value, composer: { ...draft.value.composer, [key]: value } }
    }
    function selectPreviewControl(control, part) {
      selectedPreviewControl.value = control
      selectedPreviewPart.value = part
      editorCollapsed.value = false
    }
    function syncPreviewScale() {
      const viewport = previewViewport.value
      const width = viewport?.clientWidth || 1080
      const height = viewport?.clientHeight || 760
      previewScale.value = Math.min(1, width / 1080)
      previewViewportHeight.value = height
    }
    function onPreviewMessage(event) {
      const frame = previewFrame.value
      if (event.origin !== window.location.origin || event.source !== frame?.contentWindow) return
      if (event.data?.type === 'walangx-theme-inspector-ready') {
        frame.contentWindow.postMessage({ type: 'walangx-theme-inspector-enable' }, window.location.origin)
        syncComposerPreview()
        return
      }
      if (event.data?.type === 'walangx-theme-control-selected' && event.data.control === 'composer') {
        selectPreviewControl('composer', event.data.part || '')
      }
    }
    function onPreviewLoad() {
      syncComposerPreview()
    }
    function syncComposerPreview() {
      const composer = draft.value.composer
      previewFrame.value?.contentWindow?.postMessage({ type: 'walangx-theme-composer-update', composer: { ...composer } }, window.location.origin)
    }
    async function load() {
      const res = await api.request('GET', '/api/admin/ui-theme')
      const defaults = { density: DEFAULT_DENSITY, composer: DEFAULT_COMPOSER }
      revision.value = Number.isSafeInteger(Number(res.revision)) ? Number(res.revision) : 1
      published.value = normalizeThemePackage(res.published, defaults)
      draft.value = normalizeThemePackage(res.draft, published.value)
      fieldErrors.value = {}
    }
    function showApiError(error, fallback) {
      if (error?.field) fieldErrors.value = { [error.field]: error.error || fallback }
      if (error?.status === 409 || error?.code === 'UI_THEME_REVISION_CONFLICT') {
        msg.value = { ok: false, text: '主题草稿已被其他管理员更新，已重新载入最新版本' }
        void load().catch(() => {})
        return
      }
      msg.value = { ok: false, text: error?.error || error?.message || fallback }
    }
    async function saveDraft({ ownBusy = true, announce = true } = {}) {
      if (ownBusy) busy.value = true
      if (announce) msg.value = null
      fieldErrors.value = {}
      try {
        const res = await api.request('PUT', '/api/admin/ui-theme/draft', { expectedRevision: revision.value, light: draft.value.light, dark: draft.value.dark, tokens: draft.value.light || draft.value.tokens, density: draft.value.density, composer: draft.value.composer })
        revision.value = Number(res.revision) || revision.value
        draft.value = normalizeThemePackage(res.draft, draft.value)
        if (announce) msg.value = { ok: true, text: '草稿已保存' }
        await loadDraftUiTheme()
        return true
      } catch (e) {
        showApiError(e, '保存失败')
        return false
      } finally { if (ownBusy) busy.value = false }
    }
    async function publish() {
      busy.value = true
      msg.value = null
      try {
        const saved = await saveDraft({ ownBusy: false, announce: false })
        if (!saved) return
        const res = await api.request('POST', '/api/admin/ui-theme/publish', { expectedRevision: revision.value })
        revision.value = Number(res.revision) || revision.value
        published.value = normalizeThemePackage(res.published, published.value)
        draft.value = normalizeThemePackage(res.draft, published.value)
        msg.value = { ok: true, text: '已发布 v' + res.published.version }
        await loadPublishedUiTheme({ force: true })
      } catch (e) {
        showApiError(e, '发布失败')
      } finally { busy.value = false }
    }
    async function rollback() {
      busy.value = true
      msg.value = null
      try {
        const res = await api.request('POST', '/api/admin/ui-theme/rollback', { expectedRevision: revision.value })
        revision.value = Number(res.revision) || revision.value
        published.value = normalizeThemePackage(res.published, published.value)
        draft.value = normalizeThemePackage(res.draft, published.value)
        msg.value = { ok: true, text: '已回滚到 v' + res.published.version }
        await loadPublishedUiTheme({ force: true })
      } catch (e) {
        showApiError(e, '回滚失败')
      } finally { busy.value = false }
    }
    async function resetDraft() {
      draft.value = {
        light: { ...(published.value.light || published.value.tokens || {}) },
        dark: { ...(published.value.dark || {}) },
        tokens: { ...(published.value.light || published.value.tokens || {}) },
        density: JSON.parse(JSON.stringify(published.value.density || draft.value.density)),
        composer: { ...(published.value.composer || { actionsSide: 'right', controlGap: 4, attachShape: 'circle' }) },
      }
      msg.value = { ok: true, text: '草稿已对齐已发布版本' }
    }

    watch(() => [draft.value.composer.actionsSide, draft.value.composer.controlGap, draft.value.composer.attachShape], syncComposerPreview)
    watch(liveSrc, () => { selectedPreviewControl.value = ''; selectedPreviewPart.value = '' })
    onMounted(() => {
      window.addEventListener('message', onPreviewMessage)
      syncPreviewScale()
      if (typeof ResizeObserver !== 'undefined' && previewViewport.value) {
        previewObserver = new ResizeObserver(syncPreviewScale)
        previewObserver.observe(previewViewport.value)
      }
      void load()
    })
    onUnmounted(() => {
      window.removeEventListener('message', onPreviewMessage)
      previewObserver?.disconnect()
    })
    return {
      tokenKeys: TOKEN_KEYS, tokenLabels: TOKEN_LABELS, tokenGroups: TOKEN_GROUPS,
      fontOptions: FONT_OPTIONS, fontLevels: FONT_LEVELS,
      draft, density, mode, surface, scene, scenes, liveSrc, activePack, typography, contrastPreview, demoInputs, demoThumbs, demoShots, busy, msg, fieldErrors, dirty, stageStyle, editorCollapsed, selectedPreviewControl, selectedPreviewPartLabel, previewFrame, previewViewport, previewFrameStyle,
      toColorInput, setToken, setTypography, setComposer, selectPreviewControl, onPreviewLoad, saveDraft, publish, rollback, resetDraft,
    }
  },
}
</script>
<style>
.ui-theme-console{display:flex;min-width:0;max-width:100%;flex-direction:column;gap:12px;color:var(--ui-text,var(--c-text))}
.ui-theme-banner{margin:0 18px;padding:9px 12px;border-radius:8px;background:color-mix(in srgb,var(--ui-warning,#854d0e) 10%,var(--ui-surface,var(--c-surface)));color:var(--ui-warning,var(--c-warn));font-size:13px;line-height:1.5}
.ui-theme-layout{--ui-theme-stage-height:min(760px,calc(100vh - 108px));display:grid;grid-template-columns:minmax(260px,340px) minmax(0,1fr);align-items:stretch;gap:16px;min-width:0;padding:0 18px 18px;box-sizing:border-box}
.ui-theme-editor{display:flex;flex-direction:column;gap:10px;align-self:stretch;min-width:0;height:var(--ui-theme-stage-height);max-height:var(--ui-theme-stage-height);overflow:hidden;border:1px solid var(--ui-border,var(--c-border));border-radius:8px;background:var(--ui-surface,var(--c-surface));box-sizing:border-box}
.ui-theme-editor-head{position:relative;z-index:1;display:flex;flex:none;align-items:center;justify-content:space-between;gap:8px;min-height:48px;padding:6px 10px;border-bottom:1px solid var(--ui-border,var(--c-border));background:var(--ui-surface-raised,var(--c-surface))}
.ui-theme-editor-title{display:flex;min-width:0;flex-direction:column;gap:2px;color:var(--ui-text,var(--c-text));font-size:13px}
.ui-theme-editor-title span{overflow:hidden;color:var(--ui-muted,var(--c-muted));font-size:11px;text-overflow:ellipsis;white-space:nowrap}
.ui-theme-editor-toggle{display:grid;flex:none;width:34px;height:34px;place-items:center;border:1px solid var(--ui-border,var(--c-border));border-radius:6px;background:var(--ui-surface,var(--c-surface));color:var(--ui-text,var(--c-text));font-size:18px;cursor:pointer}
.ui-theme-editor-toggle:hover{border-color:var(--ui-action,var(--c-accent));color:var(--ui-action,var(--c-accent-hi))}
.ui-theme-editor-content{display:flex;min-height:0;flex:1;flex-direction:column;gap:10px;overflow-y:auto;padding:0 10px 10px;overscroll-behavior:contain}
.ui-theme-editor.is-collapsed{gap:0}
.ui-theme-inspector{display:flex;flex-direction:column;gap:9px;padding:10px;border:1px solid var(--ui-action,var(--c-accent));border-radius:8px;background:var(--ui-surface,var(--c-surface));color:var(--ui-text,var(--c-text))}
.ui-theme-inspector-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px}
.ui-theme-inspector-close{width:32px;height:32px;border:0;border-radius:6px;background:transparent;color:var(--ui-muted,var(--c-muted));font-size:20px;cursor:pointer}
.ui-theme-inspector p{margin:0;color:var(--ui-muted,var(--c-muted));font-size:12px;line-height:1.5}
.ui-theme-inspector input[type=range]{width:100%;accent-color:var(--ui-action,var(--c-accent))}
.ui-font-controls{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--ui-border,var(--c-border));border-radius:10px;background:color-mix(in srgb,var(--ui-surface-raised,var(--c-surface)) 92%,var(--ui-action,var(--c-accent)) 8%);color:var(--ui-text,var(--c-text))}
.ui-font-controls>strong{font-size:13px;color:var(--ui-text,var(--c-text))}
.ui-font-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ui-theme-contrast{margin:0;padding:8px 10px;border-radius:7px;background:var(--ui-surface-sunken,var(--c-surface-3));color:var(--ui-muted,var(--c-muted));font-size:12px;line-height:1.45}
.ui-theme-contrast.is-pass{color:var(--ui-success,var(--c-ok))}
.ui-theme-contrast.is-low{color:var(--ui-danger,var(--c-danger))}
.ui-theme-color{display:grid;grid-template-columns:44px 1fr;gap:8px;align-items:center}
.ui-theme-color input[type=color]{width:44px;height:36px;padding:0;border:1px solid var(--ui-border,var(--c-border));border-radius:8px;background:var(--ui-surface,var(--c-surface))}
.ui-theme-color .is-invalid{border-color:var(--ui-danger,var(--c-danger))!important;box-shadow:0 0 0 2px color-mix(in srgb,var(--ui-danger,var(--c-danger)) 18%,transparent)}
.ui-theme-field-error{display:block;margin-top:3px;color:var(--ui-danger,var(--c-danger));font-size:11px;line-height:1.35}
.ui-theme-density{display:flex;flex-wrap:wrap;gap:8px}
.ui-theme-density button{min-height:36px;padding:0 12px;border:1px solid var(--ui-border,var(--c-border));border-radius:8px;background:var(--ui-surface,var(--c-surface));color:var(--ui-text,var(--c-text));font:inherit;font-size:13px;cursor:pointer}
.ui-theme-density button.on{border-color:var(--ui-action,var(--c-accent));background:color-mix(in srgb,var(--ui-action,var(--c-accent)) 12%,var(--ui-surface,var(--c-surface)));color:var(--ui-action,var(--c-accent-hi))}
.ui-theme-scenes{display:flex;flex-wrap:wrap;gap:6px}
.ui-theme-scenes button{min-height:32px;padding:0 10px;border:1px solid var(--ui-border,var(--c-border));border-radius:999px;background:var(--ui-surface,var(--c-surface));color:var(--ui-text,var(--c-text));font-size:12px;cursor:pointer}
.ui-theme-scenes button.on{border-color:var(--ui-action,var(--c-accent));background:color-mix(in srgb,var(--ui-action,var(--c-accent)) 12%,var(--ui-surface,var(--c-surface)));color:var(--ui-action,var(--c-accent-hi))}
.ui-theme-actions{display:flex;flex-wrap:wrap;gap:8px}
.lc-composer-row{display:flex;align-items:center;justify-content:space-between;gap:var(--composer-control-gap,4px)}
.lc-composer-footer,.lc-composer-actions{display:flex;align-items:center;gap:var(--composer-control-gap,4px)}
.lc-composer-row.actions-left .lc-composer-footer{order:2;margin-left:auto}
.lc-composer-row.actions-left .lc-composer-actions{order:1;margin-right:auto}
.lc-composer-row.actions-right .lc-composer-footer{order:1}
.lc-composer-row.actions-right .lc-composer-actions{order:2}
.lc-composer-row .lc-chip,.lc-composer-row .lc-attach,.lc-composer-row .lc-send{min-height:36px;cursor:pointer}
.lc-composer-row .lc-attach{width:36px;height:36px;border:1px solid var(--ui-border,var(--c-border));border-radius:var(--composer-attach-radius,50%);background:var(--ui-surface,var(--c-surface));color:var(--ui-text,var(--c-text));font-size:20px}
.lc-composer-row .lc-send{width:36px;height:36px;border:0;border-radius:8px;background:var(--ui-action,var(--c-accent));color:var(--ui-on-action,#fff)}
.lc-composer-row [data-theme-control]{touch-action:manipulation}
.lc-composer-row [data-theme-control]:hover{outline:2px solid color-mix(in srgb,var(--ui-action,var(--c-accent)) 44%,transparent);outline-offset:2px}
.ui-theme-stage{align-self:start;position:sticky;top:24px;display:flex;min-width:0;flex-direction:column;gap:14px;width:100%;height:var(--ui-theme-stage-height);max-height:var(--ui-theme-stage-height);min-height:420px;padding:20px;box-sizing:border-box;border-radius:16px;background:var(--ui-background,var(--c-surface-2));border:1px solid var(--ui-border,var(--c-border));color:var(--ui-text,var(--c-text))}
.ui-theme-stage-hint{margin:0;color:var(--ui-muted,var(--c-muted));font-size:12px;line-height:1.5}
.ui-theme-stage.is-dark{background:var(--ui-background,#0b1220)}
.ui-theme-preview-viewport{position:relative;min-width:0;width:100%;height:100%;min-height:0;flex:1;overflow:hidden;border:1px solid var(--ui-border,var(--c-border));border-radius:12px;background:var(--ui-background,var(--c-surface-2))}
.ui-theme-iframe{display:block;flex:none;min-height:0;width:1080px;border:0;border-radius:12px;background:var(--ui-background,var(--c-surface-2))}
.ui-theme-stage.is-roomy{--card-type:15px;--card-leading:1.7;--card-pad:12px 16px;--card-thumb:132px}
.ui-theme-viewer-demo{display:flex;justify-content:center;padding:28px 12px;border-radius:16px;background:var(--ui-surface-raised,var(--c-surface))}
@media (max-width:900px){.ui-theme-layout{--ui-theme-stage-height:auto;grid-template-columns:minmax(0,1fr);align-items:start;gap:12px;padding-right:0;padding-left:0}.ui-theme-editor{width:100%;height:auto;max-height:none;box-sizing:border-box}.ui-theme-editor-content{max-height:70vh}.ui-theme-stage{position:relative;top:auto;width:100%;height:auto;max-height:none;min-height:0;padding:12px;box-sizing:border-box}.ui-theme-stage.is-live{height:min(70vh,620px)}.ui-theme-preview-viewport{width:100%;height:min(70vh,760px);min-height:320px;box-sizing:border-box}.ui-theme-stage.is-live .ui-theme-preview-viewport{height:100%;min-height:0;flex:1}.ui-theme-iframe{max-width:none}}
@media (max-width:420px){.ui-theme-banner{margin-right:12px;margin-left:12px}.ui-theme-editor-head{min-height:52px}.ui-theme-editor-toggle{width:40px;height:40px}.ui-theme-stage.is-live{height:60vh;min-height:420px}.ui-theme-preview-viewport{height:60vh;min-height:300px}}
.ui-theme-console :focus-visible{outline:2px solid var(--ui-focus,var(--c-accent));outline-offset:2px}
</style>
