const STRING_FIELDS = new Set(['quality', 'resolution', 'ratio'])
const COMPARISON_OPERATORS = new Set(['==', '!=', '>', '<', '>=', '<=', 'in'])

export const PRICING_FIELDS = Object.freeze({
  image: [
    ['count', '生成数量'], ['width', '宽度'], ['height', '高度'], ['megapixels', '百万像素'],
    ['quality', '质量'], ['resolution', '分辨率'], ['ratio', '画面比例'], ['referenceImageCount', '参考图数量'],
  ],
  video: [
    ['count', '生成数量'], ['duration', '生成时长（秒）'], ['width', '宽度'], ['height', '高度'],
    ['pixels', '像素数'], ['resolution', '分辨率'], ['ratio', '画面比例'],
    ['referenceImageCount', '参考图数量'], ['referenceVideoCount', '参考视频数量'], ['referenceVideoSeconds', '参考视频时长（秒）'],
  ],
  reasoning: [['count', '请求数量'], ['inputTokens', '输入 Token'], ['outputTokens', '输出 Token'], ['cachedTokens', '缓存 Token']],
  multimodal: [
    ['count', '请求数量'], ['inputTokens', '输入 Token'], ['outputTokens', '输出 Token'],
    ['imageCount', '图片数量'], ['videoSeconds', '视频时长（秒）'], ['audioSeconds', '音频时长（秒）'],
  ],
})

export const PRICING_FIELD_OPTIONS = Object.freeze({
  quality: ['low', 'medium', 'high'],
  resolution: ['480p', '720p', '768p', '1080p', '1K', '2K', '3K', '4K'],
  ratio: ['1:1', '4:3', '3:4', '16:9', '9:16'],
})

export const defaultPricingParameters = category => ({
  image: { count: 1, width: 1024, height: 1024, megapixels: 1, quality: 'low', resolution: '1K', ratio: '1:1', referenceImageCount: 0 },
  video: { count: 1, duration: 5, width: 1280, height: 720, pixels: 921600, resolution: '720p', ratio: '16:9', referenceImageCount: 0, referenceVideoCount: 0, referenceVideoSeconds: 0 },
  reasoning: { count: 1, inputTokens: 1000, outputTokens: 1000, cachedTokens: 0 },
  multimodal: { count: 1, inputTokens: 0, outputTokens: 0, imageCount: 1, videoSeconds: 0, audioSeconds: 0 },
}[category] || {})

const literal = value => ({ type: 'literal', value })
const variable = name => ({ type: 'variable', name })
const binary = (op, left, right) => ({ op, args: [left, right] })
const ifThen = (condition, thenValue, elseValue) => ({ op: 'if', condition, then: thenValue, else: elseValue })

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function evaluate(node, parameters) {
  if (node?.type === 'literal') return node.value
  if (node?.type === 'variable') return parameters[node.name]
  if (node?.op === 'if') return evaluate(node.condition, parameters) ? evaluate(node.then, parameters) : evaluate(node.else, parameters)
  const args = (node?.args || []).map(child => evaluate(child, parameters))
  if (node?.op === '==') return args[0] === args[1]
  if (node?.op === '!=') return args[0] !== args[1]
  if (node?.op === '>') return Number(args[0]) > Number(args[1])
  if (node?.op === '<') return Number(args[0]) < Number(args[1])
  if (node?.op === '>=') return Number(args[0]) >= Number(args[1])
  if (node?.op === '<=') return Number(args[0]) <= Number(args[1])
  if (node?.op === 'in') return Array.isArray(args[1]) && args[1].includes(args[0])
  if (node?.op === 'add') return Number(args[0]) + Number(args[1])
  if (node?.op === 'subtract') return Number(args[0]) - Number(args[1])
  if (node?.op === 'multiply') return Number(args[0]) * Number(args[1])
  if (node?.op === 'divide') return Number(args[0]) / Number(args[1])
  if (node?.op === 'ceil') return Math.ceil(Number(args[0]))
  if (node?.op === 'floor') return Math.floor(Number(args[0]))
  if (node?.op === 'min') return Math.min(Number(args[0]), Number(args[1]))
  if (node?.op === 'max') return Math.max(Number(args[0]), Number(args[1]))
  throw new Error('包含无法识别的公式节点')
}

