const ENTRY_LIMIT = 12
const clean = (value, size) => typeof value === 'string' ? value.trim().slice(0, size) : ''

export function normalizeTaskWorkflow(input) {
  if (!input || !Array.isArray(input.nodes) || input.nodes.length < 2 || input.nodes.length > ENTRY_LIMIT) return null
  const title = clean(input.title, 60)
  if (!title) return null
  const nodes = []
  const levels = new Map()
  for (const entry of input.nodes) {
    if (!entry || typeof entry !== 'object') return null
    const id = clean(entry.id, 40)
    const title = clean(entry.title, 40)
    const goal = clean(entry.goal, 240)
    const action = clean(entry.action, 640)
    const output = clean(entry.output, 240)
    const deps = entry.dependsOn
    if (!/^[a-z][a-z0-9_-]*$/i.test(id) || levels.has(id) || !title || !goal || !action || !output || !Array.isArray(deps) || deps.length > 6 || new Set(deps).size !== deps.length || deps.some(dep => !levels.has(dep))) return null
    const level = deps.length ? 1 + Math.max(...deps.map(dep => levels.get(dep))) : 0
    levels.set(id, level)
    nodes.push({ id, title, goal, action, output, dependsOn: deps.slice(), level })
  }
  return { title, nodes }
}

export function ecommerceTaskWorkflow(text) {
  if (!/工作流|任务编排|workflow/i.test(text) || !/主图/.test(text) || !/详情页/.test(text) || !/sku/i.test(text)) return null
  const nodes = [
    ['brief', '商品资料', '确认真实商品和规格', '收集商品实拍或白底图、SKU 表、尺寸、材质及已确认卖点。缺项先标记待补。', '商品资料清单', []],
    ['style', '视觉样板确认', '统一主图、SKU 图与详情页风格', '用代表款确认机位、裁切、用光、背景及文字留白，再放行三条制作线。', '确认后的视觉样板', ['brief']],
    ['hero', '主图', '突出商品与核心卖点', '按平台要求安排首图、卖点、细节和场景；保留商品真实结构和颜色。', '主图套组', ['style']],
    ['sku', 'SKU 图', '让顾客识别各可售规格', '固定机位、裁切和用光，按已核实 SKU 替换真实差异；尺寸差异用规格标签说明。', '逐 SKU 对应的图片', ['style']],
    ['detail', '详情页', '解释细节与购买须知', '按亮点、卖点细节、使用场景、规格材质、包装与须知排版。', '详情页分区稿', ['style']],
    ['review', '统一验收', '保证三组素材一致', '对照实拍和规格表逐项核验，确认颜色、结构、配件、命名和规格。', '通过验收的素材清单', ['hero', 'sku', 'detail']],
    ['export', '导出', '交付可上架文件', '按平台尺寸、格式、命名和顺序导出三类素材。', '主图、SKU 图、详情页交付包', ['review']],
  ].map(([id, title, goal, action, output, dependsOn]) => ({ id, title, goal, action, output, dependsOn }))
  return normalizeTaskWorkflow({ title: '电商商品视觉工作流', nodes })
}
