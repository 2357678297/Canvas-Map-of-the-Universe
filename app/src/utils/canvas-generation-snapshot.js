function cloneValue(value) {
  if (value == null || typeof value !== 'object') return value
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return null
  }
}

export function cloneGenerationParams(value) {
  const cloned = cloneValue(value)
  return cloned && typeof cloned === 'object' ? cloned : {}
}

export function createGenerationParamsSnapshot(request, metadata = {}) {
  const snapshot = cloneGenerationParams(request)
  delete snapshot._taskId
  delete snapshot.taskId
  return {
    version: 1,
    request: snapshot,
    sourceNodeIds: [...new Set((Array.isArray(metadata.sourceNodeIds) ? metadata.sourceNodeIds : []).map(String).filter(Boolean))],
    promptNodeId: String(metadata.promptNodeId || ''),
    promptVersion: Math.max(1, Number(metadata.promptVersion) || 1),
    createdAt: Number(metadata.createdAt) || Date.now(),
  }
}

export function generationParamsForCard(card) {
  const snapshot = card?.generationParams
  if (snapshot?.request && typeof snapshot.request === 'object') return cloneGenerationParams(snapshot)
  if (card?._req && typeof card._req === 'object') {
    return createGenerationParamsSnapshot(card._req, {
      sourceNodeIds: card.provenance?.sourceNodeIds,
      promptNodeId: card.provenance?.promptNodeId,
      promptVersion: card.provenance?.promptVersion,
      createdAt: card.provenance?.createdAt,
    })
  }
  return null
}
