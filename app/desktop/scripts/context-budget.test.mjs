import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONTEXT_WINDOW_CHOICES,
  COMPACT_THRESHOLD_DEFAULT,
  contextWindowTokens,
  estimateTokens,
  fitMessagesToContext,
  normalizeCompactThreshold,
} from '../../shared/context-budget.js'

const LONG = '这是一段用于占满上下文的中文内容，重复若干次才能超过窗口预算。'.repeat(6)
const turns = (pairs, text = LONG) => Array.from({ length: pairs }, (_, index) => ([
  { role: 'user', content: `${index}:${text}` },
  { role: 'assistant', content: `回复 ${index}：${text}` },
])).flat()

test('窗口选项是 200k / 500k / 1M，映射到对应 token 数', () => {
  assert.deepEqual(CONTEXT_WINDOW_CHOICES.map(item => item.value), ['200k', '500k', '1M'])
  assert.equal(contextWindowTokens('200k'), 200_000)
  assert.equal(contextWindowTokens('500k'), 500_000)
  assert.equal(contextWindowTokens('1M'), 1_000_000)
  assert.equal(contextWindowTokens('bogus'), 200_000, '未知值退回默认窗口')
})

test('token 估算：中文按字、英文按 4 字符', () => {
  assert.equal(estimateTokens('你好世界'), 4)
  assert.equal(estimateTokens('abcdefgh'), 2)
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('中文abcdefgh'), 4)
})

test('阈值被限制在 40–90 之间', () => {
  assert.equal(normalizeCompactThreshold(10), 40)
  assert.equal(normalizeCompactThreshold(150), 90)
  assert.equal(normalizeCompactThreshold('75'), 75)
  assert.equal(normalizeCompactThreshold('abc'), COMPACT_THRESHOLD_DEFAULT)
})

test('未超阈值时原样发送', () => {
  const messages = turns(3)
  const result = fitMessagesToContext(messages, { window: '200k', autoCompact: true, threshold: 60 })
  assert.equal(result.trimmed, 0)
  assert.equal(result.messages.length, messages.length)
})

test('超过窗口×阈值时丢弃最早的消息，并留下压缩说明', () => {
  // 1M 窗口 40% ≈ 40 万 token；构造约 60 万 token 的历史
  const messages = turns(1500)
  const result = fitMessagesToContext(messages, { window: '1M', autoCompact: true, threshold: 40 })
  assert.ok(result.trimmed > 0)
  assert.ok(result.messages.length < messages.length)
  assert.equal(result.messages[0].role, 'system')
  assert.match(result.messages[0].content, /较早的 \d+ 条对话已按上下文设置省略/)
  assert.equal(result.messages.at(-1).content, messages.at(-1).content, '最后一条必须保留')
})

test('关闭自动压缩时只在真的超出整个窗口才裁剪，且不加说明', () => {
  const small = turns(10)
  const untouched = fitMessagesToContext(small, { window: '200k', autoCompact: false })
  assert.equal(untouched.trimmed, 0)

  const huge = turns(1500)
  const trimmed = fitMessagesToContext(huge, { window: '200k', autoCompact: false })
  assert.ok(trimmed.trimmed > 0)
  assert.notEqual(trimmed.messages[0].role, 'system')
})

test('窗口越大保留越多：同一段历史在 200k 与 1M 下的裁剪量不同', () => {
  const messages = turns(900)
  const small = fitMessagesToContext(messages, { window: '200k', autoCompact: true, threshold: 60 })
  const large = fitMessagesToContext(messages, { window: '1M', autoCompact: true, threshold: 60 })
  assert.ok(small.trimmed > large.trimmed)
  assert.ok(large.messages.length >= small.messages.length)
})