function visit(node, callback) {
  if (!node || typeof node !== 'object') return
  callback(node)
  if (node.op === 'if') {
    visit(node.condition, callback)
    visit(node.then, callback)
    visit(node.else, callback)
  } else if (Array.isArray(node.args)) node.args.forEach(child => visit(child, callback))
}

function numericLiteral(node) {
  return node?.type === 'literal' && Number.isFinite(Number(node.value)) ? Number(node.value) : null
}

function variableName(node) {
  return node?.type === 'variable' ? String(node.name || '') : ''
}

function parseCondition(node) {
  if (!COMPARISON_OPERATORS.has(node?.op) || !Array.isArray(node.args) || node.args.length !== 2) return null
  const leftName = variableName(node.args[0])
  const rightName = variableName(node.args[1])
  if (leftName && node.args[1]?.type === 'literal') return { field: leftName, operator: node.op, value: clone(node.args[1].value) }
  if (rightName && node.args[0]?.type === 'literal' && node.op === '==') return { field: rightName, operator: '==', value: clone(node.args[0].value) }
  return null
}

function parseCompoundCondition(node) {
  const single = parseCondition(node)
  if (single) return [single]
  if (node?.op !== '==' || numericLiteral(node.args?.[1]) !== 1) return null
  const conditions = []
  const walk = current => {
    if (current?.op === 'multiply' && Array.isArray(current.args) && current.args.length === 2) return walk(current.args[0]) && walk(current.args[1])
    const condition = parseCondition(current)
    if (!condition) return false
    conditions.push(condition)
    return true
  }
  return walk(node.args[0]) ? conditions : null
}

function parseAction(node) {
  const fixed = numericLiteral(node)
  if (fixed !== null) return { kind: 'fixed', amount: fixed, rate: 0, unit: 'count', secondaryUnit: '' }
  if (node?.op !== 'multiply' || !Array.isArray(node.args) || node.args.length !== 2) return null
  const leftRate = numericLiteral(node.args[0])
  const rightRate = numericLiteral(node.args[1])
  const rate = leftRate ?? rightRate
  const value = leftRate !== null ? node.args[1] : node.args[0]
  if (rate === null) return null
  const unit = variableName(value)
  if (unit) return { kind: 'per_unit', amount: 0, rate, unit, secondaryUnit: '' }
  if (value?.op === 'add' && Array.isArray(value.args) && value.args.length === 2) {
    const first = variableName(value.args[0])
    const second = variableName(value.args[1])
    if (first && second) return { kind: 'per_sum', amount: 0, rate, unit: first, secondaryUnit: second }
  }
  return null
}

function actionExpression(action = {}) {
  const rate = Math.max(0, Number(action.rate) || 0)
  if (action.kind === 'fixed') return literal(Math.max(0, Number(action.amount) || 0))
  if (action.kind === 'per_unit') return binary('multiply', literal(rate), variable(action.unit || 'count'))
  if (action.kind === 'per_sum') {
    return binary('multiply', literal(rate), binary('add', variable(action.unit || 'duration'), variable(action.secondaryUnit || 'referenceVideoSeconds')))
  }
  throw new Error('请选择价格计算方式')
}

function conditionExpression(condition = {}) {
  let value = condition.value
  if (condition.operator === 'in') {
    value = Array.isArray(value) ? value : String(value || '').split(',').map(item => item.trim()).filter(Boolean)
  } else if (!STRING_FIELDS.has(condition.field)) {
    const number = Number(value)
    if (!Number.isFinite(number)) throw new Error('条件值必须是数字')
    value = number
  }
  return binary(condition.operator || '==', variable(condition.field || 'count'), literal(value))
}

