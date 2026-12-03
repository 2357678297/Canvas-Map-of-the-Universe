const ASSET_URL = /^(?:walangx-studio:\/\/workbench)?\/api\/canvas\/images\/([A-Za-z0-9_-]+)(?=\/|\?|#|$)/
const ASSET_FIELDS = new Set(['assetId', '_imageId', 'imageId', 'assetIds'])

export function mapProjectAssets(value, onAsset, key) {
  if (typeof value === 'string') {
    if (ASSET_FIELDS.has(key) && /^[A-Za-z0-9_-]{1,120}$/.test(value)) return onAsset(value)
    return value.replace(ASSET_URL, (_match, id) => '/api/canvas/images/' + onAsset(id))
  }
  if (Array.isArray(value)) return value.map(item => mapProjectAssets(item, onAsset, key))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, mapProjectAssets(item, onAsset, field)]))
  }
  return value
}

