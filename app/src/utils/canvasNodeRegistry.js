const CORE_NODE_DEFINITIONS = [
  { type: 'image', title: '图片', description: '从本地选择', icon: 'image', accept: 'image/*' },
  { type: 'video', title: '视频', description: 'MP4、WebM 或 OGG', icon: 'play', accept: 'video/mp4,video/webm,video/ogg' },
  { type: 'media', title: '媒体卡', description: '先占位，上传时自动识别图片或视频 · 3:4', icon: 'image', accept: 'image/*,video/mp4,video/webm,video/ogg' },
  { type: 'info', title: '产品信息', description: '任意文本，可连接输出', icon: 'info', accept: '' },
  { type: 'prompt', title: '文本提示词', description: '控制图片或视频生成任务', icon: 'sparkles', accept: '' },
  { type: 'canvas-import-tool', title: '图片拆解', description: '上传 / 媒体 / 网页素材拆解', icon: 'layout', accept: '' },
  { type: 'directorStage', title: '导演台', description: '3D 场景、运镜与分镜预演', icon: 'director', accept: '' },
  { type: 'frame', title: '画板', description: '整理一组节点', icon: 'frame', accept: '' },
]

function normalizeNodeDefinition(definition) {
  if (!definition || typeof definition !== 'object') return null
  const type = String(definition.type || '').trim()
  if (!type) return null
  const pluginId = definition.pluginId ? String(definition.pluginId) : 'core'
  const declaredPermissions = definition.requiredPermissions || definition.permissions || definition.capabilities
  const requiredPermissions = Array.isArray(declaredPermissions)
    ? [...new Set(declaredPermissions.map(value => String(value).trim()).filter(Boolean))]
    : []
  return {
    type,
    title: String(definition.title || type),
    description: String(definition.description || ''),
    icon: String(definition.icon || 'info'),
    accept: String(definition.accept || ''),
    order: Number.isFinite(Number(definition.order)) ? Number(definition.order) : 100,
    capabilities: Array.isArray(definition.capabilities) ? [...new Set(definition.capabilities.map(String))] : [],
    requiredPermissions: pluginId === 'core'
      ? []
      : (requiredPermissions.length ? requiredPermissions : [`canvas:node:${type}`]),
    pluginId,
    create: typeof definition.create === 'function' ? definition.create : null,
  }
}

export function createCanvasNodeRegistry({ core = CORE_NODE_DEFINITIONS, permissions = [] } = {}) {
  const definitions = new Map()
  const grantedPermissions = new Set(Array.isArray(permissions) ? permissions.map(String) : [])
  let sequence = 0
  const register = (definition, options = {}) => {
    const normalized = normalizeNodeDefinition({ ...definition, pluginId: options.pluginId || definition?.pluginId })
    if (!normalized) return false
    if (definitions.has(normalized.type) && options.replace !== true) return false
    definitions.set(normalized.type, { ...normalized, _sequence: sequence++ })
    return true
  }
  const unregister = (type, options = {}) => {
    const current = definitions.get(String(type || ''))
    if (!current || (current.pluginId === 'core' && options.allowCore !== true)) return false
    return definitions.delete(String(type))
  }
  const get = type => definitions.get(String(type || '')) || null
  const canUse = type => {
    const definition = get(type)
    if (!definition) return false
    if (definition.pluginId === 'core') return true
    return definition.requiredPermissions.every(permission => grantedPermissions.has(permission))
  }
  const list = (options = {}) => [...definitions.values()]
    .filter(definition => options.includeDenied === true || canUse(definition.type))
    .sort((a, b) => a.order - b.order || a._sequence - b._sequence)
    .map(({ _sequence, ...definition }) => definition)
  const grant = (...permissionsToGrant) => {
    permissionsToGrant.flat().map(String).forEach(permission => {
      if (permission.trim()) grantedPermissions.add(permission.trim())
    })
    return [...grantedPermissions]
  }
  const revoke = (...permissionsToRevoke) => {
    permissionsToRevoke.flat().map(String).forEach(permission => grantedPermissions.delete(permission))
    return [...grantedPermissions]
  }
  const permissionsSnapshot = () => [...grantedPermissions]
  core.forEach((definition, index) => register({ ...definition, order: definition?.order ?? index }))
  return {
    register,
    unregister,
    get,
    list,
    canUse,
    grant,
    revoke,
    permissions: permissionsSnapshot,
    has: type => definitions.has(String(type || '')),
  }
}

export const canvasNodeRegistry = createCanvasNodeRegistry()
export const canvasCoreNodeTypes = Object.freeze(CORE_NODE_DEFINITIONS.map(item => item.type))
