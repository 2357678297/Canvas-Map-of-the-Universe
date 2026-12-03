<script setup>
import { defineComponent, h, onBeforeUnmount, ref, watch } from 'vue'

const ARITHMETIC = ['add', 'subtract', 'multiply', 'divide']
const COMPARISONS = ['==', '!=', '>', '<', '>=', '<=', 'in']
const FUNCTIONS = ['ceil', 'floor', 'min', 'max']
const LABELS = {
  literal: '常量', variable: '变量', if: '条件分支', add: '加法', subtract: '减法', multiply: '乘法', divide: '除法',
  '==': '等于', '!=': '不等于', '>': '大于', '<': '小于', '>=': '大于等于', '<=': '小于等于', in: '属于列表',
  ceil: '向上取整', floor: '向下取整', min: '取较小值', max: '取较大值', invalid: '待修复节点',
}
const FIELD_LABELS = {
  count: '数量', width: '宽度', height: '高度', megapixels: '百万像素', quality: '质量', resolution: '分辨率', ratio: '画面比例',
  referenceImageCount: '参考图数量', duration: '时长', pixels: '像素数', referenceVideoCount: '参考视频数量', referenceVideoSeconds: '参考视频时长',
  inputTokens: '输入 Token', outputTokens: '输出 Token', cachedTokens: '缓存 Token', imageCount: '图片数量', videoSeconds: '视频时长', audioSeconds: '音频时长',
}
const STRING_FIELDS = new Set(['quality', 'resolution', 'ratio'])
const FIELD_GROUPS = {
  image: ['count', 'width', 'height', 'megapixels', 'quality', 'resolution', 'ratio', 'referenceImageCount'],
  video: ['count', 'duration', 'width', 'height', 'pixels', 'resolution', 'ratio', 'referenceImageCount', 'referenceVideoCount', 'referenceVideoSeconds'],
  reasoning: ['count', 'inputTokens', 'outputTokens', 'cachedTokens'],
  multimodal: ['count', 'inputTokens', 'outputTokens', 'imageCount', 'videoSeconds', 'audioSeconds'],
}

function kindOf(node) {
  if (node?.type === 'literal') return 'literal'
  if (node?.type === 'variable') return 'variable'
  if (node?.op === 'if') return 'if'
  if ([...ARITHMETIC, ...COMPARISONS, ...FUNCTIONS].includes(node?.op)) return node.op
  return 'invalid'
}

function defaultNode(kind, category) {
  if (kind === 'literal') return { type: 'literal', value: 0 }
  if (kind === 'variable') return { type: 'variable', name: FIELD_GROUPS[category]?.[0] || 'count' }
  if (kind === 'if') return {
    op: 'if',
    condition: { op: '==', args: [{ type: 'variable', name: FIELD_GROUPS[category]?.[0] || 'count' }, { type: 'literal', value: 0 }] },
    then: { type: 'literal', value: 0 },
    else: { type: 'literal', value: 0 },
  }
  if (FUNCTIONS.includes(kind)) return { op: kind, args: Array.from({ length: ['ceil', 'floor'].includes(kind) ? 1 : 2 }, () => ({ type: 'literal', value: 0 })) }
  if (ARITHMETIC.includes(kind) || COMPARISONS.includes(kind)) return { op: kind, args: [{ type: 'literal', value: 0 }, { type: 'literal', value: 0 }] }
  return { type: 'literal', value: 0 }
}

function replaceNode(target, kind, category) {
  const replacement = defaultNode(kind, category)
  for (const key of Object.keys(target)) delete target[key]
  Object.assign(target, replacement)
}

function setLiteralType(node, type) {
  if (type === 'array') { node.value = []; return }
  if (type === 'number') { node.value = 0; return }
  if (type === 'boolean') { node.value = false; return }
  node.value = ''
}