function compoundConditionExpression(conditions) {
  const nodes = conditions.map(conditionExpression)
  if (!nodes.length) throw new Error('条件规则至少需要一个条件')
  if (nodes.length === 1) return nodes[0]
  const product = nodes.slice(1).reduce((result, node) => binary('multiply', result, node), nodes[0])
  return binary('==', product, literal(1))
}

function parseDecisionTable(expression) {
  const rules = []
  let current = expression
  while (current?.op === 'if') {
    const conditions = parseCompoundCondition(current.condition)
    const action = parseAction(current.then)
    if (!conditions || !action) return null
    rules.push({ conditions, action })
    current = current.else
    if (rules.length > 12) return null
  }
  const fallback = parseAction(current)
  return fallback ? { kind: 'decision', rules, fallback } : null
}

function collectEqualityValues(expression) {
  const values = { quality: [], resolution: [] }
  let valid = true
  let body = expression
  let includeCount = false
  if (body?.op === 'multiply' && Array.isArray(body.args) && body.args.length === 2) {
    const countSide = body.args.find(node => variableName(node) === 'count')
    if (countSide) {
      includeCount = true
      body = body.args.find(node => node !== countSide)
    }
  }
  visit(body, node => {
    if (node.type === 'variable' && !['quality', 'resolution'].includes(node.name)) valid = false
    if (COMPARISON_OPERATORS.has(node.op)) {
      const condition = parseCondition(node)
      if (!condition || !['==', 'in'].includes(condition.operator) || !values[condition.field]) valid = false
      else {
        const candidates = condition.operator === 'in' ? condition.value : [condition.value]
        if (!Array.isArray(candidates) || candidates.some(value => typeof value !== 'string')) valid = false
        else candidates.forEach(value => { if (!values[condition.field].includes(value)) values[condition.field].push(value) })
      }
    }
    if (node.op && node.op !== 'if' && !COMPARISON_OPERATORS.has(node.op)) valid = false
    if (node.type === 'literal' && typeof node.value !== 'number' && typeof node.value !== 'string' && !Array.isArray(node.value)) valid = false
  })
  return valid ? { ...values, includeCount } : null
}

function parseImageMatrix(expression) {
  const values = collectEqualityValues(expression)
  if (!values || (!values.quality.length && !values.resolution.length)) return null
  const reservedLabels = new Set(['__other__', '全部质量', '全部分辨率', '__proto__', 'constructor', 'prototype'])
  if ([...values.quality, ...values.resolution].some(value => reservedLabels.has(value))) return null
  const qualities = values.quality.length ? [...values.quality] : ['全部质量']
  const resolutions = values.resolution.length ? [...values.resolution] : ['全部分辨率']
  const matrix = {}
  try {
    for (const quality of [...qualities, '__other__']) {
      matrix[quality] = {}
      for (const resolution of [...resolutions, '__other__']) {
        const amount = Number(evaluate(expression, {
          count: 1,
          quality: quality === '__other__' || quality === '全部质量' ? '__other__' : quality,
          resolution: resolution === '__other__' || resolution === '全部分辨率' ? '__other__' : resolution,
        }))
        if (!Number.isFinite(amount) || amount < 0) return null
        matrix[quality][resolution] = amount
      }
    }
  } catch {
    return null
  }
  return { kind: 'image_matrix', qualities, resolutions, matrix, includeCount: values.includeCount }
}

function parseVideoRate(node) {
  if (node?.op !== 'if') return null
  const condition = parseCondition(node.condition)
  if (!condition || condition.field !== 'referenceVideoCount' || condition.operator !== '>' || Number(condition.value) !== 0) return null
  const withReference = parseAction(node.then)
  const withoutReference = parseAction(node.else)
  if (withoutReference?.kind !== 'per_unit' || withoutReference.unit !== 'duration') return null
  if (!['per_unit', 'per_sum'].includes(withReference?.kind) || withReference.unit !== 'duration') return null
  if (withReference.kind === 'per_sum' && withReference.secondaryUnit !== 'referenceVideoSeconds') return null
  return { withoutReference: withoutReference.rate, withReference: withReference.rate, includeReferenceSeconds: withReference.kind === 'per_sum' }
}

