import { resolveLalangChatModel } from './lalang-chat-model-service.js'

function endpointFor(candidate = {}) {
  const base = String(candidate.endpoint || '').replace(/\/+$/, '')
  const markers = [candidate.presetId, candidate.template, candidate.protocol].map(value => String(value || '').toLowerCase())
  const dashscope = markers.some(value => value === 'dashscope-compatible' || value === 'dashscope-compat') || /dashscope|\.maas\.aliyuncs\.com/.test(base.toLowerCase())
  if (base.includes('/chat/completions')) return base
  return base + (base.includes('/compatible-mode/v1') ? '/chat/completions' : dashscope ? '/compatible-mode/v1/chat/completions' : '/v1/chat/completions')
}

function responseText(payload = {}) {
  const content = payload?.choices?.[0]?.message?.content ?? payload?.output_text ?? payload?.output?.text ?? payload?.result?.text
  if (Array.isArray(content)) return content.map(item => item?.text || item?.content || '').join('\n').trim()
  return String(content || '').trim()
}

export function createWalangxVideoReportProvider({ dataDir, getModelStore, resolveRoute, fallbackApiKey = '', fetchImpl = fetch } = {}) {
  if (typeof getModelStore !== 'function' || typeof resolveRoute !== 'function') throw new Error('video report routing dependencies are required')
  async function generate({ prompt, signal } = {}) {
    const modelStore = getModelStore()
    const selected = resolveLalangChatModel({ dataDir, modelStore, resolveRoute })
    if (!selected.routeReady) throw new Error('浪浪报告模型没有可用线路')
    const model = modelStore[selected.id] || {}
    const routed = resolveRoute(selected.id, { operation: selected.routeOperation || 'chat' }, modelStore)
    const candidates = (routed.candidates || []).filter(item => item.apiKey)
    if (!candidates.length && (model.api?.apiKey || fallbackApiKey)) candidates.push({
      endpoint: model.api?.endpoint || 'https://dashscope.aliyuncs.com', model: model.api?.model || selected.id,
      apiKey: model.api?.apiKey || fallbackApiKey, authMode: model.api?.authMode || 'bearer', providerId: `model:${selected.id}`,
    })
    let lastError = null
    for (const candidate of candidates) {
      try {
        const headers = { 'Content-Type': 'application/json' }
        if (String(candidate.authMode || 'bearer').toLowerCase().replaceAll('-', '') === 'xapikey') headers['x-api-key'] = candidate.apiKey
        else headers.Authorization = `Bearer ${candidate.apiKey}`
        const response = await fetchImpl(endpointFor(candidate), {
          method: 'POST', headers, signal: signal || AbortSignal.timeout(180000),
          body: JSON.stringify({ model: candidate.model || selected.id, messages: [{ role: 'user', content: prompt }], max_tokens: 16384, stream: false }),
        })
        if (!response.ok) throw new Error(`报告模型请求失败（${response.status}）`)
        const value = responseText(await response.json())
        if (!value) throw new Error('报告模型未返回内容')
        return value
      } catch (error) {
        lastError = error
        if (signal?.aborted) throw error
      }
    }
    throw lastError || new Error('浪浪报告模型没有可用线路')
  }
  return { generate }
}
