<template>
  <div v-if="open" class="tm" role="dialog" aria-modal="false" aria-label="主题管理" data-sg-no-track @keydown.esc.stop.prevent="cancelDraft(true)">
    <header class="tm-head">
      <div class="tm-title">
        <strong>主题管理</strong>
        <span>{{ modeLabel }} · {{ effectiveName }}</span>
      </div>
      <div class="tm-tabs" role="tablist" aria-label="主题管理分区">
        <button type="button" role="tab" :aria-selected="tab === 'theme'" :class="{ on: tab === 'theme' }" @click="tab = 'theme'">主题与配色</button>
        <button type="button" role="tab" :aria-selected="tab === 'wallpaper'" :class="{ on: tab === 'wallpaper' }" @click="tab = 'wallpaper'">壁纸</button>
      </div>
      <button type="button" class="tm-x" aria-label="关闭主题管理" title="关闭" @click="cancelDraft(true)">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </header>

    <div v-if="tab === 'theme'" class="tm-body">
      <!-- 当前主题信息卡 -->
      <section class="tm-card" aria-label="当前主题">
        <div class="tm-card-main">
          <div class="tm-card-name">
            <strong>{{ draftName }}</strong>
            <span class="tm-badge" :class="{ custom: !isBuiltinDraft }">{{ isBuiltinDraft ? '内置' : '自定义' }}</span>
            <span class="tm-badge muted">{{ modeLabel }}</span>
          </div>
          <p class="tm-card-meta">
            共 {{ tokenCount }} 个界面颜色 · 已覆盖 {{ dirtyCount }} 项<template v-if="!dirtyCount"> · 与默认一致</template>
          </p>
        </div>
        <div class="tm-card-actions">
          <div class="tm-mode" role="group" aria-label="配色模式">
            <button type="button" aria-label="深色" title="深色" :aria-pressed="themeMode === 'dark'" :class="{ on: themeMode === 'dark' }" @click="setMode('dark')"><span class="sg-legacy-label">深色</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14Z"/></svg></button>
            <button type="button" aria-label="浅色" title="浅色" :aria-pressed="themeMode === 'light'" :class="{ on: themeMode === 'light' }" @click="setMode('light')"><span class="sg-legacy-label">浅色</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/></svg></button>
          </div>
          <button v-if="isBuiltinDraft" type="button" class="tm-btn" @click="duplicateTheme">复制为自定义</button>
          <button type="button" class="tm-btn" @click="newBlankTheme">新建</button>
          <button v-if="!isBuiltinDraft" type="button" class="tm-btn danger" @click="removeDraftTheme">删除</button>
        </div>
      </section>

      <!-- 主题库 -->
      <section class="tm-shelf" aria-label="主题库">
        <button v-if="!hasSoftGlass" type="button" class="tm-chip" @click="useSoftGlass">柔和玻璃</button>
        <button
          v-for="doc in themeList"
          :key="doc.id"
          type="button"
          class="tm-chip"
          :class="{ on: doc.id === (isBuiltinDraft ? 'vel-default' : draftThemeId) }"
          @click="switchTheme(doc.id)"
        >{{ doc.name }}</button>
      </section>

      <section class="tm-palette" aria-label="常用颜色">
        <header class="tm-palette-head">
          <h2>{{ isSoftDraft ? '整体色卡' : '常用颜色' }}</h2>
          <button v-if="isSoftDraft" type="button" class="tm-x" aria-label="恢复本模式默认色卡" title="恢复本模式默认色卡（保存后生效）" @click="restoreStockPalette">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2 6.4M4 5v6h6"/></svg>
          </button>
        </header>
        <div class="tm-palette-grid" role="group" aria-label="常用颜色角色">
          <button v-for="swatch in SOFT_GLASS_SWATCHES" :key="swatch.id" type="button"
            class="tm-palette-swatch" :aria-pressed="quickId === swatch.id" :title="`${quickLabelOf(swatch)}：${swatch.usage}`"
            :style="{ '--tm-sample': draftValue(TOKEN_BY_ID[swatch.id]) }" @click="quickId = swatch.id">
            <span class="tm-palette-chip" aria-hidden="true"></span>
            <span>{{ quickLabelOf(swatch) }}</span>
          </button>
        </div>
        <div class="tm-palette-edit">
          <label class="tm-palette-color" :style="{ '--tm-sample': quickValue }" :title="`${quickLabel}取色`">
            <input type="color" :value="quickHex" :aria-label="`${quickLabel}取色`" @input="commitQuickHex($event.target.value)" />
          </label>
          <input class="tm-input tm-palette-hex" :value="quickHex" :aria-label="`${quickLabel} HEX`" spellcheck="false" maxlength="7" @change="commitQuickHex($event.target.value, $event.target)" />
          <label class="tm-palette-alpha" v-if="showQuickAlpha">
            <span>{{ isSoftDraft && quickId === 'float' ? '底色不透明度' : '不透明度' }}</span>
            <input type="range" aria-label="常用色不透明度" :min="quickAlphaRange.min" :max="quickAlphaRange.max" :value="quickPercent" :aria-valuetext="`${quickPercent}%`" @input="commitQuickOpacity($event.target.value)" />
            <output>{{ quickPercent }}%</output>
          </label>
          <small v-else class="tm-palette-use">{{ quickRole.usage }}</small>
        </div>
      </section>

      <button class="tm-advanced" type="button" :aria-expanded="showFineGroups" @click="toggleAdvanced">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h6m4 0h6M4 17h10m4 0h2"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="17" r="2"/></svg>
        <span>细项颜色</span>
        <span class="tm-advanced-count">{{ tokenCount }} 项</span>
        <svg class="tm-advanced-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
      </button>

      <!-- 搜索 -->
      <label class="tm-search">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></svg>
        <input v-model.trim="query" type="search" placeholder="搜索颜色名称或用途，如 调用方式 / 遮罩 / 阴影" aria-label="搜索颜色" />
      </label>

      <p v-if="loadError" class="tm-error" role="alert">{{ loadError }}</p>

      <!-- 细项：按用途折叠；搜索时直接列出匹配项 -->
      <div v-if="showFineGroups" class="tm-groups">
        <section v-for="group in visibleGroups" :key="group.id" class="tm-group">
          <button type="button" class="tm-group-head" :aria-expanded="isGroupOpen(group)" @click="toggleGroup(group)">
            <strong>{{ group.title }}</strong>
            <span class="tm-group-hint">{{ group.hint }}</span>
            <span class="tm-group-count">{{ group.tokens.length }} 项</span>
            <svg class="tm-group-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
          </button>
          <div v-if="isGroupOpen(group)" class="tm-group-body">
          <div
            v-for="token in group.tokens"
            :key="token.id"
            class="tm-row"
            :class="{ changed: isOverridden(token.id), expanded: pickerTokenId === token.id }"
          >
            <button
              type="button"
              class="tm-swatch"
              :class="{ flat: !parseColor(draftValue(token)) }"
              :style="swatchStyle(token)"
              :aria-label="`打开 ${token.name} 取色板`"
              :aria-expanded="pickerTokenId === token.id"
              :title="`取色板 · ${draftValue(token)}`"
              @click="togglePicker(token)"
            ></button>
            <div class="tm-row-copy">
              <strong>{{ token.name }}</strong>
              <small>{{ token.usage }}</small>
            </div>
            <input
              class="tm-input"
              :class="{ invalid: invalidFields[token.id] }"
              :value="draftValue(token)"
              :aria-label="`${token.name} 色值`"
              spellcheck="false"
              @change="commitValue(token, $event.target.value)"
            />
            <button
              type="button"
              class="tm-reset"
              :disabled="!isOverridden(token.id)"
              :title="`恢复 ${token.name}`"
              :aria-label="`恢复 ${token.name}`"
              @click="resetToken(token.id)"
            >↺</button>

            <!-- 取色板：RGB 板 + 通道数值 + 透明度 -->
            <div v-if="pickerTokenId === token.id" class="tm-picker">
              <template v-if="!pickerDisabled(token)">
                <label class="tm-native" :title="`${token.name} RGB 取色板`">
                  <input
                    type="color"
                    :value="hexOf(token)"
                    :aria-label="`${token.name} RGB 取色板`"
                    @input="onPickNative(token, $event.target.value)"
                  />
                  <span class="tm-native-face" :style="{ background: hexOf(token) }"></span>
                  <span class="tm-native-copy">取色板</span>
                </label>
                <label v-for="ch in ['r', 'g', 'b']" :key="ch" class="tm-channel">
                  <span>{{ ch.toUpperCase() }}</span>
                  <input
                    type="number"
                    min="0"
                    max="255"
                    step="1"
                    :value="rgbOf(token)[ch]"
                    @input="onChannel(token, ch, $event.target.value)"
                  />
                </label>
                <label class="tm-alpha" :class="{ off: !alphaEnabled(token) }">
                  <span>A {{ alphaPercent(token) }}%</span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    :disabled="!alphaEnabled(token)"
                    :aria-label="`${token.name} 不透明度`"
                    :aria-valuetext="`${alphaPercent(token)}%`"
                    :value="alphaPercent(token)"
                    @input="onAlpha(token, $event.target.value)"
                  />
                </label>
                <span class="tm-picker-preview" :style="{ background: draftValue(token) }" aria-hidden="true"></span>
                <span class="tm-picker-hex">{{ draftValue(token) }}</span>
              </template>
              <template v-else>
                <span class="tm-picker-note">渐变/阴影是表达式，请在右侧输入框里直接改</span>
              </template>
            </div>
          </div>
          </div>
        </section>
        <p v-if="!visibleGroups.length" class="tm-empty">没有匹配「{{ query }}」的颜色</p>
      </div>
    </div>

    <!-- 壁纸 -->
    <div v-else class="tm-body">
      <div class="tm-wp-grid">
        <button
          v-for="item in wallpapers"
          :key="item.id"
          type="button"
          class="tm-wp"
          :class="{ on: currentWallpaperId === item.id }"
          :aria-pressed="currentWallpaperId === item.id"
          :aria-label="item.name"
          :title="item.name"
          @click="$emit('select-wallpaper', item.id)"
        >
          <span class="tm-wp-thumb" :class="{ 'tm-wp-ribbed': item.frostTone && !item.custom }" :style="thumbStyle(item)"></span>
          <span class="tm-wp-name">{{ item.name }}</span>
          <button
            v-if="isAdmin && item.custom"
            type="button"
            class="tm-wp-del"
            title="删除预设"
            @click.stop="$emit('remove-wallpaper', item.id)"
          >×</button>
        </button>
      </div>
      <div class="tm-actions">
        <button type="button" class="tm-btn" @click="$emit('cycle-wallpaper')">下一张</button>
        <button type="button" class="tm-btn" @click="$emit('reset-wallpaper')">默认</button>
        <span class="tm-hint">选择壁纸后立即生效</span>
      </div>
      <div v-if="isAdmin" class="tm-admin">
        <strong class="tm-admin-title">管理员 · 添加壁纸预设</strong>
        <input v-model="wpName" class="tm-input wide" placeholder="名称（可选）" maxlength="24" />
        <input v-model="wpUrl" class="tm-input wide" placeholder="图片 URL，如 /bj.png 或 https://..." />
        <div class="tm-admin-row">
          <label class="tm-file">
            本地上传
            <input type="file" accept="image/*" @change="onWallpaperFile" />
          </label>
          <button type="button" class="tm-btn primary" :disabled="!wpUrl" @click="submitWallpaper">保存预设</button>
        </div>
        <p class="tm-hint">保存在本机；自定义图建议小于 1.5MB</p>
      </div>
    </div>

    <footer v-if="tab === 'theme'" class="tm-foot">
      <div class="tm-foot-left">
        <label class="tm-file">
          导入
          <input type="file" accept=".json,application/json" @change="onImportFile" />
        </label>
        <button type="button" class="tm-btn" @click="exportCurrent">导出</button>
        <button type="button" class="tm-btn" @click="resetAll">全部恢复默认</button>
      </div>
      <div class="tm-foot-right">
        <button type="button" class="tm-btn" @click="cancelDraft">取消</button>
        <button type="button" class="tm-btn primary" :disabled="!canSave" @click="saveDraft">保存并应用</button>
      </div>
    </footer>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { currentTheme, toggleTheme as toggleThemeManager } from '../utils/themeManager.js'