function parseDurationRate(node) {
  if (node?.op !== 'multiply' || !Array.isArray(node.args) || node.args.length !== 2) return null
  const leftRate = numericLiteral(node.args[0])
  const rightRate = numericLiteral(node.args[1])
  const rate = leftRate ?? rightRate
  const value = leftRate !== null ? node.args[1] : node.args[0]
  if (rate === null || variableName(value) !== 'duration') return null
  return { withoutReference: rate, withReference: rate, includeReferenceSeconds: false }
}

function parseDurationWrappedVideoRate(node) {
  const factors = multiplyFactors(node)
  const durationIndex = factors.findIndex(factor => variableName(factor) === 'duration')
  if (durationIndex < 0 || factors.length !== 2) return null
  const referenceTree = factors[durationIndex === 0 ? 1 : 0]
  const rate = parseVideoRate(referenceTree)
  return rate ? { ...rate } : null
}

function parseVideoRateBranch(node) {
  const referenceRate = parseVideoRate(node)
  if (referenceRate) return referenceRate
  const durationRate = parseDurationRate(node)
  if (durationRate) return durationRate
  const durationWrappedRate = parseDurationWrappedVideoRate(node)
  if (durationWrappedRate) return durationWrappedRate
  const fixed = numericLiteral(node)
  if (fixed === null) return null
  return { withoutReference: fixed, withReference: fixed, includeReferenceSeconds: false }
}

function resolutionConditionValues(node) {
  const condition = parseCondition(node)
  if (!condition || condition.field !== 'resolution' || !['==', 'in'].includes(condition.operator)) return null
  const values = condition.operator === 'in' ? condition.value : [condition.value]
  if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) return null
  const normalized = [...new Set(values.map(value => value.trim()).filter(Boolean))]
  return normalized.length ? normalized : null
}

function parseVideoRateTree(expression) {
  const rows = []
  let current = expression
  while (current?.op === 'if') {
    const resolutions = resolutionConditionValues(current.condition)
    if (!resolutions?.length) break
    const rate = parseVideoRateBranch(current.then)
    if (!rate) return null
    rows.push({ resolution: resolutions[0], matchValues: resolutions, ...rate })
    current = current.else
    if (rows.length > 24) return null
  }
  const fallback = parseVideoRateBranch(current)
  return fallback ? { kind: 'video_rates', rows, fallback } : null
}

function multiplyFactors(node) {
  if (node?.op === 'multiply' && Array.isArray(node.args) && node.args.length === 2) {
    return [...multiplyFactors(node.args[0]), ...multiplyFactors(node.args[1])]
  }
  return [node]
}

function parseNestedVideoRates(expression) {
  const factors = multiplyFactors(expression)
  const countIndex = factors.findIndex(node => variableName(node) === 'count')
  const durationIndex = factors.findIndex(node => variableName(node) === 'duration')
  if (countIndex < 0 || countIndex === durationIndex) return null
  const rateFactors = factors.filter((_, index) => index !== countIndex && index !== durationIndex)
  if (durationIndex < 0 && rateFactors.length !== 1) return null
  if (rateFactors.length !== 1) return null
  const parsed = parseVideoRateTree(rateFactors[0])
  return parsed ? { ...parsed, includeCount: true } : null
}

function parseVideoRates(expression) {
  const rows = []
  let current = expression
  while (current?.op === 'if') {
    const condition = parseCondition(current.condition)
    if (!condition || condition.field !== 'resolution' || condition.operator !== '==' || typeof condition.value !== 'string') break
    const rate = parseVideoRateBranch(current.then)
    if (!rate) return null
    rows.push({ resolution: condition.value, ...rate })
    current = current.else
  }
  const fallback = parseVideoRateBranch(current)
  if (!fallback) return null
  return { kind: 'video_rates', rows, fallback, includeCount: false }
}