const PriceExpressionNodeEditor = defineComponent({
  name: 'PriceExpressionNodeEditor',
  props: {
    node: { type: Object, required: true },
    category: { type: String, required: true },
    path: { type: String, required: true },
    onValidityChange: { type: Function, default: () => {} },
  },
  setup(props) {
    let unregisterArrayDraft = null
    let arrayDraftToken = null
    const arrayDraft = ref('[]')
    watch(() => {
      if (kindOf(props.node) !== 'literal' || !Array.isArray(props.node.value)) return null
      return JSON.stringify(props.node.value)
    }, serializedValue => {
      unregisterArrayDraft?.()
      unregisterArrayDraft = null
      arrayDraftToken = null
      if (serializedValue !== null) {
        const token = Symbol(props.path)
        arrayDraftToken = token
        arrayDraft.value = serializedValue
        props.onValidityChange(token, props.path, '')
        unregisterArrayDraft = () => props.onValidityChange(token, props.path, null)
      }
    }, { immediate: true })
    onBeforeUnmount(() => unregisterArrayDraft?.())

    const options = () => {
      const names = [...new Set([...(FIELD_GROUPS[props.category] || []), ...(props.node?.type === 'variable' ? [props.node.name] : [])])]
      return names.map(name => h('option', { value: name }, FIELD_LABELS[name] ? `${FIELD_LABELS[name]} · ${name}` : name))
    }
    const child = (node, suffix, key) => h(PriceExpressionNodeEditor, {
      key,
      node,
      category: props.category,
      path: `${props.path} / ${suffix}`,
      onValidityChange: props.onValidityChange,
    })
    const input = (ariaLabel, value, onInput, type = 'text', min, inputClass = '') => h('label', { class: 'resource-expression-value' }, [
      h('span', ariaLabel),
      h('input', { class: inputClass || undefined, type, value, min, step: type === 'number' ? 'any' : undefined, 'aria-label': ariaLabel, onInput }),
    ])

    return () => {
      const node = props.node
      const kind = kindOf(node)
      const controls = [
        h('label', { class: 'resource-expression-kind' }, [
          h('span', '节点类型'),
          h('select', { value: kind, 'aria-label': `${props.path} 节点类型`, onChange: event => replaceNode(node, event.target.value, props.category) }, [
            h('optgroup', { label: '值' }, [h('option', { value: 'literal' }, '常量'), h('option', { value: 'variable' }, '变量')]),
            h('optgroup', { label: '运算' }, [...ARITHMETIC, ...COMPARISONS, ...FUNCTIONS].map(op => h('option', { value: op }, LABELS[op]))),
            h('option', { value: 'if' }, '条件分支'),
          ]),
        ]),
      ]

      if (kind === 'literal') {
        const value = node.value
        const valueType = Array.isArray(value) ? 'array' : typeof value
        controls.push(h('label', { class: 'resource-expression-value' }, [
          h('span', '常量类型'),
          h('select', { value: valueType, 'aria-label': '常量类型', onChange: event => setLiteralType(node, event.target.value) }, [
            h('option', { value: 'number' }, '数字'), h('option', { value: 'string' }, '文本'), h('option', { value: 'boolean' }, '布尔值'), h('option', { value: 'array' }, '数组'),
          ]),
        ]))
        if (Array.isArray(value)) {
          controls.push(input('数组 JSON', arrayDraft.value, event => {
            arrayDraft.value = event.target.value
            let error = ''
            try {
              const parsed = JSON.parse(arrayDraft.value)
              if (Array.isArray(parsed) && parsed.every(item => ['string', 'number', 'boolean'].includes(typeof item))) {
                node.value = parsed
                event.target.setCustomValidity('')
              } else {
                error = '请输入仅含基础类型的一维数组'
                event.target.setCustomValidity(error)
              }
            } catch {
              error = '请输入有效 JSON 数组'
              event.target.setCustomValidity(error)
            }
            props.onValidityChange(arrayDraftToken, props.path, error)
          }, 'text', undefined, 'resource-expression-array-input'))
        } else if (typeof value === 'boolean') {
          controls.push(h('label', { class: 'resource-expression-value' }, [
            h('span', '布尔值'), h('select', { value: String(value), 'aria-label': '布尔值', onChange: event => { node.value = event.target.value === 'true' } }, [h('option', { value: 'true' }, 'true'), h('option', { value: 'false' }, 'false')]),
          ]))
        } else {
          controls.push(input('常量值', value ?? '', event => { node.value = typeof value === 'number' ? Number(event.target.value) : event.target.value }, typeof value === 'number' ? 'number' : 'text'))
        }
      } else if (kind === 'variable') {
        controls.push(h('label', { class: 'resource-expression-value' }, [
          h('span', '计价变量'), h('select', { value: node.name, 'aria-label': '计价变量', onChange: event => { node.name = event.target.value } }, options()),
        ]))
      } else if (kind === 'if') {
        controls.push(
          child(node.condition, '条件', 'condition'),
          child(node.then, '命中结果', 'then'),
          child(node.else, '未命中结果', 'else'),
        )
      } else if (kind !== 'invalid') {
        node.args.forEach((argument, index) => controls.push(child(argument, `参数 ${index + 1}`, `arg-${index}`)))
      } else {
        controls.push(h('p', { class: 'resource-expression-invalid' }, '该节点结构无法识别；选择一种节点类型即可替换为可编辑结构。'))
      }

      return h('fieldset', { class: 'resource-expression-node' }, [
        h('legend', `${props.path} · ${LABELS[kind] || kind}`),
        h('div', { class: 'resource-expression-node-content' }, controls),
      ])
    }
  },
})
</script>