import { THEME_TOKENS, TOKEN_BY_ID, BUILTIN_THEME_ID } from '../utils/themeRegistry.js'
import {
  isModeOverridden,
  quickRoleLabel,
  quickRoleTargets,
  removeModeOverride,
  searchThemeGroups,
} from '../utils/themePanel.js'
import { normalizeTokenValue, ThemeError } from '../utils/customTheme.js'
import stockPalette from '../styles/themes/soft-glass/soft-glass.theme.json'
import { GLASS_ALPHA_RANGE, SOFT_GLASS_SWATCHES, isSoftGlassTheme } from '../styles/themes/soft-glass/soft-glass-palette.js'
import { installSoftGlassPreset } from '../styles/themes/soft-glass/soft-glass-preset.js'
import { formatColor, parseColor, toHex } from '../utils/colorUtils.js'
import {
  activeTheme,
  activeThemeId,
  createCustomTheme,
  customThemes,
  deleteCustomTheme,
  duplicateActiveTheme,
  exportThemeDocument,
  importThemeDocument,
  paintTheme,
  resetAllThemes,
  setActiveTheme,
  themeList,
  updateCustomTheme,
} from '../utils/themeStore.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  wallpapers: { type: Array, default: () => [] },
  currentWallpaperId: { type: String, default: 'default' },
  isAdmin: { type: Boolean, default: false },
})