function matrixExpression(state) {
  const qualities = state.qualities.filter(value => value !== '全部质量')
  const resolutions = state.resolutions.filter(value => value !== '全部分辨率')
  const amount = (quality, resolution) => literal(Math.max(0, Number(state.matrix?.[quality]?.[resolution]) || 0))
  const resolutionTree = quality => resolutions.reduceRight(
    (result, resolution) => ifThen(binary('==', variable('resolution'), literal(resolution)), amount(quality, resolution), result),
    amount(quality, '__other__'),
  )
  const rateExpression = !qualities.length ? resolutionTree('全部质量') : qualities.reduceRight(
    (result, quality) => ifThen(binary('==', variable('quality'), literal(quality)), resolutionTree(quality), result),
    resolutionTree('__other__'),
  )
  return state.includeCount === false ? rateExpression : binary('multiply', variable('count'), rateExpression)
}

function videoRateExpression(rate = {}) {
  const duration = variable('duration')
  const referenceDuration = rate.includeReferenceSeconds ? binary('add', duration, variable('referenceVideoSeconds')) : duration
  return ifThen(
    binary('>', variable('referenceVideoCount'), literal(0)),
    binary('multiply', literal(Math.max(0, Number(rate.withReference) || 0)), referenceDuration),
    binary('multiply', literal(Math.max(0, Number(rate.withoutReference) || 0)), duration),
  )
}

export function visualPricingToExpression(state = {}) {
  if (state.kind === 'expression_tree') return clone(state.expression)
  if (state.kind === 'image_matrix') return matrixExpression(state)
  if (state.kind === 'video_rates') {
    const rateTree = state.rows.reduceRight(
      (result, row) => {
        const matchValues = Array.isArray(row.matchValues) && row.matchValues[0] === row.resolution ? row.matchValues : [row.resolution]
        const condition = matchValues.length > 1
          ? binary('in', variable('resolution'), literal(matchValues))
          : binary('==', variable('resolution'), literal(row.resolution))
        return ifThen(condition, videoRateExpression(row), result)
      },
      videoRateExpression(state.fallback),
    )
    return state.includeCount ? binary('multiply', variable('count'), rateTree) : rateTree
  }
  if (state.kind === 'decision') {
    if (state.rules.length > 12) throw new Error('通用条件规则最多 12 条')
    return state.rules.reduceRight(
      (result, rule) => ifThen(compoundConditionExpression(rule.conditions), actionExpression(rule.action), result),
      actionExpression(state.fallback),
    )
  }
  throw new Error('当前公式不能在可视化模式中保存')
}

function structurallyEqual(left, right) {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => structurallyEqual(value, right[index]))
  }
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && structurallyEqual(left[key], right[key]))
}

function expressionValidationError(expression, category) {
  const allowedVariables = new Set((PRICING_FIELDS[category] || []).map(([name]) => name))
  const binaryOperators = new Set([...COMPARISON_OPERATORS, 'add', 'subtract', 'multiply', 'divide', 'min', 'max'])
  const unaryOperators = new Set(['ceil', 'floor'])
  let nodeCount = 0
  const visitNode = (node, depth = 0) => {
    nodeCount += 1
    if (nodeCount > 256) throw new Error('公式節點超過 256 個')
    if (depth > 16) throw new Error('公式深度超過 16 層')
    if (!node || typeof node !== 'object' || Array.isArray(node)) throw new Error('公式節點必須是物件')
    if (node.type === 'literal') {
      if (!['string', 'number', 'boolean'].includes(typeof node.value) && !Array.isArray(node.value)) throw new Error('常量類型不受支持')
      if (typeof node.value === 'number' && !Number.isFinite(node.value)) throw new Error('常量数字必须是有限数字')
      if (Array.isArray(node.value) && node.value.some(item => (typeof item === 'number' && !Number.isFinite(item)) || !['string', 'number', 'boolean'].includes(typeof item))) throw new Error('常量数组包含不受支持的类型')
      return
    }
    if (node.type === 'variable') {
      if (!allowedVariables.has(node.name)) throw new Error(`变量 ${node.name || '(空)'} 不属于${category}分类`)
      return
    }
    if (node.op === 'if') {
      if (!node.condition || !node.then || !node.else) throw new Error('条件分支缺少子节点')
      visitNode(node.condition, depth + 1); visitNode(node.then, depth + 1); visitNode(node.else, depth + 1)
      return
    }
    if (binaryOperators.has(node.op) || unaryOperators.has(node.op)) {
      const expected = unaryOperators.has(node.op) ? 1 : 2
      if (!Array.isArray(node.args) || node.args.length !== expected) throw new Error(`${node.op} 参数数量应为 ${expected}`)
      node.args.forEach(child => visitNode(child, depth + 1))
      return
    }
    throw new Error(`不支持的操作符 ${node.op || '(空)'}`)
  }
  try { visitNode(expression) } catch (error) { return error.message }
  return ''
}

