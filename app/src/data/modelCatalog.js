/* ══════════════════════════════════════════════════════════════════════════
   模型表（类别对照）
   ──────────────────────────────────────────────────────────────────────────
   用途：供应商管理里「模型类别」的判定依据 —— 选中「图像生成」时，只列图像类
   模型；同理文本 / 多模态 / 视频。这张表只做参考与筛选，不改动已有连接配置。

   字段：
     id        上游模型 ID（填到「服务连接」里的模型名）
     label     展示名
     family    模型族（对应接口协议与计费渠道）
     categories 所属类别：text / multimodal / image / video
     note      备注（可选）
   新增模型时照格式往后追加即可，UI 自动按类别与族过滤。
   ══════════════════════════════════════════════════════════════════════════ */

export const MODEL_FAMILIES = [
  { id: 'openai', label: 'OpenAI', protocol: 'openai', hint: '官方或 OpenAI 兼容中转' },
  { id: 'gemini', label: 'Google Gemini', protocol: 'gemini', hint: 'AI Studio / Vertex' },
  { id: 'jimeng', label: '即梦 · 火山方舟', protocol: 'openai', hint: 'Seedream / Seedance，用 OpenAI 兼容协议' },
  { id: 'anthropic', label: 'Anthropic', protocol: 'anthropic', hint: 'Claude 原生协议' },
]

export const MODEL_CATEGORIES = [
  { id: 'text', label: '文本', hint: '对话、推理、改写' },
  { id: 'multimodal', label: '多模态', hint: '看图说话、图生文' },
  { id: 'image', label: '图像生成', hint: '文生图、图生图、局部编辑' },
  { id: 'video', label: '视频生成', hint: '文生视频、图生视频' },
]

/** @type {ReadonlyArray<{id:string,label:string,family:string,categories:string[],note?:string}>} */
export const MODEL_CATALOG = Object.freeze([
  // ── OpenAI ───────────────────────────────────────────────────────────────
  { id: 'gpt-5', label: 'GPT-5', family: 'openai', categories: ['text', 'multimodal'], note: '旗舰对话' },
  { id: 'gpt-5-mini', label: 'GPT-5 mini', family: 'openai', categories: ['text', 'multimodal'], note: '轻量旗舰' },
  { id: 'gpt-4.1', label: 'GPT-4.1', family: 'openai', categories: ['text', 'multimodal'] },
  { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', family: 'openai', categories: ['text', 'multimodal'] },
  { id: 'gpt-4o', label: 'GPT-4o', family: 'openai', categories: ['text', 'multimodal'] },
  { id: 'o3', label: 'o3', family: 'openai', categories: ['text'], note: '深推理' },
  { id: 'o4-mini', label: 'o4-mini', family: 'openai', categories: ['text'], note: '推理·快' },
  { id: 'gpt-image-1', label: 'GPT Image 1', family: 'openai', categories: ['image'], note: '文生图 / 图生图' },
  { id: 'dall-e-3', label: 'DALL·E 3', family: 'openai', categories: ['image'] },
  { id: 'sora-2', label: 'Sora 2', family: 'openai', categories: ['video'] },
  { id: 'sora-2-pro', label: 'Sora 2 Pro', family: 'openai', categories: ['video'], note: '高分辨率' },

  // ── Google Gemini ────────────────────────────────────────────────────────
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', family: 'gemini', categories: ['text', 'multimodal'] },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', family: 'gemini', categories: ['text', 'multimodal'] },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', family: 'gemini', categories: ['text', 'multimodal'] },
  { id: 'gemini-2.5-flash-image', label: 'Gemini 2.5 Flash Image', family: 'gemini', categories: ['image'], note: 'Nano Banana，图生图强' },
  { id: 'imagen-4.0-generate-001', label: 'Imagen 4', family: 'gemini', categories: ['image'] },
  { id: 'imagen-4.0-ultra-generate-001', label: 'Imagen 4 Ultra', family: 'gemini', categories: ['image'] },
  { id: 'veo-3.1-generate-preview', label: 'Veo 3.1', family: 'gemini', categories: ['video'], note: '带音轨' },
  { id: 'veo-3.0-generate-001', label: 'Veo 3', family: 'gemini', categories: ['video'] },

  // ── 即梦 · 火山方舟 ──────────────────────────────────────────────────────
  { id: 'doubao-seed-1.6', label: '豆包 Seed 1.6', family: 'jimeng', categories: ['text', 'multimodal'] },
  { id: 'doubao-seed-1.6-thinking', label: '豆包 Seed 1.6 Thinking', family: 'jimeng', categories: ['text'], note: '思考模式' },
  { id: 'doubao-1.5-pro-32k', label: '豆包 1.5 Pro 32k', family: 'jimeng', categories: ['text'] },
  { id: 'seedream-4.0', label: 'Seedream 4.0', family: 'jimeng', categories: ['image'], note: '文生图 / 组图' },
  { id: 'seedream-3.0', label: 'Seedream 3.0', family: 'jimeng', categories: ['image'] },
  { id: 'seededit-3.0', label: 'SeedEdit 3.0', family: 'jimeng', categories: ['image'], note: '局部编辑' },
  { id: 'seedance-1.0-pro', label: 'Seedance 1.0 Pro', family: 'jimeng', categories: ['video'] },
  { id: 'seedance-1.0-lite', label: 'Seedance 1.0 Lite', family: 'jimeng', categories: ['video'] },

  // ── Anthropic（补全对照，非本次重点）────────────────────────────────────
  { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', family: 'anthropic', categories: ['text', 'multimodal'] },
  { id: 'claude-opus-4-1', label: 'Claude Opus 4.1', family: 'anthropic', categories: ['text', 'multimodal'] },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', family: 'anthropic', categories: ['text', 'multimodal'] },
])

export const FAMILY_BY_ID = Object.freeze(
  MODEL_FAMILIES.reduce((map, family) => { map[family.id] = family; return map }, {}),
)

export const CATEGORY_BY_ID = Object.freeze(
  MODEL_CATEGORIES.reduce((map, category) => { map[category.id] = category; return map }, {}),
)

/** 按类别（可选再按协议）过滤模型表。 */
export function modelsOfCategory(categoryId, protocol = '') {
  if (!categoryId) return MODEL_CATALOG.slice()
  return MODEL_CATALOG.filter(model => (
    model.categories.includes(categoryId)
    && (!protocol || FAMILY_BY_ID[model.family]?.protocol === protocol)
  ))
}

/** 某类别下的数量统计，用于表单提示。 */
export function countByCategory(categoryId, protocol = '') {
  return modelsOfCategory(categoryId, protocol).length
}

/** 按族分组，便于平铺表格。 */
export function groupByFamily(models = MODEL_CATALOG) {
  return MODEL_FAMILIES
    .map(family => ({ family, models: models.filter(model => model.family === family.id) }))
    .filter(group => group.models.length)
}