const emit = defineEmits([
  'close',
  'select-wallpaper',
  'cycle-wallpaper',
  'reset-wallpaper',
  'add-wallpaper',
  'remove-wallpaper',
])

const tab = ref('theme')
const query = ref('')
const loadError = ref('')
const invalidFields = reactive({})
const wpName = ref('')
const wpUrl = ref('')

// 草稿：id 为空表示「还没保存的新主题」
const draftThemeId = ref('')
const draftName = ref('')
const draftOverrides = ref({})

const themeMode = computed(() => currentTheme.value)
const modeLabel = computed(() => (themeMode.value === 'light' ? '浅色' : '深色'))
const tokenCount = computed(() => THEME_TOKENS.length)

const isBuiltinDraft = computed(() => !draftThemeId.value)

const effectiveName = computed(() => draftName.value || activeTheme.value?.name || 'Vel 默认')
const isSoftDraft = computed(() => isSoftGlassTheme({ id: draftThemeId.value, name: draftName.value }))
const hasSoftGlass = computed(() => customThemes.value.some(isSoftGlassTheme))
const advanced = ref(false)
const quickId = ref('float')
const quickRole = computed(() => SOFT_GLASS_SWATCHES.find(swatch => swatch.id === quickId.value))
const quickLabel = computed(() => quickLabelOf(quickRole.value))
const quickValue = computed(() => draftValue(TOKEN_BY_ID[quickId.value]))
const quickRgb = computed(() => parseColor(quickValue.value) || parseColor(stockPalette.overrides[quickId.value][themeMode.value]))
const quickHex = computed(() => toHex(quickRgb.value))
const quickPercent = computed(() => Math.round(quickRgb.value.a * 100))
const quickAlphaRange = computed(() => (
  isSoftDraft.value && quickId.value === 'float' ? GLASS_ALPHA_RANGE : { min: 0, max: 100 }
))
const showQuickAlpha = computed(() => quickId.value === 'float' || quickRgb.value.a < 0.999)
let opener = null

function quickLabelOf(swatch) {
  return quickRoleLabel(swatch, isSoftDraft.value)
}

function updateQuickColors(rgb) {
  const tokenValue = formatColor(rgb)
  const next = { ...draftOverrides.value }
  const targets = quickRoleTargets(quickRole.value, id => draftValue(TOKEN_BY_ID[id]))
  for (const id of targets) {
    next[id] = { ...next[id], [themeMode.value]: tokenValue }
    delete invalidFields[id]
  }
  draftOverrides.value = next
  loadError.value = ''
  previewDraft()
}

function commitQuickHex(raw, input) {
  const color = parseColor(String(raw).trim())
  if (!color || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(String(raw).trim())) {
    if (input) input.value = quickHex.value
    loadError.value = '请输入有效的 HEX 色值，如 #3058D4。'
    return
  }
  updateQuickColors({ ...color, a: quickRgb.value.a })
}

function commitQuickOpacity(raw) {
  const { min, max } = quickAlphaRange.value
  const percent = Math.min(max, Math.max(min, Number(raw)))
  if (Number.isFinite(percent)) updateQuickColors({ ...quickRgb.value, a: percent / 100 })
}

function restoreStockPalette() {
  const next = { ...draftOverrides.value }
  for (const [id, colors] of Object.entries(stockPalette.overrides)) {
    next[id] = { ...next[id], [themeMode.value]: colors[themeMode.value] }
    delete invalidFields[id]
  }
  draftOverrides.value = next
  loadError.value = ''
  previewDraft()
}

function useSoftGlass() {
  try {
    const doc = installSoftGlassPreset()
    setDraftFromTheme(doc.id)
  } catch (error) {
    loadError.value = error.message
  }
}

const dirtyCount = computed(() => {
  let n = 0
  for (const entry of Object.values(draftOverrides.value)) {
    if (entry && (entry.dark || entry.light)) n += 1
  }
  return n
})

const canSave = computed(() => dirtyCount.value > 0 || (!isBuiltinDraft.value && Boolean(draftThemeId.value)))

const showFineGroups = computed(() => advanced.value || Boolean(query.value))
const visibleGroups = computed(() => searchThemeGroups(query.value))
const expandedGroups = reactive({})
const closedSearchGroups = reactive({})

function isGroupOpen(group) {
  return query.value ? !closedSearchGroups[group.id] : Boolean(expandedGroups[group.id])
}

function toggleGroup(group) {
  if (query.value) closedSearchGroups[group.id] = !closedSearchGroups[group.id]
  else expandedGroups[group.id] = !expandedGroups[group.id]
}