export function pricingExpressionToVisual(expression, category) {
  if (!expression || typeof expression !== 'object') return { supported: true, state: { kind: 'decision', rules: [], fallback: { kind: 'fixed', amount: 0, rate: 0, unit: 'count', secondaryUnit: '' } } }
  const validationError = expressionValidationError(expression, category)
  if (validationError) return { supported: false, reason: `${validationError}。` }
  const specialized = category === 'image'
    ? parseImageMatrix(expression)
    : category === 'video'
      ? parseNestedVideoRates(expression) || parseVideoRates(expression)
      : null
  const state = specialized || parseDecisionTable(expression)
  if (state && structurallyEqual(visualPricingToExpression(state), expression)) return { supported: true, state }
  return { supported: true, state: { kind: 'expression_tree', expression: clone(expression) }, generic: true }
}

export function pricingVisualVariables(state = {}) {
  const names = new Set()
  const addAction = action => {
    if (action?.kind === 'per_unit' || action?.kind === 'per_sum') names.add(action.unit)
    if (action?.kind === 'per_sum') names.add(action.secondaryUnit)
  }
  if (state.kind === 'image_matrix') {
    names.add('count')
    if (state.qualities.some(value => value !== '全部质量')) names.add('quality')
    if (state.resolutions.some(value => value !== '全部分辨率')) names.add('resolution')
  } else if (state.kind === 'video_rates') {
    if (state.includeCount) names.add('count')
    if (state.rows.length) names.add('resolution')
    names.add('duration'); names.add('referenceVideoCount')
    if ([...state.rows, state.fallback].some(row => row.includeReferenceSeconds)) names.add('referenceVideoSeconds')
  } else if (state.kind === 'decision') {
    state.rules.forEach(rule => { rule.conditions.forEach(condition => names.add(condition.field)); addAction(rule.action) })
    addAction(state.fallback)
  } else if (state.kind === 'expression_tree') {
    visit(state.expression, node => { if (node.type === 'variable' && node.name) names.add(node.name) })
  }
  return [...names].filter(Boolean)
}

export function newVisualPricingState(category) {
  if (category === 'image') {
    return { kind: 'image_matrix', qualities: ['low', 'medium', 'high'], resolutions: ['1K', '2K', '4K'], matrix: {
      low: { '1K': 0, '2K': 0, '4K': 0, __other__: 0 },
      medium: { '1K': 0, '2K': 0, '4K': 0, __other__: 0 },
      high: { '1K': 0, '2K': 0, '4K': 0, __other__: 0 },
      __other__: { '1K': 0, '2K': 0, '4K': 0, __other__: 0 },
    } }
  }
  if (category === 'video') return { kind: 'video_rates', rows: [{ resolution: '720p', withoutReference: 0, withReference: 0, includeReferenceSeconds: true }], fallback: { withoutReference: 0, withReference: 0, includeReferenceSeconds: true }, includeCount: false }
  return { kind: 'decision', rules: [], fallback: { kind: 'fixed', amount: 0, rate: 0, unit: 'count', secondaryUnit: '' } }
}