function toggleAdvanced() {
  if (advanced.value || query.value) {
    advanced.value = false
    query.value = ''
  } else {
    advanced.value = true
  }
}

function resetFineView() {
  query.value = ''
  advanced.value = false
  pickerTokenId.value = ''
  for (const key of Object.keys(expandedGroups)) delete expandedGroups[key]
  for (const key of Object.keys(closedSearchGroups)) delete closedSearchGroups[key]
}

function isOverridden(tokenId) {
  return isModeOverridden(draftOverrides.value, tokenId, themeMode.value)
}

function fallbackValue(token) {
  if (typeof document !== 'undefined') {
    const measured = getComputedStyle(document.documentElement).getPropertyValue(token.var).trim()
    if (measured) return measured
  }
  return token[themeMode.value] || token.dark
}

function draftValue(token) {
  return draftOverrides.value[token.id]?.[themeMode.value] || fallbackValue(token)
}

function swatchStyle(token) {
  const value = draftValue(token)
  if (token.kind === 'gradient') return { backgroundImage: value }
  if (token.kind === 'shadow' || value === 'none') return { backgroundImage: 'repeating-linear-gradient(45deg, var(--wb-divider) 0 4px, transparent 4px 8px)' }
  return { background: value }
}

/* ── 取色板（RGB 板 + 通道 + 透明度）────────────────────────────────────── */
const pickerTokenId = ref('')

function pickerDisabled(token) {
  return token.kind === 'gradient' || token.kind === 'shadow' || !parseColor(draftValue(token))
}

function rgbOf(token) {
  return parseColor(draftValue(token)) || { r: 0, g: 0, b: 0, a: 1 }
}

function hexOf(token) {
  return toHex(rgbOf(token))
}

function alphaPercent(token) {
  return Math.round(rgbOf(token).a * 100)
}

function alphaEnabled(token) {
  if (token.kind === 'alpha') return true
  return rgbOf(token).a < 0.999
}

function togglePicker(token) {
  pickerTokenId.value = pickerTokenId.value === token.id ? '' : token.id
}

function applyRgb(token, patch) {
  const base = rgbOf(token)
  const next = { ...base, ...patch }
  const keepAlpha = token.kind === 'alpha' || next.a < 0.999
  commitValue(token, formatColor(next, { keepAlpha }))
}

function onPickNative(token, hex) {
  const parsed = parseColor(hex)
  if (!parsed) return
  applyRgb(token, { r: parsed.r, g: parsed.g, b: parsed.b })
}

function onChannel(token, channel, raw) {
  const value = Math.min(255, Math.max(0, Math.round(Number(raw) || 0)))
  applyRgb(token, { [channel]: value })
}

function onAlpha(token, raw) {
  const percent = Math.min(100, Math.max(0, Number(raw) || 0))
  applyRgb(token, { a: percent / 100 })
}

function buildDraftDocument() {
  return {
    schemaVersion: 1,
    id: draftThemeId.value || 'draft',
    name: draftName.value || '我的主题',
    base: BUILTIN_THEME_ID,
    overrides: draftOverrides.value,
    wallpaper: null,
  }
}

function previewDraft() {
  paintTheme(dirtyCount.value ? buildDraftDocument() : null)
}

function setDraftFromTheme(id) {
  const doc = themeList.value.find(item => item.id === id)
  draftThemeId.value = doc && doc.id !== BUILTIN_THEME_ID ? doc.id : ''
  draftName.value = doc && doc.id !== BUILTIN_THEME_ID ? doc.name : '我的主题'
  draftOverrides.value = doc && doc.id !== BUILTIN_THEME_ID
    ? JSON.parse(JSON.stringify(doc.overrides || {}))
    : {}
  for (const key of Object.keys(invalidFields)) delete invalidFields[key]
  resetFineView()
  loadError.value = ''
  previewDraft()
}

watch(() => props.open, open => {
  if (open) {
    opener = document.activeElement
    setDraftFromTheme(activeThemeId.value)
  } else {
    paintTheme(activeTheme.value || null)
  }
})

watch(activeThemeId, id => {
  if (props.open && id !== draftThemeId.value) setDraftFromTheme(id)
})

watch(query, () => {
  pickerTokenId.value = ''
  for (const key of Object.keys(closedSearchGroups)) delete closedSearchGroups[key]
})

function setMode(mode) {
  if (currentTheme.value === mode) return
  toggleThemeManager()
}

function commitValue(token, raw) {
  const value = String(raw || '').trim()
  const current = draftOverrides.value[token.id] || {}
  if (!value) {
    resetToken(token.id)
    return
  }
  try {
    const normalized = normalizeTokenValue(token.kind, value, token.id)
    const property = { gradient: 'background-image', shadow: 'box-shadow' }[token.kind] || 'color'
    if (!CSS.supports(property, normalized)) throw new ThemeError('浏览器无法识别该色值')
    const next = { ...current, [themeMode.value]: normalized }
    draftOverrides.value = { ...draftOverrides.value, [token.id]: next }
    delete invalidFields[token.id]
    loadError.value = ''
    previewDraft()
  } catch (error) {
    invalidFields[token.id] = true
    loadError.value = error.message
  }
}

function resetToken(tokenId) {
  draftOverrides.value = removeModeOverride(draftOverrides.value, tokenId, themeMode.value)
  delete invalidFields[tokenId]
  previewDraft()
}

function switchTheme(id) {
  if (id === (draftThemeId.value || BUILTIN_THEME_ID)) return
  setActiveTheme(id)
  setDraftFromTheme(id)
}

function duplicateTheme() {
  const doc = duplicateActiveTheme(`${effectiveName.value} 副本`)
  if (doc) {
    setDraftFromTheme(doc.id)
    toast(`已复制为自定义主题「${doc.name}」`)
  }
}

function newBlankTheme() {
  draftThemeId.value = ''
  draftName.value = `我的主题 ${customThemes.value.length + 1}`
  draftOverrides.value = {}
  resetFineView()
  previewDraft()
}

function removeDraftTheme() {
  if (isBuiltinDraft.value) return
  deleteCustomTheme(draftThemeId.value)
  setDraftFromTheme(BUILTIN_THEME_ID)
  toast('主题已删除，已回到默认')
}

function cancelDraft(restoreFocus = false) {
  paintTheme(activeTheme.value || null)
  emit('close')
  if (restoreFocus === true) nextTick(() => opener?.focus({ preventScroll: true }))
}

function saveDraft() {
  try {
    if (isBuiltinDraft.value) {
      const doc = createCustomTheme({ name: draftName.value || '我的主题', overrides: draftOverrides.value })
      if (!doc) throw new ThemeError('主题保存失败：本机存储写入失败')
      setActiveTheme(doc.id)
      setDraftFromTheme(doc.id)
      toast(`已保存并应用「${doc.name}」`)
      return
    }
    const doc = updateCustomTheme(draftThemeId.value, { name: draftName.value, overrides: draftOverrides.value })
    setActiveTheme(doc.id)
    paintTheme(doc)
    toast(`已保存并应用「${doc.name}」`)
  } catch (error) {
    loadError.value = error?.message || '保存失败'
  }
}

function resetAll() {
  if (!window.confirm('恢复 Vel 默认会清除本机的全部自定义主题。继续吗？')) return
  resetAllThemes()
  setDraftFromTheme(BUILTIN_THEME_ID)
  toast('已清除自定义主题并恢复 Vel 默认')
}

function onImportFile(event) {
  const file = event?.target?.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const doc = importThemeDocument(String(reader.result || ''))
      setActiveTheme(doc.id)
      setDraftFromTheme(doc.id)
      toast(`已导入「${doc.name}」`)
    } catch (error) {
      loadError.value = error?.message || '导入失败'
    } finally {
      event.target.value = ''
    }
  }
  reader.readAsText(file)
}

function exportCurrent() {
  try {
    const json = exportThemeDocument(draftThemeId.value || activeThemeId.value)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${(draftName.value || 'theme').replace(/[\\/:*?"<>|]/g, '_')}.theme.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    toast('已导出主题 JSON')
  } catch (error) {
    loadError.value = error?.message || '导出失败'
  }
}

function thumbStyle(item) {
  const src = String(item?.src || '').trim()
  if (!src) return { background: 'var(--desk-base, var(--wb-shell-bg, #1a1b1e))' }
  return { backgroundImage: `url("${src.replace(/"/g, '')}")` }
}

function onWallpaperFile(event) {
  const file = event?.target?.files?.[0]
  if (!file) return
  if (file.size > 1_800_000) {
    loadError.value = '图片太大，请压缩到约 1.5MB 以内'
    event.target.value = ''
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    wpUrl.value = String(reader.result || '')
    if (!wpName.value) wpName.value = String(file.name || '').replace(/\.[^.]+$/, '').slice(0, 24)
  }
  reader.readAsDataURL(file)
  event.target.value = ''
}

function submitWallpaper() {
  if (!wpUrl.value) return
  emit('add-wallpaper', { name: wpName.value, src: wpUrl.value })
  wpName.value = ''
  wpUrl.value = ''
}

function toast(message) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('app-toast', { detail: { message, type: 'success' } }))
}
</script>

<style scoped>
.tm {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  z-index: 130;
  width: min(720px, calc(100vw - 40px));
  max-height: min(760px, calc(100vh - 120px));
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  border: 1px solid var(--wb-float-border, var(--ui-border, rgba(255, 255, 255, .14)));
  background: var(--wb-float-bg, var(--ui-surface-raised, #181c1e));
  color: var(--ui-text, #f4f6fa);
  box-shadow: var(--wb-float-shadow, 0 24px 60px rgba(0, 0, 0, .42));
  -webkit-backdrop-filter: blur(24px) saturate(125%);
  backdrop-filter: blur(24px) saturate(125%);
  overflow: hidden;
  font-family: inherit;
}

.tm-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 12px 12px 16px;
  border-bottom: 1px solid var(--wb-divider, rgba(255, 255, 255, .08));
}

.tm-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.tm-title strong { font-size: 13px; font-weight: 700; letter-spacing: .2px; }
.tm-title span { font-size: 11px; color: var(--ui-muted, #b6c0cf); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.tm-tabs { display: flex; gap: 4px; padding: 3px; border-radius: 999px; background: var(--wb-hover, rgba(255, 255, 255, .06)); }
.tm-tabs button {
  height: 26px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent;
  color: var(--ui-muted, #b6c0cf); font-size: 11px; font-weight: 650; cursor: pointer;
}
.tm-tabs button.on { background: var(--ui-surface, #222428); color: var(--ui-text, #f4f6fa); box-shadow: 0 1px 4px rgba(0, 0, 0, .28); }

.tm-x {
  display: grid; place-items: center; width: 26px; height: 26px; flex: none;
  border: 0; border-radius: 50%; background: transparent; color: var(--ui-muted, #b6c0cf); cursor: pointer;
}
.tm-x:hover { background: var(--wb-hover, rgba(255, 255, 255, .1)); color: var(--ui-text, #f4f6fa); }

.tm-body { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px 14px; overflow-y: auto; min-height: 0; }

.tm-card {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 12px 14px; border-radius: 12px;
  border: 1px solid var(--wb-border-strong, var(--ui-border, rgba(255, 255, 255, .16)));
  background: var(--ui-surface, #222428);
}
.tm-card-main { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.tm-card-name { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.tm-badge { padding: 1px 7px; border-radius: 999px; font-size: 10px; font-weight: 700; background: var(--wb-selected, rgba(29, 78, 216, .28)); color: var(--ui-action, #1d4ed8); }
.tm-badge.muted { background: var(--wb-hover, rgba(255, 255, 255, .08)); color: var(--ui-muted, #b6c0cf); }
.tm-card-meta { margin: 0; font-size: 11px; color: var(--ui-muted, #b6c0cf); }
.tm-card-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.tm-mode { display: flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--wb-hover, rgba(255, 255, 255, .06)); }
.tm-mode button { height: 24px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--ui-muted, #b6c0cf); font-size: 11px; cursor: pointer; }
.tm-mode button.on { background: var(--ui-action, #1d4ed8); color: var(--ui-on-action, #fff); }

.tm-btn {
  height: 26px; padding: 0 11px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--wb-border-strong, var(--ui-border, rgba(255, 255, 255, .16)));
  background: transparent; color: var(--ui-text, #f4f6fa); font-size: 11px; font-weight: 650;
}
.tm-btn:hover:not(:disabled) { border-color: var(--ui-action, #1d4ed8); background: var(--wb-hover, rgba(255, 255, 255, .08)); }
.tm-btn:disabled { opacity: .45; cursor: not-allowed; }
.tm-btn.primary { background: var(--ui-action, #1d4ed8); border-color: var(--ui-action, #1d4ed8); color: var(--ui-on-action, #fff); }
.tm-btn.danger { color: var(--ui-danger, #fda29b); border-color: color-mix(in srgb, var(--ui-danger, #fda29b) 45%, transparent); }

.tm-shelf { display: flex; flex-wrap: wrap; gap: 6px; }
.tm-chip {
  height: 26px; padding: 0 11px; border-radius: 999px; cursor: pointer; font-size: 11px;
  border: 1px solid var(--wb-border-strong, var(--ui-border, rgba(255, 255, 255, .16)));
  background: transparent; color: var(--ui-muted, #b6c0cf);
}
.tm-chip:hover { color: var(--ui-text, #f4f6fa); border-color: var(--ui-action, #1d4ed8); }
.tm-chip.on { background: var(--wb-selected, rgba(29, 78, 216, .28)); color: var(--ui-text, #f4f6fa); border-color: var(--ui-action, #1d4ed8); }

.tm-search { display: flex; align-items: center; gap: 7px; height: 30px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--wb-border-strong, var(--ui-border, rgba(255, 255, 255, .16))); background: var(--ui-surface-sunken, #1c1e21); color: var(--ui-muted, #b6c0cf); }
.tm-search input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ui-text, #f4f6fa); font-size: 11px; outline: none; }

.tm-error { margin: 0; padding: 7px 10px; border-radius: 8px; font-size: 11px; line-height: 1.5; color: var(--ui-danger, #fda29b); background: color-mix(in srgb, var(--ui-danger, #fda29b) 12%, transparent); }

.tm-groups { display: flex; flex-direction: column; gap: 12px; }
.tm-group { display: flex; flex-direction: column; gap: 4px; }
.tm-group-head {
  display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px;
  padding: 5px 10px; border-radius: 10px; cursor: pointer; text-align: left;
  border: 1px solid var(--wb-border-strong, var(--ui-border, rgba(255, 255, 255, .16)));
  background: var(--ui-surface, #222428); color: var(--ui-text, #f4f6fa); font: inherit;
}
.tm-group-head:hover { background: var(--wb-hover, rgba(255, 255, 255, .05)); }
.tm-group-head strong { flex: none; font-size: 12px; font-weight: 700; }
.tm-group-hint { flex: 1; min-width: 0; font-size: 10px; color: var(--ui-subtle, #a6b2c3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tm-group-count { flex: none; font-size: 10px; color: var(--ui-muted, #b6c0cf); font-variant-numeric: tabular-nums; }
.tm-group-chevron { flex: none; color: var(--ui-muted, #b6c0cf); transition: transform .14s ease; }
.tm-group-head[aria-expanded="true"] .tm-group-chevron { transform: rotate(180deg); }
.tm-group-body { display: flex; flex-direction: column; gap: 4px; }

.tm-row {
  display: grid; grid-template-columns: 26px minmax(0, 1fr) 168px 24px; align-items: center; gap: 8px;
  padding: 6px 8px; border-radius: 9px; border: 1px solid transparent;
}
.tm-row:hover { background: var(--wb-hover, rgba(255, 255, 255, .05)); }
.tm-row.changed { border-color: color-mix(in srgb, var(--ui-action, #1d4ed8) 45%, transparent); background: var(--wb-selected, rgba(29, 78, 216, .16)); }
.tm-row.expanded { background: var(--ui-surface-sunken, #1c1e21); border-color: var(--wb-border-strong, rgba(255, 255, 255, .18)); }

.tm-swatch {
  width: 26px; height: 26px; padding: 0; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--wb-border-strong, rgba(255, 255, 255, .18));
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .18); background-size: cover;
  transition: box-shadow .14s ease, transform .12s ease;
}
.tm-swatch:hover { box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-action, #1d4ed8) 55%, transparent); }
.tm-swatch:active { transform: scale(.94); }
.tm-swatch.flat { background-image: repeating-linear-gradient(45deg, var(--wb-divider) 0 4px, transparent 4px 8px); }

/* 取色板：整行展开，RGB 板 + 通道 + 透明度 */
.tm-picker {
  grid-column: 1 / -1; display: flex; align-items: center; gap: 7px; flex-wrap: wrap;
  margin: 2px 0 2px; padding: 7px 8px; border-radius: 9px;
  border: 1px solid var(--wb-divider, rgba(255, 255, 255, .08));
  background: color-mix(in srgb, var(--ui-surface, #222428) 70%, transparent);
}

.tm-native {
  position: relative; display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px;
  border-radius: 7px; border: 1px solid var(--wb-border-strong, rgba(255, 255, 255, .18));
  background: var(--ui-surface, #222428); font-size: 10.5px; font-weight: 650; color: var(--ui-text, #f4f6fa);
  cursor: pointer; overflow: hidden;
}
.tm-native:hover { border-color: var(--ui-action, #1d4ed8); }
.tm-native input[type="color"] { position: absolute; inset: 0; opacity: 0; cursor: pointer; border: 0; padding: 0; }
.tm-native-face { width: 16px; height: 16px; border-radius: 4px; border: 1px solid rgba(0, 0, 0, .35); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .2); }
.tm-native-copy { white-space: nowrap; }

.tm-channel { display: flex; flex-direction: column; gap: 1px; width: 46px; }
.tm-channel span { font-size: 8.5px; font-weight: 800; letter-spacing: .06em; color: var(--ui-subtle, #a6b2c3); }
.tm-channel input {
  width: 100%; height: 24px; padding: 0 5px; border-radius: 6px; font-size: 10.5px; font-variant-numeric: tabular-nums;
  border: 1px solid var(--wb-border-strong, rgba(255, 255, 255, .18));
  background: var(--ui-surface, #222428); color: var(--ui-text, #f4f6fa); outline: none;
}
.tm-channel input:focus { border-color: var(--ui-action, #1d4ed8); }

.tm-alpha { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 130px; }
.tm-alpha span { font-size: 9px; font-weight: 700; color: var(--ui-subtle, #a6b2c3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.tm-alpha input { flex: 1; min-width: 60px; accent-color: var(--ui-action, #1d4ed8); }
.tm-alpha.off { opacity: .45; }
.tm-alpha.off input { cursor: not-allowed; }

.tm-picker-preview { width: 22px; height: 22px; border-radius: 6px; border: 1px solid var(--wb-border-strong, rgba(255, 255, 255, .18)); }
.tm-picker-hex { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; color: var(--ui-muted, #b6c0cf); }
.tm-picker-note { font-size: 10.5px; color: var(--ui-subtle, #a6b2c3); }
.tm-row-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.tm-row-copy strong { font-size: 11.5px; font-weight: 650; }
.tm-row-copy small { font-size: 10px; color: var(--ui-subtle, #a6b2c3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.tm-input {
  width: 100%; height: 26px; padding: 0 8px; border-radius: 7px; font-size: 10.5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  border: 1px solid var(--wb-border-strong, var(--ui-border, rgba(255, 255, 255, .16)));
  background: var(--ui-surface-sunken, #1c1e21); color: var(--ui-text, #f4f6fa); outline: none;
}
.tm-input:focus { border-color: var(--ui-action, #1d4ed8); }
.tm-input.invalid { border-color: var(--ui-danger, #fda29b); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-danger, #fda29b) 22%, transparent); }
.tm-input.wide { width: 100%; height: 30px; font-family: inherit; font-size: 11px; }

.tm-reset { width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--ui-muted, #b6c0cf); font-size: 13px; cursor: pointer; }
.tm-reset:hover:not(:disabled) { background: var(--wb-hover, rgba(255, 255, 255, .1)); color: var(--ui-text, #f4f6fa); }
.tm-reset:disabled { opacity: .3; cursor: default; }

.tm-empty { margin: 8px 0; font-size: 11px; color: var(--ui-subtle, #a6b2c3); text-align: center; }

.tm-wp-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 10px; }
.tm-wp { position: relative; display: flex; flex-direction: column; gap: 5px; padding: 0; border: 0; background: transparent; cursor: pointer; text-align: left; color: var(--ui-muted, #b6c0cf); }
.tm-wp-thumb { display: block; width: 100%; aspect-ratio: 16 / 10; border-radius: 10px; border: 1px solid var(--wb-border-strong, rgba(255, 255, 255, .16)); background-size: cover; background-position: center; }
/* 4K 原图缩至一格时竖纹不足一个像素，预览补一层等距细纹。 */
.tm-wp-ribbed { position: relative; }
.tm-wp-ribbed::after { content: ''; position: absolute; inset: 0; border-radius: inherit; background: repeating-linear-gradient(90deg, #fff2, #0001 2px, transparent 4px); }
.tm-wp.on .tm-wp-thumb { border-color: var(--ui-action, #1d4ed8); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-action, #1d4ed8) 40%, transparent); }
.tm-wp-name { font-size: 12px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tm-wp.on .tm-wp-name { color: var(--ui-text, #f4f6fa); font-weight: 650; }
.tm-wp-del { position: absolute; top: 3px; right: 3px; width: 18px; height: 18px; border: 0; border-radius: 50%; background: rgba(0, 0, 0, .6); color: #fff; font-size: 12px; line-height: 18px; cursor: pointer; }

.tm-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.tm-admin { display: flex; flex-direction: column; gap: 7px; padding-top: 10px; border-top: 1px solid var(--wb-divider, rgba(255, 255, 255, .08)); }
.tm-admin-title { font-size: 11px; font-weight: 700; }
.tm-admin-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tm-hint { margin: 0; font-size: 10px; color: var(--ui-subtle, #a6b2c3); }

.tm-file {
  position: relative; overflow: hidden; display: inline-flex; align-items: center; height: 26px; padding: 0 11px;
  border-radius: 8px; border: 1px solid var(--wb-border-strong, var(--ui-border, rgba(255, 255, 255, .16)));
  color: var(--ui-text, #f4f6fa); font-size: 11px; font-weight: 650; cursor: pointer;
}
.tm-file:hover { border-color: var(--ui-action, #1d4ed8); }
.tm-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }

.tm-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 16px; border-top: 1px solid var(--wb-divider, rgba(255, 255, 255, .08));
  background: color-mix(in srgb, var(--ui-surface, #222428) 60%, transparent);
}
.tm-foot-left, .tm-foot-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.tm :focus-visible { outline: 2px solid var(--ui-focus, #8ab4ff); outline-offset: 2px; }

@media (max-width: 900px) {
  .tm { width: calc(100vw - 24px); max-height: calc(100vh - 90px); }
  .tm-row { grid-template-columns: 24px minmax(0, 1fr) 24px; grid-template-areas: 'sw copy reset' 'input input input'; row-gap: 4px; }
  .tm-swatch { grid-area: sw; }
  .tm-row-copy { grid-area: copy; }
  .tm-input { grid-area: input; }
  .tm-reset { grid-area: reset; }
  .tm-picker { grid-column: 1 / -1; }
  .tm-alpha { flex: 1 1 100%; }
}
/* 柔和玻璃的色卡：不叠第二层模糊，留稳定深浅底供比较。 */
.tm-palette {
  padding: var(--sg-s4, 14px); border-radius: var(--sg-radius-card, 14px); background: var(--ui-surface);
  box-shadow: inset 0 0 0 1px var(--ui-border);
  display: grid; gap: var(--sg-s3, 10px);
}
.tm-palette-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tm-palette-head h2 { margin: 0; font-size: 14px; font-weight: 670; }
.tm-palette-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--sg-s2, 8px); }
.tm-palette-swatch {
  min-width: 0; display: grid; gap: 8px; padding: 4px 4px 8px; border: 0;
  border-radius: var(--sg-radius-inset, 10px); background: transparent; text-align: center;
  color: var(--ui-muted); font: inherit; font-size: 12px; cursor: pointer;
}
.tm-palette-swatch[aria-pressed="true"] {
  color: var(--ui-text); box-shadow: inset 0 0 0 1px var(--ui-focus); background: var(--wb-selected);
}
.tm-palette-chip, .tm-palette-color {
  min-height: 48px; display: block; position: relative; overflow: hidden; border-radius: 12px;
  background: linear-gradient(135deg, var(--ui-text) 50%, var(--ui-surface-sunken) 50%);
  isolation: isolate;
}
.tm-palette-chip::before, .tm-palette-color::before {
  content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;
  background: var(--tm-sample); box-shadow: inset 0 0 0 1px var(--ui-border); border-radius: inherit;
}
.tm-palette-edit {
  min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 0;
  border-top: 1px solid var(--wb-divider); padding-top: 12px;
}
.tm-palette-color { width: 40px; min-height: 36px; cursor: pointer; }
.tm-palette-color input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; padding: 0; border: 0; }
.tm-palette-color:focus-within { outline: 2px solid var(--ui-focus); outline-offset: 2px; }
.tm-input.tm-palette-hex { width: 100px; }
.tm-palette-alpha { display: flex; align-items: center; gap: 8px; flex: 1 0 min(100%, 220px); padding-left: 8px; font-size: 11px; color: var(--ui-muted); }
.tm-palette-alpha input { flex: 1; min-width: 40px; min-height: 28px; accent-color: var(--ui-action); }
.tm-palette-alpha output { min-width: 34px; text-align: right; font-variant-numeric: tabular-nums; color: var(--ui-text); }
.tm-palette-use { color: var(--ui-muted); font-size: 11px; padding-left: 8px; }
.tm-advanced {
  display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 12px;
  border: 1px solid var(--ui-border); border-radius: var(--sg-radius-pill, 999px); background: transparent;
  color: var(--ui-muted); font: inherit; font-size: 12px; cursor: pointer;
}
.tm-advanced:hover { background: var(--wb-hover); color: var(--ui-text); }
.tm-advanced-count { margin-left: auto; font-size: 10px; color: var(--ui-subtle); font-variant-numeric: tabular-nums; }
.tm-advanced-chevron { margin-left: 2px; }
.tm-advanced[aria-expanded="true"] .tm-advanced-chevron { transform: rotate(180deg); }

html[data-sg-theme="soft-glass"] .tm {
  top: calc(100% + var(--sg-gutter)); right: 0; width: min(584px, calc(100vw - 2 * var(--sg-gutter)));
  max-height: calc(100dvh - var(--sg-stage-top) - var(--sg-gutter));
  border-radius: var(--sg-radius-sheet);
  animation: sg-rise var(--sg-t-enter) var(--sg-ease);
  transform-origin: 100% 0;
}
html[data-sg-theme="soft-glass"] .tm-head { padding: var(--sg-s4) var(--sg-s6); gap: var(--sg-s2); }
html[data-sg-theme="soft-glass"] .tm-title strong { font-size: 16px; }
html[data-sg-theme="soft-glass"] .tm-title span { font-size: 12px; }
html[data-sg-theme="soft-glass"] .tm-body { padding: var(--sg-s4) var(--sg-s6); gap: var(--sg-s3); overscroll-behavior: contain; }
html[data-sg-theme="soft-glass"] .tm-shelf { order: -1; gap: var(--sg-s2); }
html[data-sg-theme="soft-glass"] .tm-card { border: 0; padding: 0; background: none; }
html[data-sg-theme="soft-glass"] .tm-card-main { display: none; }
html[data-sg-theme="soft-glass"] .tm-card-actions { width: 100%; gap: var(--sg-s2); }
html[data-sg-theme="soft-glass"] .tm-mode { margin-right: auto; }
html[data-sg-theme="soft-glass"] :is(.tm-mode, .tm-mode button, .tm-chip, .tm-btn, .tm-file, .tm-search) { border-radius: var(--sg-radius-pill); }
html[data-sg-theme="soft-glass"] :is(.tm-chip, .tm-btn, .tm-file, .tm-mode button, .tm-tabs button) { min-height: 32px; padding-inline: var(--sg-s3); }
html[data-sg-theme="soft-glass"] .tm-mode button.on { background: var(--ui-surface-raised); color: var(--ui-text); }
html[data-sg-theme="soft-glass"] :is(.tm-reset, .tm-x) { width: 32px; height: 32px; border-radius: 50%; }
html[data-sg-theme="soft-glass"] :is(.tm-row, .tm-picker, .tm-wp-thumb, .tm-input) { border-radius: var(--sg-radius-inset); }
html[data-sg-theme="soft-glass"] .tm-group-head { border-radius: var(--sg-radius-pill); }
html[data-sg-theme="soft-glass"] .tm-row.changed:not(.expanded) { border-color: transparent; background: none; }
html[data-sg-theme="soft-glass"] .tm-row { grid-template-columns: 28px minmax(0, 1fr) 152px 32px; }
html[data-sg-theme="soft-glass"] .tm-input { height: 36px; }
html[data-sg-theme="soft-glass"] .tm-foot { padding: var(--sg-s3) var(--sg-s6); gap: var(--sg-s2); background: none; }
html[data-sg-theme="soft-glass"] :is(.tm-foot-left, .tm-foot-right) { gap: var(--sg-s2); }
html[data-sg-theme="soft-glass"] .tm .tm-btn.primary:hover:not(:disabled) { background: var(--wb-action-hover); }
@media (max-width: 760px) {
  .tm-palette-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  html[data-sg-theme="soft-glass"] .tm-row { grid-template-columns: 28px minmax(0, 1fr) 32px; }
  html[data-sg-theme="soft-glass"] :is(.tm-body, .tm-head, .tm-foot) { padding-inline: var(--sg-s4); }
}
</style>
